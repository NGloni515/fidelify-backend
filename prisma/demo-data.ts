import { hashPassword } from '../src/auth/password.js';
import { newAuthToken } from '../src/common/serial.js';
import { TIME_ZONE } from '../src/common/time-zone.js';
import {
  birthdayPeriod,
  GREETING_HOUR,
} from '../src/coupons/birthday-rules.js';
import { addDays, couponDays, dayStart } from '../src/coupons/coupon-rules.js';
import { localDay } from '../src/dashboard/dashboard-rules.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { CONSENT_TEXT } from '../src/public/public.service.js';
import { birthdayGreeting } from '../src/wallet/wallet-pass.js';

export const DEMO_SLUG = 'demo';
export const DEMO_OWNER_EMAIL = 'demo@fidelifyec.com';
export const DEMO_CASHIER_EMAIL = 'demo-caja@fidelifyec.com';

const STAMPS_REQUIRED = 5;
const DAY = 24 * 60 * 60 * 1000;

interface DemoCustomer {
  code: string;
  name: string;
  phone: string;
  stamps: number;
  redeemed: number;
  joinedDaysAgo: number;
  // Movements end this many days ago instead of today: a customer who stopped
  // coming.
  lastSeenDaysAgo?: number;
  adjustment?: { stamps: number; note: string };
  // Days from today, in Ecuador: negative, it already came this year.
  birthday?: number;
}

// Fixed codes so a demo script can say "search FL-DEMO-CAMILA" after any reset.
const CUSTOMERS: DemoCustomer[] = [
  {
    code: 'CAMILA',
    name: 'Camila Torres',
    phone: '0990000101',
    stamps: 3,
    redeemed: 0,
    joinedDaysAgo: 40,
    birthday: -2,
  },
  {
    code: 'LUIS',
    name: 'Luis Andrade',
    phone: '0990000102',
    stamps: 3,
    redeemed: 0,
    joinedDaysAgo: 35,
    adjustment: { stamps: 1, note: 'Sello que la caja olvidó dar' },
  },
  {
    code: 'MARIA',
    name: 'María José Vera',
    phone: '0990000103',
    stamps: 5,
    redeemed: 0,
    joinedDaysAgo: 30,
    birthday: 20,
  },
  {
    code: 'ANDRES',
    name: 'Andrés Salazar',
    phone: '0990000104',
    stamps: 11,
    redeemed: 1,
    joinedDaysAgo: 25,
  },
  {
    code: 'DANIELA',
    name: 'Daniela Ruiz',
    phone: '0990000105',
    stamps: 1,
    redeemed: 0,
    joinedDaysAgo: 20,
  },
  {
    code: 'JORGE',
    name: 'Jorge Molina',
    phone: '0990000106',
    stamps: 7,
    redeemed: 1,
    joinedDaysAgo: 15,
  },
  {
    code: 'PEDRO',
    name: 'Pedro Cevallos',
    phone: '0990000107',
    stamps: 2,
    redeemed: 0,
    joinedDaysAgo: 75,
    lastSeenDaysAgo: 45,
    birthday: 120,
  },
];

interface DemoCoupon {
  title: string;
  details?: string;
  // Days from today, in Ecuador: the first and the last one it applies.
  from: number;
  to: number;
  maxUses?: number;
  usedBy: { code: string; daysAgo: number }[];
}

const BIRTHDAY_GIFT = {
  title: '1 cono gratis',
  details: 'De cualquier sabor.',
};

const COUPONS: DemoCoupon[] = [
  {
    title: '2x1 en conos',
    details: 'Pide dos conos de una bola y paga uno.',
    from: -3,
    to: 25,
    maxUses: 50,
    usedBy: [
      { code: 'ANDRES', daysAgo: 2 },
      { code: 'JORGE', daysAgo: 1 },
    ],
  },
  {
    title: 'Topping gratis',
    details: 'Por el Día del Niño, en cualquier helado.',
    from: -20,
    to: -14,
    usedBy: [
      { code: 'CAMILA', daysAgo: 19 },
      { code: 'LUIS', daysAgo: 17 },
      { code: 'MARIA', daysAgo: 15 },
    ],
  },
];

export interface DemoCard {
  serialNumber: string;
  customerName: string;
  balance: number;
  rewardsReady: number;
}

// Deletes the demo business with everything under it and builds it again, in
// one transaction: a failure leaves the previous demo untouched.
export async function resetDemo(
  prisma: PrismaClient,
  password: string,
  now = new Date(),
): Promise<{ stampsRequired: number; cards: DemoCard[] }> {
  const passwordHash = await hashPassword(password);

  return prisma.$transaction(
    async (db) => {
      // Movements first: see "Borrar un negocio" in agent/coding-standards.md.
      await db.transaction.deleteMany({
        where: { pass: { program: { business: { slug: DEMO_SLUG } } } },
      });
      await db.business.deleteMany({ where: { slug: DEMO_SLUG } });

      const business = await db.business.create({
        data: {
          name: 'Heladería Demo',
          slug: DEMO_SLUG,
          colors: {
            background: '#C2185B',
            foreground: '#FFFFFF',
            label: '#FCE4EC',
          },
          branches: { create: { name: 'Local principal' } },
          programs: {
            create: {
              name: 'Tarjeta de sellos',
              stampsRequired: STAMPS_REQUIRED,
              rewardText: '1 helado gratis',
            },
          },
        },
        include: { branches: true, programs: true },
      });
      const branch = business.branches[0];
      const program = business.programs[0];

      const [owner, cashier] = await Promise.all([
        db.staffUser.create({
          data: {
            businessId: business.id,
            branchId: branch.id,
            name: 'Dueña Demo',
            email: DEMO_OWNER_EMAIL,
            role: 'OWNER',
            passwordHash,
          },
        }),
        db.staffUser.create({
          data: {
            businessId: business.id,
            branchId: branch.id,
            name: 'Caja Demo',
            email: DEMO_CASHIER_EMAIL,
            role: 'CASHIER',
            passwordHash,
          },
        }),
      ]);

      await db.birthdayCoupon.create({
        data: { businessId: business.id, active: true, ...BIRTHDAY_GIFT },
      });

      const today = localDay(now, TIME_ZONE);
      const cards: DemoCard[] = [];
      const customerIds = new Map<string, string>();
      for (const c of CUSTOMERS) {
        const joinedAt = new Date(now.getTime() - c.joinedDaysAgo * DAY);
        const held = c.stamps + (c.adjustment?.stamps ?? 0);
        const earned = Math.floor(held / STAMPS_REQUIRED);
        const balance = held % STAMPS_REQUIRED;
        const rewardsReady = earned - c.redeemed;

        const customer = await db.customer.create({
          data: {
            businessId: business.id,
            name: c.name,
            phone: c.phone,
            consentAt: joinedAt,
            consentText: CONSENT_TEXT,
            createdAt: joinedAt,
            // A leap year, so a February 29 birthday is a valid date.
            birthDate:
              c.birthday === undefined
                ? undefined
                : new Date(
                    `1996${addDays(today, c.birthday).slice(4)}T00:00:00Z`,
                  ),
          },
        });
        customerIds.set(c.code, customer.id);
        const pass = await db.pass.create({
          data: {
            programId: program.id,
            customerId: customer.id,
            serialNumber: `FL-DEMO-${c.code}`,
            authToken: newAuthToken(),
            balance,
            rewardsReady,
            createdAt: joinedAt,
          },
        });

        // Movements spread evenly between joining and today: stamps, then the
        // adjustment, then redemptions.
        const adjustments = c.adjustment
          ? [
              {
                type: 'ADJUST' as const,
                amount: c.adjustment.stamps,
                note: c.adjustment.note,
              },
            ]
          : [];
        const slots = c.stamps + adjustments.length + c.redeemed;
        const until = now.getTime() - (c.lastSeenDaysAgo ?? 0) * DAY;
        const at = (n: number) =>
          new Date(
            joinedAt.getTime() +
              ((n + 1) * (until - joinedAt.getTime())) / (slots + 1),
          );
        await db.transaction.createMany({
          data: [
            ...Array.from({ length: c.stamps }, (_, n) => ({
              type: 'STAMP' as const,
              amount: 1,
              createdAt: at(n),
            })),
            ...adjustments.map((movement) => ({
              ...movement,
              createdAt: at(c.stamps),
            })),
            ...Array.from({ length: c.redeemed }, (_, n) => ({
              type: 'REDEEM' as const,
              amount: -1,
              createdAt: at(c.stamps + adjustments.length + n),
            })),
          ].map((movement) => ({
            ...movement,
            passId: pass.id,
            staffId: movement.type === 'ADJUST' ? owner.id : cashier.id,
            branchId: branch.id,
          })),
        });

        if (c.birthday !== undefined && c.birthday <= 0)
          await giveBirthdayGift(db, {
            businessId: business.id,
            customerId: customer.id,
            customerName: c.name,
            passId: pass.id,
            birthday: addDays(today, c.birthday),
          });

        cards.push({
          serialNumber: pass.serialNumber,
          customerName: c.name,
          balance,
          rewardsReady,
        });
      }

      for (const coupon of COUPONS) {
        await db.coupon.create({
          data: {
            businessId: business.id,
            title: coupon.title,
            details: coupon.details,
            maxUses: coupon.maxUses,
            startsAt: dayStart(addDays(today, coupon.from), TIME_ZONE),
            expiresAt: dayStart(addDays(today, coupon.to + 1), TIME_ZONE),
            createdAt: dayStart(addDays(today, coupon.from - 1), TIME_ZONE),
            redemptions: {
              create: coupon.usedBy.map(({ code, daysAgo }) => ({
                customerId: customerIds.get(code),
                staffId: cashier.id,
                createdAt: new Date(now.getTime() - daysAgo * DAY),
              })),
            },
          },
        });
      }
      return { stampsRequired: STAMPS_REQUIRED, cards };
    },
    { timeout: 30_000 },
  );
}

// What the job would have left on that birthday, at the greeting hour.
async function giveBirthdayGift(
  db: Pick<PrismaClient, 'coupon' | 'pass'>,
  gift: {
    businessId: string;
    customerId: string;
    customerName: string;
    passId: string;
    birthday: string;
  },
) {
  const period = birthdayPeriod(gift.birthday, TIME_ZONE);
  await db.coupon.create({
    data: {
      businessId: gift.businessId,
      customerId: gift.customerId,
      ...BIRTHDAY_GIFT,
      ...period,
      createdAt: new Date(
        period.startsAt.getTime() + GREETING_HOUR * 60 * 60 * 1000,
      ),
    },
  });
  await db.pass.update({
    where: { id: gift.passId },
    data: {
      lastMessage: birthdayGreeting(
        gift.customerName,
        BIRTHDAY_GIFT.title,
        couponDays(period, TIME_ZONE).endsOn,
      ),
    },
  });
}
