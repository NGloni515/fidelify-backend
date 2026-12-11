import {
  checkRedeem,
  couponDays,
  couponPeriod,
  couponStatus,
  isOpen,
  latestEnd,
} from './coupon-rules.js';

const ECUADOR = 'America/Guayaquil';
const at = (iso: string) => new Date(iso);

describe('couponPeriod', () => {
  const now = at('2027-02-09T12:00:00Z');

  it('runs from the start of the first day to the end of the last one, in Ecuador', () => {
    expect(couponPeriod('2027-02-10', '2027-02-14', now, ECUADOR)).toEqual({
      startsAt: at('2027-02-10T05:00:00Z'),
      expiresAt: at('2027-02-15T05:00:00Z'),
    });
  });

  it('takes today as Ecuador sees it, not UTC', () => {
    const lateEvening = at('2027-02-10T04:00:00Z');
    expect(
      couponPeriod('2027-02-09', '2027-02-09', lateEvening, ECUADOR),
    ).toEqual({
      startsAt: at('2027-02-09T05:00:00Z'),
      expiresAt: at('2027-02-10T05:00:00Z'),
    });
    expect(() =>
      couponPeriod('2027-02-08', '2027-02-09', lateEvening, ECUADOR),
    ).toThrow('El cupón no puede empezar en un día que ya pasó');
  });

  it('rejects an end before the start', () => {
    expect(() =>
      couponPeriod('2027-02-14', '2027-02-13', now, ECUADOR),
    ).toThrow(
      'El cupón tiene que terminar el mismo día en que empieza o después',
    );
  });

  it('rejects days that do not exist', () => {
    expect(() =>
      couponPeriod('2027-02-30', '2027-03-01', now, ECUADOR),
    ).toThrow('Esa fecha no existe');
    expect(() => couponPeriod('2027-2-10', '2027-02-14', now, ECUADOR)).toThrow(
      'Esa fecha no existe',
    );
  });

  it('lasts up to a year from today', () => {
    expect(latestEnd(now, ECUADOR)).toBe('2028-02-09');
    expect(() =>
      couponPeriod('2027-02-10', '2028-02-09', now, ECUADOR),
    ).not.toThrow();
    expect(() =>
      couponPeriod('2027-02-10', '2028-02-10', now, ECUADOR),
    ).toThrow('El cupón puede durar hasta un año desde hoy');
  });
});

describe('couponDays', () => {
  it('gives back the days the coupon was created with', () => {
    expect(
      couponDays(
        {
          startsAt: at('2027-02-10T05:00:00Z'),
          expiresAt: at('2027-02-15T05:00:00Z'),
        },
        ECUADOR,
      ),
    ).toEqual({ startsOn: '2027-02-10', endsOn: '2027-02-14' });
  });

  it('ends on the day it was ended early', () => {
    expect(
      couponDays(
        {
          startsAt: at('2027-02-10T05:00:00Z'),
          expiresAt: at('2027-02-12T20:00:00Z'),
        },
        ECUADOR,
      ).endsOn,
    ).toBe('2027-02-12');
  });
});

describe('couponStatus', () => {
  const coupon = {
    startsAt: at('2027-02-10T05:00:00Z'),
    expiresAt: at('2027-02-15T05:00:00Z'),
    maxUses: 50,
  };

  it('follows the period', () => {
    expect(couponStatus(coupon, 0, at('2027-02-10T04:59:59Z'))).toBe(
      'SCHEDULED',
    );
    expect(couponStatus(coupon, 0, at('2027-02-10T05:00:00Z'))).toBe('ACTIVE');
    expect(couponStatus(coupon, 0, at('2027-02-15T05:00:00Z'))).toBe('ENDED');
  });

  it('runs out at its last use, and ending wins over running out', () => {
    const during = at('2027-02-12T12:00:00Z');
    expect(couponStatus(coupon, 49, during)).toBe('ACTIVE');
    expect(couponStatus(coupon, 50, during)).toBe('SOLD_OUT');
    expect(couponStatus(coupon, 50, at('2027-02-16T00:00:00Z'))).toBe('ENDED');
    expect(couponStatus({ ...coupon, maxUses: null }, 5000, during)).toBe(
      'ACTIVE',
    );
  });

  it('is open while it runs or before it starts', () => {
    expect(isOpen(coupon, 0, at('2027-02-01T00:00:00Z'))).toBe(true);
    expect(isOpen(coupon, 10, at('2027-02-12T12:00:00Z'))).toBe(true);
    expect(isOpen(coupon, 50, at('2027-02-12T12:00:00Z'))).toBe(false);
    expect(isOpen(coupon, 0, at('2027-02-15T05:00:00Z'))).toBe(false);
  });
});

describe('checkRedeem', () => {
  it('lets an active coupon through once per customer', () => {
    expect(() => checkRedeem('ACTIVE', false)).not.toThrow();
    expect(() => checkRedeem('ACTIVE', true)).toThrow(
      'Este cliente ya usó este cupón',
    );
  });

  it('says why a coupon cannot be used', () => {
    expect(() => checkRedeem('SCHEDULED', false)).toThrow(
      'Este cupón todavía no empieza',
    );
    expect(() => checkRedeem('SOLD_OUT', false)).toThrow(
      'Este cupón ya se agotó',
    );
    expect(() => checkRedeem('ENDED', true)).toThrow('Este cupón ya terminó');
  });
});
