import type { ProductTrendBucket } from '../api/analyticsApi';
import { comparisonFigures, currentPeriodLabel, type Period } from './analytics-types';

/**
 * Every calculation the product-trend panel draws, as pure functions.
 *
 * The section component keeps the rendering and nothing else. Two reasons:
 * the arithmetic here has real edge cases (a segment that is still running,
 * a product absent from a segment, a baseline of zero) and those are easiest
 * to reason about as pure arithmetic with no rendering in the room; and the
 * panel was rebuilt because its old arithmetic hid behind its rendering.
 *
 * ### Vocabulary
 *
 * - a **segment** is one bucket — a week, a month or a year, already labelled
 *   whole by the server ("2026 W42", "October 2026", "2025").
 * - the **running segment** is the one containing today: it is still
 *   accumulating sales, so comparing against it measures a partial period.
 * - the **base / previous** pair is newest vs the one before it — the
 *   "what is happening right now" reading. It may involve the running segment.
 * - the **fair pair** is the two most recent COMPLETE segments — the "what
 *   actually changed" reading, apples to apples.
 *
 * The two pairs are deliberately different, and the difference is the point:
 * the tiles and the table's Change column answer "now", the riser/faller
 * answer "fairly". When the newest segment is not running, the pairs coincide.
 */

/** How many product lines the chart draws at once. */
export const TREND_MAX_SERIES = 6;

/** How many leaders the panel opens on. */
export const TREND_DEFAULT_SERIES = 5;

/** Rows per page in the ranking table. */
export const TREND_PAGE_SIZE = 20;

export interface ChangeFigures {
  difference: number;
  growth: number | null;
}

export interface TrendRankRow {
  name: string;
  /** Units across the whole window — the ranking basis. */
  total: number;
  /** Base vs previous — null when there is no previous segment. */
  change: ChangeFigures | null;
}

export interface TrendMover {
  name: string;
  growth: number | null;
}

export interface TrendSummary {
  /** The newest segment — may be the RUNNING one. */
  baseLabel: string | null;
  previousLabel: string | null;
  baseUnits: number;
  /** Base vs previous — null when there is no previous segment. */
  change: ChangeFigures | null;
  /** The newest COMPLETE segment — the fair comparison's newer side. */
  fairBaseLabel: string | null;
  fairPreviousLabel: string | null;
  /** The fastest riser across the fair pair; null when there is no pair. */
  riser: TrendMover | null;
  /** The fastest faller across the fair pair; null when there is no pair. */
  faller: TrendMover | null;
  /** Distinct product names in the window. */
  productsTracked: number;
}

function unitsOf(items: ProductTrendBucket['items'], name: string): number {
  return items.find((item) => item.name === name)?.quantity ?? 0;
}

function segmentTotal(bucket: ProductTrendBucket): number {
  return bucket.items.reduce((sum, item) => sum + item.quantity, 0);
}

/**
 * The segment × product matrix, zero-filled.
 *
 * A product absent from a segment is **0 units**, not a hole: the chart draws
 * a line through zero, which is what "sold nothing that week" means. Reading
 * `matrix[label][name] ?? 0` is the only sanctioned access — a missing key is
 * data, and a `NaN` in a Recharts series would silently drop the point.
 */
export function buildTrendMatrix(buckets: ProductTrendBucket[]): Record<string, Record<string, number>> {
  const matrix: Record<string, Record<string, number>> = {};
  for (const bucket of buckets) {
    const row: Record<string, number> = {};
    for (const item of bucket.items) row[item.name] = item.quantity;
    matrix[bucket.label] = row;
  }
  return matrix;
}

/** Units for one product in one segment, zero when it did not sell there. */
export function unitsAt(matrix: Record<string, Record<string, number>>, segment: string, name: string): number {
  return matrix[segment]?.[name] ?? 0;
}

/** Every product in the window with its window total, biggest first. */
export function productTotals(buckets: ProductTrendBucket[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const bucket of buckets) {
    for (const item of bucket.items) {
      totals.set(item.name, (totals.get(item.name) ?? 0) + item.quantity);
    }
  }
  return totals;
}

/**
 * The picker's options: every product that SOLD in the window, window total
 * descending, name ascending on a tie so the order is deterministic.
 *
 * The universe is deliberately "what sold", not the catalogue: a product with
 * no sales in the window has no trend to show, and fetching the catalogue to
 * pad the list with zero-lines would answer a question nobody asked.
 */
export function productOptions(buckets: ProductTrendBucket[]): Array<{ value: string; label: string }> {
  return [...productTotals(buckets).entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name]) => ({ value: name, label: name }));
}

/** The opening selection: the window's leaders, at most `TREND_DEFAULT_SERIES`. */
export function defaultSelection(buckets: ProductTrendBucket[]): string[] {
  return [...productTotals(buckets).entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, TREND_DEFAULT_SERIES)
    .map(([name]) => name);
}

/**
 * One row per segment, one key per selected product, zero-filled.
 *
 * The row's `label` is the x-axis key, so the axis is TIME — which is what
 * makes the crowding of the old chart (products as categories) structurally
 * impossible: the category count is the window's segment count (≤ 12), not
 * the number of products sold.
 */
export function chartData(
  buckets: ProductTrendBucket[],
  selected: readonly string[],
): Array<Record<string, number | string>> {
  const matrix = buildTrendMatrix(buckets);
  return buckets.map((bucket) => {
    const row: Record<string, number | string> = { label: bucket.label };
    for (const name of selected) row[name] = unitsAt(matrix, bucket.label, name);
    return row;
  });
}

/**
 * The figures the tiles and the table's Change column are built from.
 *
 * ### Why the two pairs (base/previous and fairBase/fairPrevious)
 *
 * Comparing the newest segment against the previous one is the reading a
 * manager wants ("is this month up?"), but when the newest segment is the one
 * still running, that comparison measures a partial month against a full one
 * and every product reads as a faller. The fair pair skips the running
 * segment entirely. The tiles and the Change column keep the NOW pair (with
 * the panel's "in progress" note carrying the caveat); the riser/faller use
 * the fair pair. That asymmetry is deliberate — see the module header.
 */
export function trendSummary(buckets: ProductTrendBucket[], period: Period, now: Date): TrendSummary {
  const runningLabel = currentPeriodLabel(period, now);
  const complete = buckets.filter((bucket) => bucket.label !== runningLabel);

  const base = buckets.length > 0 ? buckets[buckets.length - 1] : null;
  const previous = buckets.length >= 2 ? buckets[buckets.length - 2] : null;
  const fairBase = complete.length > 0 ? complete[complete.length - 1] : null;
  const fairPrevious = complete.length >= 2 ? complete[complete.length - 2] : null;

  const tracked = productTotals(buckets);

  const change =
    base && previous ? comparisonFigures(segmentTotal(previous), segmentTotal(base)) : null;

  let riser: TrendMover | null = null;
  let faller: TrendMover | null = null;
  if (fairBase && fairPrevious) {
    /*
     * Only products with a measurable percentage compete. A product whose
     * previous fair segment was zero has a null growth ("from nothing" is not
     * a percentage), and inventing one for it would rank a 0-to-3 seller
     * above a 100-to-180 one. Nulls are excluded from BOTH directions.
     */
    const candidates: TrendMover[] = [...tracked.keys()]
      .map((name) => ({
        name,
        growth: comparisonFigures(unitsOf(fairPrevious.items, name), unitsOf(fairBase.items, name)).growth,
      }))
      .filter((mover): mover is TrendMover => mover.growth !== null)
      // Name ascending on a tie, so the pick is deterministic.
      .sort((a, b) => a.name.localeCompare(b.name));

    if (candidates.length > 0) {
      riser = candidates.reduce((best, mover) => (mover.growth! > best.growth! ? mover : best));
      faller = candidates.reduce((best, mover) => (mover.growth! < best.growth! ? mover : best));
    }
  }

  return {
    baseLabel: base?.label ?? null,
    previousLabel: previous?.label ?? null,
    baseUnits: base ? segmentTotal(base) : 0,
    change,
    fairBaseLabel: fairBase?.label ?? null,
    fairPreviousLabel: fairPrevious?.label ?? null,
    riser,
    faller,
    productsTracked: tracked.size,
  };
}

/**
 * The ranking table's rows: every product in the window, window total
 * descending (name ascending on a tie), carrying its base-vs-previous
 * change. `change` is null when there is no previous segment to measure
 * against — the table shows a dash, never a fabricated zero.
 */
export function windowRanking(buckets: ProductTrendBucket[]): TrendRankRow[] {
  const base = buckets.length > 0 ? buckets[buckets.length - 1] : null;
  const previous = buckets.length >= 2 ? buckets[buckets.length - 2] : null;

  return [...productTotals(buckets).entries()]
    .map(([name, total]) => ({
      name,
      total,
      change: base && previous ? comparisonFigures(unitsOf(previous.items, name), unitsOf(base.items, name)) : null,
    }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}
