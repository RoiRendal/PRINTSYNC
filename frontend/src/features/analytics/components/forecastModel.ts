import type { InventoryForecastItem } from '../api/analyticsApi';

/**
 * Every calculation the forecast panel draws, as pure functions.
 *
 * The section component keeps the rendering and nothing else — the
 * `trendModel.ts` precedent. Two reasons: the arithmetic here has real
 * edge cases (a zero rate, an item with no sales history, a status rule
 * that must agree with the order quantity beside it) and those are
 * cheapest to pin as unit tests with no jsdom and no Recharts in the
 * room; and the panel was rebuilt because its old logic hid behind its
 * rendering.
 *
 * ### What the panel answers
 *
 * The question a shop purchases against is not "how many units over the
 * horizon" — it is "**by when**". So the model produces the time
 * dimension the payload already implies: days of cover, the projected
 * run-out date, and the stock at the end of the horizon. None of it
 * needs an API change: every figure derives from fields the forecast
 * already carries.
 *
 * ### Vocabulary
 *
 * - **cover** — how many days the stock on hand lasts at the observed
 *   daily rate. Not the projection's rate: the observed one, averaged
 *   over the fitting window, so the basis is one sentence ("averaged
 *   over this year to date") rather than a second definition.
 * - **run-out** — the day cover reaches zero, floored onto the day it
 *   actually hits zero.
 * - **end of horizon** — stock minus the projection: the quantity the
 *   item finishes the horizon with, negative exactly where an order is
 *   owed.
 * - **an order is owed** — `recommendedReorder > 0`, the server's own
 *   figure, which restores the reorder level as safety stock on top of
 *   the projected need.
 */

/**
 * How many items the chart draws, and the cap the selector enforces.
 *
 * Five, not ten: the authenticated browser pass (2026-10-19) found ten
 * rows of three bars each cramped in 390px — the bars around 8px and the
 * axis labels wrapping. The Boss's follow-up: fewer rows by default AND
 * a selector, the same shape the Product Trends panel uses, so the
 * reader can chart any five items rather than only the most urgent five.
 */
export const FORECAST_MAX_SERIES = 5;

/**
 * Rows per page in the table, the same page size the Product Trends
 * ranking uses — and the reason the table no longer needs to fit the
 * whole catalogue at once.
 */
export const FORECAST_PAGE_SIZE = 20;

/** Longest chart label before it is shortened; the full name is in the tooltip. */
export const FORECAST_CHART_LABEL_MAX = 28;

export type ForecastStatus = InventoryForecastItem['status'];

export interface ForecastTiles {
  /** Projected units across the horizon, every item. */
  totalDemand: number;
  /** Sum of every recommended order. */
  unitsToReorder: number;
  /** How many items those units cover. */
  itemsToReorder: number;
  /** The item that runs out first; null when no item has a computable cover. */
  soonest: { item: InventoryForecastItem; daysOfCover: number; runOut: Date } | null;
}

/**
 * The status word, derived from the recommendation it sits beside.
 *
 * The old rule compared stock against the reorder level and the forecast
 * *separately*, while the order quantity restored the level on top of
 * the projected need — so a row could read "healthy" next to "order 18"
 * (the audit's T-shirt: stock 21, level 20, forecast 19). One rule now:
 *
 * - **critical** — at or below the reorder level *now*. Act today.
 * - **warning** — an order is owed.
 * - **healthy** — no order needed.
 *
 * The stock and reorder-level columns still show "how low is it" in
 * full, so collapsing that reading into the status word loses nothing
 * and the contradiction is impossible.
 *
 * The payload's own `status` is deliberately ignored: it is computed by
 * the server's old rule, and the table sorts by the status it DISPLAYS.
 */
export function derivedStatus(item: InventoryForecastItem): ForecastStatus {
  if (item.currentStock <= item.reorderLevel) return 'critical';
  if (item.recommendedReorder > 0) return 'warning';
  return 'healthy';
}

/**
 * Days of cover: stock on hand divided by the observed daily rate.
 *
 * `null` when the rate is zero — an item with no sales in the window has
 * no computable cover. It is **never** rendered as 0: a zero would read
 * "runs out today", which is a different (and wrong) statement. The
 * caller shows a dash with the reason.
 */
export function daysOfCover(item: InventoryForecastItem): number | null {
  if (item.avgDailyDemand <= 0) return null;
  return item.currentStock / item.avgDailyDemand;
}

/**
 * The day cover reaches zero, floored onto the day it actually hits
 * zero — not rounded up a day it never reaches.
 *
 * Local calendar arithmetic (no `Date.UTC`): the run-out day is a
 * property of the shop's own clock, the same reason the analytics
 * buckets use local date parts. `null` when cover is not computable.
 */
export function runOutDate(item: InventoryForecastItem, now: Date): Date | null {
  const cover = daysOfCover(item);
  if (cover === null) return null;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + Math.floor(cover));
}

/** Stock minus the projection: the quantity the item finishes the horizon with. */
export function endOfHorizon(item: InventoryForecastItem): number {
  return item.currentStock - item.forecastDemand;
}

/**
 * Whether the window has anything to say about this item. A zero rate
 * with a zero projection is "no sales", not "no need" — the panel marks
 * it rather than letting it pass as a healthy row.
 */
export function hasSalesHistory(item: InventoryForecastItem): boolean {
  return item.avgDailyDemand > 0 || item.forecastDemand > 0;
}

/** `Oct 25` — the run-out date as a reader recognises it. */
export function formatRunOutDate(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * Every row, ordered for the table: derived status (critical, warning,
 * healthy), then the order quantity descending, then name ascending so
 * the order is deterministic. No slicing — the whole catalogue fits,
 * and the tiles read the same universe the table shows.
 *
 * The server sorts by ITS status rule, which is now displayed nowhere;
 * sorting by the rule on screen keeps the order and the labels honest.
 */
export function forecastTableRows(items: readonly InventoryForecastItem[]): InventoryForecastItem[] {
  const statusOrder: Record<ForecastStatus, number> = { critical: 0, warning: 1, healthy: 2 };
  return [...items].sort((a, b) => {
    const byStatus = statusOrder[derivedStatus(a)] - statusOrder[derivedStatus(b)];
    if (byStatus !== 0) return byStatus;
    if (b.recommendedReorder !== a.recommendedReorder) return b.recommendedReorder - a.recommendedReorder;
    return a.name.localeCompare(b.name);
  });
}

export interface ForecastChartRow {
  /** The name as the axis draws it: shortened when long, never two-line. */
  label: string;
  /** The name as the tooltip and the table give it. */
  fullName: string;
  inStock: number;
  reorderLevel: number;
  forecast: number;
  status: ForecastStatus;
  item: InventoryForecastItem;
}

/**
 * The selector's options: every item, in the table's order, addressed by
 * SKU — names are not unique in this catalogue (two rows can share one),
 * and the chart must plot the item the reader ticked, not the first row
 * carrying that name.
 */
export function chartOptions(items: readonly InventoryForecastItem[]): Array<{ value: string; label: string }> {
  return forecastTableRows(items).map((item) => ({ value: item.sku, label: item.name }));
}

/**
 * The chart's rows: the SELECTED items, at most `FORECAST_MAX_SERIES`,
 * in the table's order — the chart shows one list in the same order the
 * table shows, whichever order the reader picked them in.
 *
 * `selection === null` means untouched: the top of the table. A pick
 * naming an item this payload doesn't have is dropped here, so a period
 * or branch switch can never leave the chart holding a stale SKU. An
 * entirely stale selection yields no rows; the section turns that back
 * into the default (see its `selection` memo), because the panel's job
 * is to always have something on screen.
 */
export function chartRows(
  items: readonly InventoryForecastItem[],
  selection: readonly string[] | null,
): ForecastChartRow[] {
  const rows = forecastTableRows(items);
  const picked = selection === null
    ? rows.slice(0, FORECAST_MAX_SERIES)
    : rows.filter((item) => selection.includes(item.sku)).slice(0, FORECAST_MAX_SERIES);
  return picked.map((item) => ({
    label: item.name.length > FORECAST_CHART_LABEL_MAX ? `${item.name.slice(0, FORECAST_CHART_LABEL_MAX - 1)}…` : item.name,
    fullName: item.name,
    inStock: item.currentStock,
    reorderLevel: item.reorderLevel,
    forecast: item.forecastDemand,
    status: derivedStatus(item),
    item,
  }));
}

/**
 * The soonest run-out among items with computable cover — the tile that
 * answers "by when" in one glance. Ties broken by name so the pick is
 * deterministic.
 */
function soonestStockOut(items: readonly InventoryForecastItem[], now: Date): ForecastTiles['soonest'] {
  let best: ForecastTiles['soonest'] = null;
  for (const item of items) {
    const cover = daysOfCover(item);
    if (cover === null) continue;
    const runOut = runOutDate(item, now);
    if (!runOut) continue;
    if (!best || cover < best.daysOfCover || (cover === best.daysOfCover && item.name.localeCompare(best.item.name) < 0)) {
      best = { item, daysOfCover: cover, runOut };
    }
  }
  return best;
}

/**
 * The four tiles, computed over EVERY item — the same universe the
 * table now shows, so the tiles and the rows can never disagree about
 * how many items they counted (audit A3).
 */
export function forecastTiles(items: readonly InventoryForecastItem[], now: Date): ForecastTiles {
  const demanded = items.filter((item) => item.recommendedReorder > 0);
  return {
    totalDemand: items.reduce((sum, item) => sum + item.forecastDemand, 0),
    unitsToReorder: items.reduce((sum, item) => sum + item.recommendedReorder, 0),
    itemsToReorder: demanded.length,
    soonest: soonestStockOut(items, now),
  };
}

/**
 * The observed rate as the table shows it.
 *
 * A slow mover really sells 0.004 units a day; rounded to one decimal that is
 * 0.0, and beside a forecast of 2 it reads like a broken calculation. A rate
 * that is above zero but below what the column can show prints as "<0.1" —
 * true, and no longer indistinguishable from zero.
 */
export function formatDailyRate(rate: number): string {
  if (rate <= 0) return '0.0';
  if (rate < 0.1) return '<0.1';
  return rate.toFixed(1);
}

/** Days of cover past this are capped in the table; the tooltip keeps the figure. */
export const COVER_CAP_DAYS = 999;

/**
 * The cover figure as the table shows it.
 *
 * 500 units of a slow mover at 0.004 a day is 125,000 days — correct, and
 * useless beside the 7s and 12s that need attention. Past `COVER_CAP_DAYS`
 * the cell reads "999+"; the exact number stays in the row's tooltip, so the
 * cap costs nothing but noise.
 */
export function formatCover(days: number | null): string {
  if (days === null) return '—';
  if (days > COVER_CAP_DAYS) return `${COVER_CAP_DAYS}+`;
  return days.toFixed(1);
}

/** How many items the AI report names, so a five-item catalogue is a full list. */
export const TOP_REORDER_ITEMS = 5;

/**
 * The label for what the trend line was fitted over — the period the AI
 * report is told its window is.
 *
 * It matches `useAnalyticsDateRange` (year-to-date, fixed) and the panel's
 * own disclosure copy. It lives here rather than at the call site because
 * the sentence appears in three places (description, table header, report)
 * and one constant keeps them the same words.
 */
export const FORECAST_WINDOW_LABEL = 'year to date';

/**
 * The most urgent owed orders, for the AI report: the table's order,
 * filtered to items that actually owe something, capped at five.
 *
 * Filtered first and then capped — a cap taken from the raw order would
 * spend its slots on healthy rows when the urgent list is short, which is
 * exactly the wrong five items for a report about what to buy first.
 */
export function topReorderItems(items: readonly InventoryForecastItem[]): Array<{
  name: string;
  status: ForecastStatus;
  qty: number;
}> {
  return forecastTableRows(items)
    .filter((item) => item.recommendedReorder > 0)
    .slice(0, TOP_REORDER_ITEMS)
    .map((item) => ({ name: item.name, status: derivedStatus(item), qty: item.recommendedReorder }));
}
