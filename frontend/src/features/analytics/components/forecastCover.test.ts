import { describe, it, expect } from 'vitest';
import { coverReading, formatDaysOfCover, formatRunOutDate } from './forecastCover';

/**
 * The B1 arithmetic, pinned.
 *
 * The panel had no time dimension at all: no way to tell an item that runs
 * out in ten days from one that runs out in eight weeks. These tests pin
 * the two readings (days of cover, run-out date) and their edges — a rate
 * of zero (no sales history, "no data" rather than "no need"), a stock of
 * zero, a fraction of a day, and the month/year rollover a naive date
 * addition gets wrong.
 */

/** The shop's clock: a fixed local date, so the arithmetic is deterministic. */
const OCT_14 = new Date(2026, 9, 14, 10, 30);

describe('coverReading measures how long the shelf lasts', () => {
  it('divides stock by the fitted daily rate', () => {
    // 100 units at 2.5/day — forty days.
    const reading = coverReading(100, 2.5, OCT_14);

    expect(reading.daysOfCover).toBe(40);
    expect(reading.runsOutOn).not.toBeNull();
  });

  it('floors a fraction of a day onto the day the stock hits zero', () => {
    // 10 at 1.5/day is 6.67 days: six whole days, out during the seventh —
    // 14 October + 6 days is 20 October, not the 21st.
    const reading = coverReading(10, 1.5, OCT_14);

    expect(reading.daysOfCover).toBeCloseTo(6.67, 2);
    expect(reading.runsOutOn!.getFullYear()).toBe(2026);
    expect(reading.runsOutOn!.getMonth()).toBe(9);
    expect(reading.runsOutOn!.getDate()).toBe(20);
  });

  it('runs out today when the shelf is empty', () => {
    const reading = coverReading(0, 2, OCT_14);

    expect(reading.daysOfCover).toBe(0);
    expect(reading.runsOutOn!.getDate()).toBe(14);
    expect(reading.runsOutOn!.getMonth()).toBe(9);
  });

  it('runs out today when the rate outruns the stock within a day', () => {
    // 1 unit at 3/day is a third of a day — still today, not tomorrow.
    const reading = coverReading(1, 3, OCT_14);

    expect(reading.daysOfCover).toBeCloseTo(0.33, 2);
    expect(reading.runsOutOn!.getDate()).toBe(14);
  });

  it('has nothing to project when the item never sold', () => {
    // Finding B4's boundary: a zero rate is "no data", not "no need". The
    // alternative — dividing by zero — is Infinity, and a date from it is
    // invented. Both readings are null so the cell can say so.
    const reading = coverReading(8, 0, OCT_14);

    expect(reading.daysOfCover).toBeNull();
    expect(reading.runsOutOn).toBeNull();
  });

  it('treats a negative rate as no history rather than a negative clock', () => {
    const reading = coverReading(8, -1, OCT_14);

    expect(reading.daysOfCover).toBeNull();
    expect(reading.runsOutOn).toBeNull();
  });

  it('rolls the run-out date over the month and the year', () => {
    // 20 December + 15 days is 4 January — next YEAR.
    const reading = coverReading(15, 1, new Date(2026, 11, 20, 9, 0));

    expect(reading.daysOfCover).toBe(15);
    expect(reading.runsOutOn!.getFullYear()).toBe(2027);
    expect(reading.runsOutOn!.getMonth()).toBe(0);
    expect(reading.runsOutOn!.getDate()).toBe(4);
  });

  it('rolls through February in a leap year', () => {
    // 2028 is a leap year: 25 February + 5 days is 1 March, not 29 February.
    const reading = coverReading(5, 1, new Date(2028, 1, 25, 9, 0));

    expect(reading.runsOutOn!.getMonth()).toBe(2);
    expect(reading.runsOutOn!.getDate()).toBe(1);
  });

  it('does not let the clock read by the caller leak a time of day', () => {
    // The date is a local DAY: the reading carries no hour, so a panel
    // opened at 09:00 and one at 17:00 name the same run-out day.
    const reading = coverReading(100, 2.5, OCT_14);
    const reading2 = coverReading(100, 2.5, new Date(2026, 9, 14, 23, 45));

    expect(reading.runsOutOn!.getDate()).toBe(reading2.runsOutOn!.getDate());
  });
});

describe('the two formatters', () => {
  it('shows cover to one decimal, like the Avg Daily column beside it', () => {
    expect(formatDaysOfCover(6.666)).toBe('6.7');
    expect(formatDaysOfCover(40)).toBe('40.0');
    expect(formatDaysOfCover(0)).toBe('0.0');
  });

  it('shows a dash when there is nothing to project', () => {
    expect(formatDaysOfCover(null)).toBe('—');
  });

  it('names the run-out date with the month, the day and the year', () => {
    expect(formatRunOutDate(new Date(2026, 9, 20, 10, 30))).toBe('Oct 20, 2026');
    expect(formatRunOutDate(new Date(2027, 0, 4, 10, 30))).toBe('Jan 4, 2027');
  });
});
