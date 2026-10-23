import { MONTH_NAMES } from './months';

/**
 * The date arithmetic a calendar needs, with no React and no dependency.
 *
 * ### Every date here is a LOCAL calendar day
 *
 * `parseDateKey('2026-10-06')` builds a `Date` from parts, never from the string.
 * `new Date('2026-10-06')` parses as UTC midnight, which renders as the 5th in
 * any negative-offset zone — the classic off-by-one that `DateField` documents at
 * its own copy of this function. The same rule holds here, for the same reason:
 * a grid built on UTC midnights draws the wrong column west of Greenwich.
 *
 * The shop's own zone is the *server's* business (`shared/shopClock.ts` on the
 * API): it decides which day an instant belongs to. This module only asks "what
 * does the local calendar say", which is the same question the Orders table's
 * overdue check already asks.
 */

/** Sunday first — the grid order both this app and ERPNext draw. */
export const WEEKDAY_LABELS: readonly string[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The same days spelled out, for a dialog title. */
const WEEKDAY_NAMES: readonly string[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/** A month grid is always six rows: sizing it to the month makes it jump. */
const WEEKS_SHOWN = 6;

/** `YYYY-MM-DD` → a Date at local midnight, or `null` for anything malformed. */
export function parseDateKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);

  // `2026-02-31` would roll into March. A date the calendar does not have is not
  // a date, and a grid that silently moves it is worse than one that refuses it.
  const isRealDate =
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;

  return isRealDate ? date : null;
}

/** A Date → `YYYY-MM-DD`, using the LOCAL day. */
export function toDateKey(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Local midnight of `date`. */
export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** `date` shifted by whole days. Calendar arithmetic, so no zone can add one. */
export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/**
 * `date` shifted by whole months.
 *
 * The day is clamped to the target month's length, so 31 January + 1 month is 28
 * (or 29) February rather than 3 March. Paging a calendar must never skip a
 * month.
 */
export function addMonths(date: Date, months: number): Date {
  const year = date.getFullYear();
  const month = date.getMonth() + months;
  const lastDayOfTarget = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(date.getDate(), lastDayOfTarget));
}

/** The Sunday on or before `date`. */
export function startOfWeek(date: Date): Date {
  return addDays(startOfDay(date), -date.getDay());
}

/**
 * The 42 cells of the month grid containing `date`, Sunday first.
 *
 * Six rows always, even when the month would fit in five: a grid that changes
 * height between months moves everything under it as the user pages.
 */
export function monthGridDays(date: Date): Date[] {
  const firstOfMonth = new Date(date.getFullYear(), date.getMonth(), 1);
  const gridStart = addDays(firstOfMonth, -firstOfMonth.getDay());
  return Array.from({ length: WEEKS_SHOWN * 7 }, (_, index) => addDays(gridStart, index));
}

/** The seven days of the week containing `date`, Sunday first. */
export function weekDays(date: Date): Date[] {
  const first = startOfWeek(date);
  return Array.from({ length: 7 }, (_, index) => addDays(first, index));
}

/**
 * The window the grid is drawing, as the two day keys the API is asked for.
 *
 * ⚠ This is the **visible range**, not the month. A month grid starts on the
 * Sunday before the 1st, so a job due on 28 September belongs on October's
 * screen — asking the server for "October" would leave that cell empty while the
 * grid claims to show it.
 */
export function visibleRange(layout: 'month' | 'week', cursor: Date): { from: string; to: string } {
  const days = layout === 'month' ? monthGridDays(cursor) : weekDays(cursor);
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last) throw new Error('visibleRange received an empty grid.');
  return { from: toDateKey(first), to: toDateKey(last) };
}

/** "October 2026" — the month view's title. */
export function formatMonthTitle(date: Date): string {
  return `${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

/**
 * "Thursday, 29 October 2026" — the title of one day's list.
 *
 * Built from the same tables as the grid rather than from `toLocaleDateString`,
 * so the wording cannot change with the machine's locale: a dialog titled
 * differently on two staff laptops is a support call about a missing order.
 */
export function formatDayTitle(date: Date): string {
  return `${WEEKDAY_NAMES[date.getDay()]}, ${date.getDate()} ${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

/** "Oct 25 – Oct 31, 2026" — the week view's title. */
export function formatWeekTitle(date: Date): string {
  const days = weekDays(date);
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last) throw new Error('formatWeekTitle received an empty week.');

  const shortMonth = (value: Date) => (MONTH_NAMES[value.getMonth()] ?? '').slice(0, 3);
  const start = `${shortMonth(first)} ${first.getDate()}`;
  // A week that straddles two months names both, because "Oct 32" is not a day.
  const end =
    first.getMonth() === last.getMonth()
      ? `${last.getDate()}`
      : `${shortMonth(last)} ${last.getDate()}`;

  return `${start} – ${end}, ${last.getFullYear()}`;
}

/** Today, at local midnight. */
export function today(): Date {
  return startOfDay(new Date());
}

/** Is `date` the same local day as `other`? */
export function isSameDay(date: Date, other: Date): boolean {
  return toDateKey(date) === toDateKey(other);
}

/** Is `date` in the month `other` is in? Used to dim the grid's leading/trailing days. */
export function isSameMonth(date: Date, other: Date): boolean {
  return date.getFullYear() === other.getFullYear() && date.getMonth() === other.getMonth();
}
