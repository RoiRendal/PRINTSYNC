/**
 * The time dimension the forecast panel never had (audit finding B1).
 *
 * The panel answered "how many units over the horizon" but never "BY WHEN":
 * a manager could not tell whether an item runs out in ten days or in eight
 * weeks, or which orders are urgent versus routine. The number a shop
 * actually purchases against is **days of cover** — stock ÷ the fitted daily
 * rate — and the **projected stock-out date** that follows from it. Both are
 * derivable from fields the API already returns (`currentStock`,
 * `avgDailyDemand`), so B1 needs no backend change.
 *
 * Like `trendModel`, this is pure arithmetic with real edge cases (a rate of
 * zero, a stock of zero, a fraction of a day, a month boundary), and those
 * are cheapest to pin here, with no jsdom and no Recharts in the room.
 *
 * ### The two windows, kept honest
 *
 * `avgDailyDemand` is averaged over the year-to-date fitting window, so days
 * of cover mixes that rate with today's stock — the same basis disclosure
 * C1 asks for on the column beside it, carried in the cell tooltip. The
 * horizon projection is a separate basis and is not blended in here.
 *
 * ### Why the run-out date is floored
 *
 * Stock 10 at 1.5/day lasts 6.7 days: it covers six whole days and runs out
 * during the seventh. `Math.floor` lands the date on the day it hits zero
 * rather than rounding up a day the stock never reaches.
 */
export interface CoverReading {
  /** Days today's stock lasts at the fitted daily rate. Null when the item has no sales history. */
  daysOfCover: number | null;
  /** The day stock is projected to hit zero, as a LOCAL date. Null when `daysOfCover` is null. */
  runsOutOn: Date | null;
}

/**
 * Days of cover and the run-out date for one item.
 *
 * A daily rate of **zero** means the item has no sales in the fitting window
 * — "no data", not "no need" (finding B4). Dividing by it would produce
 * Infinity, and printing a date from it would invent one, so both readings
 * are null and the cell says so. That is the whole of B4's arithmetic: the
 * marker and the wording are the panel's, and they land in the tooltip.
 *
 * `from` is passed in rather than read from the clock here: the shop reads
 * its own calendar, and a function that reads the clock cannot be pinned to
 * a date in a test.
 */
export function coverReading(stock: number, avgDailyDemand: number, from: Date): CoverReading {
  if (!(avgDailyDemand > 0)) return { daysOfCover: null, runsOutOn: null };

  const daysOfCover = stock / avgDailyDemand;
  const runsOutOn = new Date(from);
  runsOutOn.setDate(runsOutOn.getDate() + Math.floor(daysOfCover));
  return { daysOfCover, runsOutOn };
}

/** "6.7" — one decimal, like the Avg Daily column beside it. "—" when there is nothing to project. */
export function formatDaysOfCover(daysOfCover: number | null): string {
  return daysOfCover === null ? '—' : daysOfCover.toFixed(1);
}

/** "Oct 20, 2026" — the shop's own calendar, not a UTC day that can differ by a night shift. */
export function formatRunOutDate(date: Date): string {
  return date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}
