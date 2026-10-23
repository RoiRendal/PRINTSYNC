import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  formatDayTitle,
  formatMonthTitle,
  formatWeekTitle,
  isSameDay,
  isSameMonth,
  monthGridDays,
  parseDateKey,
  startOfWeek,
  toDateKey,
  visibleRange,
  weekDays,
} from './calendar';

/*
 * The calendar's date arithmetic, with no React and no zone in the way.
 *
 * Every assertion below is about a LOCAL calendar day. The bug this file exists
 * to prevent is the one `DateField` documents at its own copy of `parseISO`:
 * `new Date('2026-10-06')` is UTC midnight, which is 5 October west of
 * Greenwich — a grid built that way draws the wrong column, and nothing throws.
 */

describe('parseDateKey', () => {
  it('reads a key as local midnight, not UTC midnight', () => {
    const date = parseDateKey('2026-10-06');
    expect(date).not.toBeNull();
    expect(date?.getFullYear()).toBe(2026);
    expect(date?.getMonth()).toBe(9);
    expect(date?.getDate()).toBe(6);
    // The point: the LOCAL day survives, whatever the machine's offset is.
    expect(toDateKey(date as Date)).toBe('2026-10-06');
  });

  it('refuses a date the calendar does not have, rather than rolling it forward', () => {
    // `new Date(2026, 1, 31)` silently becomes 3 March. A grid that moves a job
    // to a day it was never promised on is worse than one that refuses the input.
    expect(parseDateKey('2026-02-31')).toBeNull();
    expect(parseDateKey('2026-13-01')).toBeNull();
    expect(parseDateKey('2026-00-10')).toBeNull();
  });

  it('accepts a leap day and refuses a non-leap one', () => {
    expect(parseDateKey('2028-02-29')).not.toBeNull();
    expect(parseDateKey('2026-02-29')).toBeNull();
  });

  it('returns null for anything that is not a day key', () => {
    expect(parseDateKey('')).toBeNull();
    expect(parseDateKey('2026-10-06T00:00:00Z')).toBeNull();
    expect(parseDateKey('06/10/2026')).toBeNull();
  });
});

describe('addMonths', () => {
  it('clamps to the target month instead of skipping it', () => {
    // 31 January + 1 month is the end of February, never 3 March: paging a
    // calendar must not jump a month.
    expect(toDateKey(addMonths(parseDateKey('2026-01-31') as Date, 1))).toBe('2026-02-28');
    expect(toDateKey(addMonths(parseDateKey('2028-01-31') as Date, 1))).toBe('2028-02-29');
  });

  it('walks backwards across a year boundary', () => {
    expect(toDateKey(addMonths(parseDateKey('2026-01-15') as Date, -1))).toBe('2025-12-15');
  });

  it('leaves a day that exists in both months alone', () => {
    expect(toDateKey(addMonths(parseDateKey('2026-10-23') as Date, 1))).toBe('2026-11-23');
  });
});

describe('monthGridDays', () => {
  it('is always six rows of seven, so the grid never changes height', () => {
    // A month that fits in five weeks must still draw six: a grid that resizes
    // as the user pages moves everything underneath it.
    expect(monthGridDays(parseDateKey('2026-02-01') as Date)).toHaveLength(42);
    expect(monthGridDays(parseDateKey('2026-10-01') as Date)).toHaveLength(42);
  });

  it('starts on the Sunday before the 1st', () => {
    // 1 October 2026 is a Thursday, so the grid opens on Sunday 27 September.
    const days = monthGridDays(parseDateKey('2026-10-01') as Date);
    expect(toDateKey(days[0] as Date)).toBe('2026-09-27');
    expect((days[0] as Date).getDay()).toBe(0);
    expect(toDateKey(days[41] as Date)).toBe('2026-11-07');
  });

  it('holds every day of the month exactly once', () => {
    const days = monthGridDays(parseDateKey('2026-10-01') as Date).map(toDateKey);
    expect(days).toContain('2026-10-01');
    expect(days).toContain('2026-10-31');
    expect(new Set(days).size).toBe(42);
  });
});

describe('weekDays', () => {
  it('is seven days from Sunday, whatever day the cursor is', () => {
    const days = weekDays(parseDateKey('2026-10-23') as Date);
    expect(days).toHaveLength(7);
    expect(toDateKey(days[0] as Date)).toBe('2026-10-18');
    expect(toDateKey(days[6] as Date)).toBe('2026-10-24');
  });

  it('starts a Sunday on itself', () => {
    expect(toDateKey(startOfWeek(parseDateKey('2026-10-18') as Date))).toBe('2026-10-18');
  });
});

describe('visibleRange', () => {
  it('asks for the GRID, not the month — the leading week is on screen too', () => {
    // This is the whole reason the range is computed here rather than sent as
    // "2026-10": a job due on 28 September is drawn in October's first cells.
    expect(visibleRange('month', parseDateKey('2026-10-01') as Date)).toEqual({
      from: '2026-09-27',
      to: '2026-11-07',
    });
  });

  it('asks for the week when the week is what is drawn', () => {
    expect(visibleRange('week', parseDateKey('2026-10-23') as Date)).toEqual({
      from: '2026-10-18',
      to: '2026-10-24',
    });
  });
});

describe('titles', () => {
  it('names the month and the year', () => {
    expect(formatMonthTitle(parseDateKey('2026-10-23') as Date)).toBe('October 2026');
  });

  it('names both months when a week straddles two', () => {
    expect(formatWeekTitle(parseDateKey('2026-10-01') as Date)).toBe('Sep 27 – Oct 3, 2026');
  });

  it('drops the repeated month inside one week', () => {
    expect(formatWeekTitle(parseDateKey('2026-10-23') as Date)).toBe('Oct 18 – 24, 2026');
  });

  it('names a day in full, without asking the machine what language it speaks', () => {
    // Built from the module's own tables rather than `toLocaleDateString`: a
    // dialog titled differently on two staff laptops is a support call about a
    // missing order.
    expect(formatDayTitle(parseDateKey('2026-10-28') as Date)).toBe('Wednesday, 28 October 2026');
    expect(formatDayTitle(parseDateKey('2026-11-01') as Date)).toBe('Sunday, 1 November 2026');
  });
});

describe('day comparisons', () => {
  it('compares days, not instants', () => {
    const morning = new Date(2026, 9, 23, 0, 0, 1);
    const evening = new Date(2026, 9, 23, 23, 59, 59);
    expect(isSameDay(morning, evening)).toBe(true);
    expect(isSameDay(morning, addDays(morning, 1))).toBe(false);
  });

  it('compares months across years', () => {
    expect(isSameMonth(new Date(2026, 9, 1), new Date(2026, 9, 31))).toBe(true);
    expect(isSameMonth(new Date(2026, 9, 1), new Date(2025, 9, 1))).toBe(false);
  });
});
