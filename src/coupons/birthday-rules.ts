import { addDays, dayStart, type CouponPeriod } from './coupon-rules.js';

export const BIRTHDAY_COUPON_DAYS = 7;
export const MIN_DAYS_JOINED = 30;
export const GREETING_HOUR = 9;
export const LAST_GREETING_HOUR = 20;

const isLeapYear = (year: number) =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

// MM-DD of the birthdays celebrated on that day. In a common year February 29
// is celebrated on the 28th, or it would never come.
export function birthdaysOn(day: string): string[] {
  const monthDay = day.slice(5);
  return monthDay === '02-28' && !isLeapYear(Number(day.slice(0, 4)))
    ? ['02-28', '02-29']
    : [monthDay];
}

export function birthdayPeriod(day: string, timeZone: string): CouponPeriod {
  return {
    startsAt: dayStart(day, timeZone),
    expiresAt: dayStart(addDays(day, BIRTHDAY_COUPON_DAYS), timeZone),
  };
}

// Exclusive. The birthday is typed by the customer and nobody checks it, so
// joining on the day itself would get the gift on the spot.
export function joinedBefore(day: string, timeZone: string): Date {
  return dayStart(addDays(day, 1 - MIN_DAYS_JOINED), timeZone);
}
