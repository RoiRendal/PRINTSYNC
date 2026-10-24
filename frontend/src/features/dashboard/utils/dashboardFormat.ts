import { parseDateKey, startOfDay } from '../../../shared/lib/calendar';
import type { OrdersSummary } from '../../orders/types';

/**
 * The Workspace's numbers, formatted in one place.
 *
 * ### Why module-level formatters
 *
 * `Intl.NumberFormat` is expensive to construct and this page prints a dozen
 * figures on every load — the same reason the calendar hoists its own. Two
 * instances cover everything here: one for money (always two decimals, because a
 * total that reads `₱8,450` beside one that reads `₱8,450.00` looks like two
 * different kinds of number) and one for counts.
 *
 * ### Why `en-PH`
 *
 * The shop is Philippine. Pinning the locale rather than leaving it to the
 * machine is the same argument `formatDayTitle` makes: a figure grouped one way on
 * the counter tablet and another way on the office laptop is a support call.
 */
const AMOUNT = new Intl.NumberFormat('en-PH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const COUNT = new Intl.NumberFormat('en-PH');

/** `8450` → `"8,450.00"`. The currency symbol is the caller's business. */
export function formatAmount(value: number): string {
  return AMOUNT.format(Number.isFinite(value) ? value : 0);
}

/** `8450` → `"₱8,450.00"`. */
export function formatMoney(value: number, currencySymbol: string): string {
  return `${currencySymbol}${formatAmount(value)}`;
}

/** `1234` → `"1,234"`. */
export function formatCount(value: number): string {
  return COUNT.format(Number.isFinite(value) ? value : 0);
}

/**
 * The day this payload is *about* — the shop's today, according to the server.
 *
 * Two sources, both server-side, in order of precision:
 *
 *   1. `intake14` ends on the day the RPC computed its bands against. That is the
 *      exact date `dueToday` and `overdue` were counted with, so a row's lateness
 *      and the tile above it can never be measured against different days.
 *   2. `asOf` is the shop's wall clock at the same moment, if the series is empty.
 *
 * **Never `new Date()`.** The browser's day is not the shop's day, and a tablet
 * whose clock is a day out would relabel every row on the page.
 */
export function shopDayOf(summary: Pick<OrdersSummary, 'intake14' | 'asOf'>): string | null {
  const fromSeries = summary.intake14.at(-1)?.date;
  if (fromSeries) return fromSeries;
  const fromClock = summary.asOf.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(fromClock) ? fromClock : null;
}

/**
 * How many days `dueDate` sits before `shopDay`; 0 when it is today or later.
 *
 * Day arithmetic goes through the calendar's own helpers, which work in local
 * midnights — so no zone can add or remove a day, the same rule `addDays` states.
 * A missing date on either side reads as "not late", which is the honest answer
 * for a job with no promise to have missed.
 */
export function daysLate(dueDate: string | null, shopDay: string | null): number {
  if (!dueDate || !shopDay) return 0;
  const due = parseDateKey(dueDate);
  const today = parseDateKey(shopDay);
  if (!due || !today) return 0;
  const diff = startOfDay(today).getTime() - startOfDay(due).getTime();
  return Math.max(0, Math.round(diff / 86_400_000));
}
