import type { Prisma } from '../generated/prisma/client.js';
import { isOpen } from './coupon-rules.js';

export interface OpenCoupon {
  id: string;
  title: string;
  details: string | null;
  startsAt: Date;
  expiresAt: Date;
  maxUses: number | null;
  customerId: string | null;
}

// The coupons each customer can still use, now or once they start; the cashier
// and the card both read them from here. Soonest to end first.
export async function openCoupons(
  db: Prisma.TransactionClient,
  businessId: string,
  customerIds: string[],
  now: Date,
): Promise<Map<string, OpenCoupon[]>> {
  const coupons = await db.coupon.findMany({
    where: {
      businessId,
      expiresAt: { gt: now },
      OR: [{ customerId: null }, { customerId: { in: customerIds } }],
    },
    orderBy: [{ expiresAt: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      title: true,
      details: true,
      startsAt: true,
      expiresAt: true,
      maxUses: true,
      customerId: true,
      _count: { select: { redemptions: true } },
    },
  });
  const open = coupons
    .filter((coupon) => isOpen(coupon, coupon._count.redemptions, now))
    .map(({ _count, ...coupon }) => coupon);

  const used =
    open.length > 0 && customerIds.length > 0
      ? await db.couponRedemption.findMany({
          where: {
            couponId: { in: open.map(({ id }) => id) },
            customerId: { in: customerIds },
          },
          select: { couponId: true, customerId: true },
        })
      : [];
  const usedBy = new Set(
    used.map(({ couponId, customerId }) => `${couponId}:${customerId}`),
  );

  return new Map(
    customerIds.map((customerId) => [
      customerId,
      open.filter(
        (coupon) =>
          (coupon.customerId === null || coupon.customerId === customerId) &&
          !usedBy.has(`${coupon.id}:${customerId}`),
      ),
    ]),
  );
}
