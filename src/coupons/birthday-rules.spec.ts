import { birthdayPeriod, birthdaysOn, joinedBefore } from './birthday-rules.js';

const ECUADOR = 'America/Guayaquil';
const at = (iso: string) => new Date(iso);

describe('birthdaysOn', () => {
  it('is the same month and day', () => {
    expect(birthdaysOn('2027-03-08')).toEqual(['03-08']);
  });

  it('celebrates February 29 on the 28th of a common year', () => {
    expect(birthdaysOn('2027-02-28')).toEqual(['02-28', '02-29']);
  });

  it('keeps February 29 to itself in a leap year', () => {
    expect(birthdaysOn('2028-02-28')).toEqual(['02-28']);
    expect(birthdaysOn('2028-02-29')).toEqual(['02-29']);
  });

  it('counts 2100 as a common year and 2000 as a leap one', () => {
    expect(birthdaysOn('2100-02-28')).toEqual(['02-28', '02-29']);
    expect(birthdaysOn('2000-02-28')).toEqual(['02-28']);
  });
});

describe('birthdayPeriod', () => {
  it('lasts seven whole days in Ecuador, the birthday first', () => {
    expect(birthdayPeriod('2027-03-08', ECUADOR)).toEqual({
      startsAt: at('2027-03-08T05:00:00Z'),
      expiresAt: at('2027-03-15T05:00:00Z'),
    });
  });

  it('crosses into the next year', () => {
    expect(birthdayPeriod('2027-12-29', ECUADOR)).toEqual({
      startsAt: at('2027-12-29T05:00:00Z'),
      expiresAt: at('2028-01-05T05:00:00Z'),
    });
  });
});

describe('joinedBefore', () => {
  it('lets in whoever joined 30 days before the birthday, not 29', () => {
    // 30 days before March 8 is February 6.
    const limit = joinedBefore('2027-03-08', ECUADOR);
    expect(limit).toEqual(at('2027-02-07T05:00:00Z'));
    expect(at('2027-02-07T04:59:59Z') < limit).toBe(true);
    expect(at('2027-02-07T05:00:00Z') < limit).toBe(false);
  });
});
