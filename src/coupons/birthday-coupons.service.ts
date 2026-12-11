import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { StaffSession } from '../auth/staff-session.js';
import { TIME_ZONE } from '../common/time-zone.js';
import { DAY_MS, localDay } from '../dashboard/dashboard-rules.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WalletNotifierService } from '../wallet/wallet-notifier.service.js';
import { birthdayGreeting, type WalletMessage } from '../wallet/wallet-pass.js';
import {
  BIRTHDAY_COUPON_DAYS,
  birthdayPeriod,
  birthdaysOn,
  GREETING_HOUR,
  joinedBefore,
  LAST_GREETING_HOUR,
  MIN_DAYS_JOINED,
} from './birthday-rules.js';
import { couponDays } from './coupon-rules.js';
import { UpdateBirthdayCouponDto } from './dto/update-birthday-coupon.dto.js';

const YEAR_MS = 365 * DAY_MS;

interface Gift {
  passIds: string[];
  message: WalletMessage;
}

@Injectable()
export class BirthdayCouponsService {
  private readonly logger = new Logger(BirthdayCouponsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletNotifierService,
  ) {}

  async settings(staff: StaffSession, now = new Date()) {
    const businessId = staff.business.id;
    const lastYear = {
      businessId,
      customerId: { not: null },
      startsAt: { gt: new Date(now.getTime() - YEAR_MS) },
    };
    const [gift, customers, withBirthday, given, used] = await Promise.all([
      this.prisma.birthdayCoupon.findUnique({
        where: { businessId },
        select: { active: true, title: true, details: true },
      }),
      this.prisma.customer.count({ where: { businessId } }),
      this.prisma.customer.count({
        where: { businessId, birthDate: { not: null } },
      }),
      this.prisma.coupon.count({ where: lastYear }),
      this.prisma.couponRedemption.count({ where: { coupon: lastYear } }),
    ]);
    return {
      active: gift?.active ?? false,
      title: gift?.title ?? null,
      details: gift?.details ?? null,
      validDays: BIRTHDAY_COUPON_DAYS,
      minDaysJoined: MIN_DAYS_JOINED,
      greetingHour: GREETING_HOUR,
      customers,
      withBirthday,
      lastYear: { given, used },
    };
  }

  // Editing it changes no coupon already given: each one is a copy.
  async update(staff: StaffSession, dto: UpdateBirthdayCouponDto) {
    const businessId = staff.business.id;
    const data = {
      active: dto.active,
      title: dto.title,
      details: dto.details ?? null,
    };
    await this.prisma.birthdayCoupon.upsert({
      where: { businessId },
      create: { businessId, ...data },
      update: data,
    });
    return this.settings(staff);
  }

  // Hourly rather than once: a restart at the greeting hour only delays the
  // greetings to the next run. The e2e tests call giveAll themselves, since a
  // run landing mid-test would add coupons to their data.
  @Cron(`0 ${GREETING_HOUR}-${LAST_GREETING_HOUR} * * *`, {
    timeZone: TIME_ZONE,
    waitForCompletion: true,
    disabled: process.env.NODE_ENV === 'test',
  })
  async onSchedule() {
    await this.giveAll();
  }

  async giveAll(now = new Date()): Promise<number> {
    const today = localDay(now, TIME_ZONE);
    const { startsAt } = birthdayPeriod(today, TIME_ZONE);
    const customers = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT c."id"
      FROM "Customer" c
      JOIN "Business" b ON b."id" = c."businessId" AND b."active"
      JOIN "BirthdayCoupon" g ON g."businessId" = c."businessId" AND g."active"
      WHERE to_char(c."birthDate", 'MM-DD') = ANY(${birthdaysOn(today)})
        AND c."createdAt" < ${joinedBefore(today, TIME_ZONE)}
        AND EXISTS (
          SELECT 1 FROM "Pass" p
          WHERE p."customerId" = c."id" AND p."status" = 'ACTIVE'
        )
        AND NOT EXISTS (
          SELECT 1 FROM "Coupon" k
          WHERE k."customerId" = c."id" AND k."startsAt" = ${startsAt}
        )`;
    let given = 0;
    for (const { id } of customers) {
      const gift = await this.give(id, today, now);
      if (!gift) continue;
      given++;
      for (const passId of gift.passIds)
        await this.wallet.announce(passId, gift.message);
    }
    if (given > 0) this.logger.log(`Birthday coupons given: ${given}`);
    return given;
  }

  private async give(
    customerId: string,
    today: string,
    now: Date,
  ): Promise<Gift | null> {
    const period = birthdayPeriod(today, TIME_ZONE);
    try {
      return await this.prisma.$transaction(async (db) => {
        const customer = await db.customer.findUnique({
          where: { id: customerId },
          select: {
            name: true,
            businessId: true,
            business: {
              select: {
                name: true,
                birthdayCoupon: {
                  select: { active: true, title: true, details: true },
                },
              },
            },
            passes: { where: { status: 'ACTIVE' }, select: { id: true } },
          },
        });
        const gift = customer?.business.birthdayCoupon;
        if (!customer || !gift?.active || customer.passes.length === 0)
          return null;
        const coupon = await db.coupon.create({
          data: {
            businessId: customer.businessId,
            customerId,
            title: gift.title,
            details: gift.details,
            ...period,
          },
          select: { id: true },
        });
        const greeting = birthdayGreeting(
          customer.name,
          gift.title,
          couponDays(period, TIME_ZONE).endsOn,
        );
        const passIds = customer.passes.map(({ id }) => id);
        await db.pass.updateMany({
          where: { id: { in: passIds } },
          data: { lastMessage: greeting, updatedAt: now },
        });
        return {
          passIds,
          message: {
            id: `birthday-${coupon.id}`,
            header: customer.business.name,
            body: greeting,
          },
        };
      });
    } catch (error) {
      // Another run gave it first.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        return null;
      // Only the code: the error may carry the greeting, with the name in it.
      const code =
        error instanceof Prisma.PrismaClientKnownRequestError
          ? error.code
          : error instanceof Error
            ? error.name
            : 'unknown';
      this.logger.error(`Birthday coupon failed (${code})`);
      return null;
    }
  }
}
