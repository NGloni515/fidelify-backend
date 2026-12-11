import { DAY_MS, localDay, startOfDay } from '../dashboard/dashboard-rules.js';

export const MAX_TITLE_LENGTH = 40;
export const MAX_DETAILS_LENGTH = 120;
export const MAX_USES = 10_000;
export const MAX_DAYS_AHEAD = 365;

export type CouponStatus = 'SCHEDULED' | 'ACTIVE' | 'SOLD_OUT' | 'ENDED';

export interface CouponPeriod {
  startsAt: Date;
  expiresAt: Date;
}

interface CouponLimits extends CouponPeriod {
  maxUses: number | null;
}

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

// Date accepts 2027-02-30 and rolls it into March.
function isCalendarDay(day: string): boolean {
  if (!CALENDAR_DAY.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

// Noon UTC falls on that same calendar day in any zone within ±11 hours.
export function dayStart(day: string, timeZone: string): Date {
  return startOfDay(new Date(`${day}T12:00:00Z`), timeZone);
}

export function latestEnd(now: Date, timeZone: string): string {
  return addDays(localDay(now, timeZone), MAX_DAYS_AHEAD);
}

// Whole days in the business's time zone, the last one included.
export function couponPeriod(
  startsOn: string,
  endsOn: string,
  now: Date,
  timeZone: string,
): CouponPeriod {
  if (!isCalendarDay(startsOn) || !isCalendarDay(endsOn))
    throw new Error('Esa fecha no existe');
  if (startsOn < localDay(now, timeZone))
    throw new Error('El cupón no puede empezar en un día que ya pasó');
  if (endsOn < startsOn)
    throw new Error(
      'El cupón tiene que terminar el mismo día en que empieza o después',
    );
  if (endsOn > latestEnd(now, timeZone))
    throw new Error('El cupón puede durar hasta un año desde hoy');
  return {
    startsAt: dayStart(startsOn, timeZone),
    expiresAt: dayStart(addDays(endsOn, 1), timeZone),
  };
}

export function couponDays(coupon: CouponPeriod, timeZone: string) {
  return {
    startsOn: localDay(coupon.startsAt, timeZone),
    endsOn: localDay(new Date(coupon.expiresAt.getTime() - 1), timeZone),
  };
}

export function couponStatus(
  coupon: CouponLimits,
  uses: number,
  now: Date,
): CouponStatus {
  if (now >= coupon.expiresAt) return 'ENDED';
  if (coupon.maxUses !== null && uses >= coupon.maxUses) return 'SOLD_OUT';
  if (now < coupon.startsAt) return 'SCHEDULED';
  return 'ACTIVE';
}

// Still ahead for someone who has not used it: running, or about to start.
export function isOpen(coupon: CouponLimits, uses: number, now: Date): boolean {
  const status = couponStatus(coupon, uses, now);
  return status === 'ACTIVE' || status === 'SCHEDULED';
}

export function checkRedeem(status: CouponStatus, usedByCustomer: boolean) {
  if (status === 'ENDED') throw new Error('Este cupón ya terminó');
  if (status === 'SOLD_OUT') throw new Error('Este cupón ya se agotó');
  if (status === 'SCHEDULED') throw new Error('Este cupón todavía no empieza');
  if (usedByCustomer) throw new Error('Este cliente ya usó este cupón');
}
