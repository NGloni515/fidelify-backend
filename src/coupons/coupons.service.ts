import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { StaffSession } from '../auth/staff-session.js';
import { TIME_ZONE } from '../common/time-zone.js';
import { localDay } from '../dashboard/dashboard-rules.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isWriteConflict } from '../prisma/write-conflict.js';
import { WalletNotifierService } from '../wallet/wallet-notifier.service.js';
import {
  checkRedeem,
  couponDays,
  couponPeriod,
  couponStatus,
  latestEnd,
  MAX_DETAILS_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_USES,
  type CouponPeriod,
} from './coupon-rules.js';
import { CreateCouponDto } from './dto/create-coupon.dto.js';

const ENDED_LIMIT = 20;
const MAX_ATTEMPTS = 3;

const SELECT = {
  id: true,
  title: true,
  details: true,
  startsAt: true,
  expiresAt: true,
  maxUses: true,
  _count: { select: { redemptions: true } },
} satisfies Prisma.CouponSelect;

type CouponRow = Prisma.CouponGetPayload<{ select: typeof SELECT }>;

const toItem =
  (now: Date) =>
  ({ startsAt, expiresAt, maxUses, _count, ...coupon }: CouponRow) => ({
    ...coupon,
    ...couponDays({ startsAt, expiresAt }, TIME_ZONE),
    maxUses,
    uses: _count.redemptions,
    status: couponStatus(
      { startsAt, expiresAt, maxUses },
      _count.redemptions,
      now,
    ),
  });

@Injectable()
export class CouponsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletNotifierService,
  ) {}

  async overview(staff: StaffSession, now = new Date()) {
    const businessId = staff.business.id;
    const [running, ended] = await Promise.all([
      this.prisma.coupon.findMany({
        where: { businessId, expiresAt: { gt: now } },
        orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
        select: SELECT,
      }),
      this.prisma.coupon.findMany({
        where: { businessId, expiresAt: { lte: now } },
        orderBy: { expiresAt: 'desc' },
        take: ENDED_LIMIT,
        select: SELECT,
      }),
    ]);
    return {
      maxTitleLength: MAX_TITLE_LENGTH,
      maxDetailsLength: MAX_DETAILS_LENGTH,
      maxUses: MAX_USES,
      today: localDay(now, TIME_ZONE),
      latestEnd: latestEnd(now, TIME_ZONE),
      coupons: [...running, ...ended].map(toItem(now)),
    };
  }

  async create(staff: StaffSession, dto: CreateCouponDto, now = new Date()) {
    const businessId = staff.business.id;
    let period: CouponPeriod;
    try {
      period = couponPeriod(dto.startsOn, dto.endsOn, now, TIME_ZONE);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const coupon = await this.prisma.$transaction(async (db) => {
      const created = await db.coupon.create({
        data: {
          businessId,
          title: dto.title,
          details: dto.details ?? null,
          maxUses: dto.maxUses ?? null,
          ...period,
        },
        select: SELECT,
      });
      await this.touchCards(db, businessId, now);
      return created;
    });
    await this.wallet.businessChanged(businessId);
    return toItem(now)(coupon);
  }

  // One that never started is deleted: nobody could have used it.
  async end(staff: StaffSession, id: string, now = new Date()) {
    const businessId = staff.business.id;
    const coupon = await this.prisma.coupon.findFirst({
      where: { id, businessId },
      select: { startsAt: true, expiresAt: true },
    });
    if (!coupon) throw new NotFoundException('Cupón no encontrado');
    if (coupon.expiresAt <= now) return;
    await this.prisma.$transaction(async (db) => {
      if (coupon.startsAt > now) await db.coupon.delete({ where: { id } });
      else await db.coupon.update({ where: { id }, data: { expiresAt: now } });
      await this.touchCards(db, businessId, now);
    });
    await this.wallet.businessChanged(businessId);
  }

  async redeem(staff: StaffSession, serialNumber: string, couponId: string) {
    const pass = await this.prisma.pass.findFirst({
      where: {
        serialNumber,
        status: 'ACTIVE',
        program: { businessId: staff.business.id },
      },
      select: { id: true, customerId: true },
    });
    if (!pass?.customerId) throw new NotFoundException('Tarjeta no encontrada');
    const coupon = await this.reserve(
      staff,
      { id: pass.id, customerId: pass.customerId },
      couponId,
    );
    await this.wallet.passChanged(pass.id);
    return coupon;
  }

  // Serializable, so two cashiers at once cannot both take the last use of a
  // coupon: Postgres aborts one, and its retry sees the other's.
  private async reserve(
    staff: StaffSession,
    pass: { id: string; customerId: string },
    couponId: string,
  ) {
    for (let attempt = 1; ; attempt++) {
      const now = new Date();
      try {
        return await this.prisma.$transaction(
          async (db) => {
            const coupon = await db.coupon.findFirst({
              where: { id: couponId, businessId: staff.business.id },
              select: SELECT,
            });
            if (!coupon) throw new NotFoundException('Cupón no encontrado');
            const used = await db.couponRedemption.count({
              where: { couponId, customerId: pass.customerId },
            });
            try {
              checkRedeem(
                couponStatus(coupon, coupon._count.redemptions, now),
                used > 0,
              );
            } catch (e) {
              throw new BadRequestException((e as Error).message);
            }
            await db.couponRedemption.create({
              data: {
                couponId,
                customerId: pass.customerId,
                staffId: staff.id,
              },
            });
            await db.pass.update({
              where: { id: pass.id },
              data: { updatedAt: now },
            });
            return { id: coupon.id, title: coupon.title };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        )
          throw new BadRequestException('Este cliente ya usó este cupón');
        if (!isWriteConflict(error)) throw error;
        if (attempt >= MAX_ATTEMPTS)
          throw new ConflictException(
            'No se pudo canjear el cupón. Vuelve a intentarlo.',
          );
      }
    }
  }

  // Apple Wallet fetches again only the cards whose updatedAt moved.
  private touchCards(
    db: Prisma.TransactionClient,
    businessId: string,
    now: Date,
  ) {
    return db.pass.updateMany({
      where: { status: 'ACTIVE', program: { businessId } },
      data: { updatedAt: now },
    });
  }
}
