import { describe, it, expect } from 'vitest';
import type { ProductTrendBucket } from '../api/analyticsApi';
import {
  TREND_DEFAULT_SERIES,
  TREND_MAX_SERIES,
  TREND_PAGE_SIZE,
  buildTrendMatrix,
  chartData,
  defaultSelection,
  productOptions,
  trendSummary,
  unitsAt,
  windowRanking,
} from './trendModel';

/*
 * The trend panel's arithmetic, with no jsdom and no Recharts in the room.
 *
 * The cases that earn their keep are the ones the old panel got wrong or
 * never had: a product absent from a segment (zero, never a hole), the
 * running segment excluded from the fair pair but kept in the now pair, a
 * baseline of zero (null growth, never Infinity), and the sign direction of
 * the change figures (B − A — the bug that was live on the sales comparison).
 */

const AUGUST: ProductTrendBucket = {
  label: 'August 2026',
  items: [
    { name: 'Tarpaulin 3x4', quantity: 30 },
    { name: 'Mug Print', quantity: 10 },
  ],
};

const SEPTEMBER: ProductTrendBucket = {
  label: 'September 2026',
  items: [
    { name: 'Mug Print', quantity: 22 },
    { name: 'Tarpaulin 3x4', quantity: 18 },
  ],
};

/** The running month in every fixture below: Monday 12 October 2026. */
const OCTOBER: ProductTrendBucket = {
  label: 'October 2026',
  items: [
    { name: 'Sublimation Shirt', quantity: 44 },
    { name: 'Mug Print', quantity: 12 },
  ],
};

const THREE_MONTHS = [AUGUST, SEPTEMBER, OCTOBER];
const NOW_IN_OCTOBER = new Date(2026, 9, 12, 10, 0, 0);

describe('buildTrendMatrix zero-fills, and unitsAt reads zero for a gap', () => {
  it('counts a product absent from a segment as zero units, not a hole', () => {
    const matrix = buildTrendMatrix(THREE_MONTHS);

    expect(unitsAt(matrix, 'August 2026', 'Sublimation Shirt')).toBe(0);
    expect(unitsAt(matrix, 'September 2026', 'Mug Print')).toBe(22);
    // A segment that never existed reads zero too — a deleted bucket is a gap
    // in time, not a crash.
    expect(unitsAt(matrix, 'July 2026', 'Mug Print')).toBe(0);
  });
});

describe('chartData draws time on the x-axis and zero-fills the lines', () => {
  it('emits one row per segment with a key per selected product', () => {
    const rows = chartData(THREE_MONTHS, ['Sublimation Shirt', 'Mug Print']);

    expect(rows.map((row) => row.label)).toEqual(['August 2026', 'September 2026', 'October 2026']);
    expect(rows[0]).toEqual({ label: 'August 2026', 'Sublimation Shirt': 0, 'Mug Print': 10 });
    expect(rows[1]).toEqual({ label: 'September 2026', 'Sublimation Shirt': 0, 'Mug Print': 22 });
    expect(rows[2]).toEqual({ label: 'October 2026', 'Sublimation Shirt': 44, 'Mug Print': 12 });
  });
});

describe('productOptions lists what sold, biggest first', () => {
  it('sorts by window total with a deterministic tie-break', () => {
    // Tarpaulin 48, Mug 44, Sublimation 44 — the tie is Mug before
    // Sublimation, alphabetically, so the order never depends on insertion.
    expect(productOptions(THREE_MONTHS).map((option) => option.label)).toEqual([
      'Tarpaulin 3x4',
      'Mug Print',
      'Sublimation Shirt',
    ]);
  });

  it('offers nothing when nothing sold', () => {
    expect(productOptions([])).toEqual([]);
  });
});

describe('defaultSelection opens on the window leaders', () => {
  it('takes at most five, in order', () => {
    const buckets: ProductTrendBucket[] = [
      {
        label: 'October 2026',
        items: [
          { name: 'A', quantity: 60 },
          { name: 'B', quantity: 50 },
          { name: 'C', quantity: 40 },
          { name: 'D', quantity: 30 },
          { name: 'E', quantity: 20 },
          { name: 'F', quantity: 10 },
        ],
      },
    ];

    expect(defaultSelection(buckets)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(TREND_DEFAULT_SERIES).toBeLessThanOrEqual(TREND_MAX_SERIES);
  });

  it('takes all of them when the window sold fewer than five', () => {
    expect(defaultSelection(THREE_MONTHS)).toEqual(['Tarpaulin 3x4', 'Mug Print', 'Sublimation Shirt']);
  });
});

describe('trendSummary reads the now pair and the fair pair', () => {
  it('measures the newest segment against the previous one, even while it runs', () => {
    const summary = trendSummary(THREE_MONTHS, 'monthly', NOW_IN_OCTOBER);

    expect(summary.baseLabel).toBe('October 2026');
    expect(summary.previousLabel).toBe('September 2026');
    expect(summary.baseUnits).toBe(56);
    // B − A, the pinned direction: September's 40 against October's 56.
    expect(summary.change).toEqual({ difference: 16, growth: 40 });
  });

  it('excludes the running segment from the riser/faller pair', () => {
    const summary = trendSummary(THREE_MONTHS, 'monthly', NOW_IN_OCTOBER);

    expect(summary.fairBaseLabel).toBe('September 2026');
    expect(summary.fairPreviousLabel).toBe('August 2026');
    // Mug 10 → 22 is +120%; Tarpaulin 30 → 18 is −40%. Sublimation sold
    // nothing in August, so it has no percentage and cannot compete.
    expect(summary.riser).toEqual({ name: 'Mug Print', growth: 120 });
    expect(summary.faller).toEqual({ name: 'Tarpaulin 3x4', growth: -40 });
  });

  it('uses the same pair for both readings when the newest segment is complete', () => {
    // A month later the newest segment is October, no longer running: the
    // asymmetry has nothing to be asymmetric about.
    const summary = trendSummary(THREE_MONTHS, 'monthly', new Date(2026, 10, 3, 9, 0, 0));

    expect(summary.baseLabel).toBe('October 2026');
    expect(summary.fairBaseLabel).toBe('October 2026');
    expect(summary.change).toEqual({ difference: 16, growth: 40 });
    // Mug 22 → 12 is a fall of ~45.45%; Tarpaulin 18 → 0 is −100%.
    expect(summary.faller).toEqual({ name: 'Tarpaulin 3x4', growth: -100 });
  });

  it('has no change and no movers with a single complete segment', () => {
    const summary = trendSummary([AUGUST], 'monthly', NOW_IN_OCTOBER);

    expect(summary.baseLabel).toBe('August 2026');
    expect(summary.previousLabel).toBeNull();
    expect(summary.change).toBeNull();
    expect(summary.riser).toBeNull();
    expect(summary.faller).toBeNull();
  });

  it('survives an empty window', () => {
    const summary = trendSummary([], 'monthly', NOW_IN_OCTOBER);

    expect(summary).toEqual({
      baseLabel: null,
      previousLabel: null,
      baseUnits: 0,
      change: null,
      fairBaseLabel: null,
      fairPreviousLabel: null,
      riser: null,
      faller: null,
      productsTracked: 0,
    });
  });

  it('counts the products in the window, not in one segment', () => {
    expect(trendSummary(THREE_MONTHS, 'monthly', NOW_IN_OCTOBER).productsTracked).toBe(3);
  });
});

describe('windowRanking ranks the window and carries each change', () => {
  it('ranks by window total, with the B − A change per product', () => {
    const rows = windowRanking(THREE_MONTHS);

    expect(rows.map((row) => row.name)).toEqual(['Tarpaulin 3x4', 'Mug Print', 'Sublimation Shirt']);
    expect(rows.map((row) => row.total)).toEqual([48, 44, 44]);
    // October (12) against September (22) for the Mug; Tarpaulin 0 vs 18.
    expect(rows[1].change).toEqual({ difference: -10, growth: -1000 / 22 });
    // Sublimation is NEW in October: 0 in September, 44 now — a positive
    // difference with a null growth, because "from nothing" is not a percent.
    expect(rows[2].change).toEqual({ difference: 44, growth: null });
  });

  it('reports a null growth for a zero baseline rather than Infinity', () => {
    const buckets: ProductTrendBucket[] = [
      { label: 'September 2026', items: [{ name: 'Banner', quantity: 0 }] },
      { label: 'October 2026', items: [{ name: 'Banner', quantity: 6 }] },
    ];

    const [row] = windowRanking(buckets);
    expect(row.change).toEqual({ difference: 6, growth: null });
  });

  it('has no change column without a previous segment', () => {
    expect(windowRanking([OCTOBER])[0].change).toBeNull();
  });

  it('is deterministic on a total tie', () => {
    const buckets: ProductTrendBucket[] = [
      {
        label: 'October 2026',
        items: [
          { name: 'Zeta', quantity: 5 },
          { name: 'Alpha', quantity: 5 },
        ],
      },
    ];

    expect(windowRanking(buckets).map((row) => row.name)).toEqual(['Alpha', 'Zeta']);
  });
});

describe('the table pages at a fixed size with global ranks', () => {
  it('keeps the page size large enough for a year of products and small enough to read', () => {
    // 55 products in the yearly view: three pages, not one endless scroll.
    expect(TREND_PAGE_SIZE).toBe(20);
  });
});
