import { cloneElement, type ReactElement } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ProductTrendSection } from './ProductTrendSection';
import type { ProductTrends } from '../api/analyticsApi';

/*
 * jsdom has no layout, so `ResponsiveContainer` measures 0×0 and recharts prints
 * a "width(-1) and height(-1) of chart should be greater than 0" warning on every
 * render. Handing the chart a fixed size keeps the assertions below about the
 * panel's *content*, and keeps the suite's output clean enough to read. Same
 * pattern as ForecastSection.test.tsx and SalesComparisonSection.test.tsx.
 */
vi.mock('recharts', async (importOriginal) => {
  const original = await importOriginal<typeof import('recharts')>();
  return {
    ...original,
    ResponsiveContainer: ({ children }: { children: ReactElement<{ width?: number; height?: number }> }) => (
      <div style={{ width: 800, height: 400 }}>{cloneElement(children, { width: 800, height: 400 })}</div>
    ),
  };
});

/*
 * The insight panel reads its history on mount and generates through the api
 * module, so the api is the seam — same choice as analytics-types.test.ts.
 * The mount read resolves an EMPTY page; the generate call is asserted per
 * test. The figures the section sends are still the four-field contract
 * until phase 4 re-scopes them to trend figures.
 */
vi.mock('../api/analyticsApi', () => ({
  analyticsApi: {
    insight: vi.fn(),
    insightHistory: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 50 }),
  },
}));

import { analyticsApi } from '../api/analyticsApi';
// ⚠ Type-only. The report shape is the published contract — the server stores
// it and both screens render it. `keyFindings` is a THREE-tuple in that
// contract, which is why the fixture below is annotated rather than inferred.
import type { InsightReport } from '@printsync/shared-types';

const insightCall = vi.mocked(analyticsApi.insight);

const SAVED_REPORT: InsightReport = {
  overview: 'Mug Print is climbing.',
  keyFindings: ['Mug doubled.', 'Tarpaulin halved.', 'October is still running.'],
  riskWatchout: 'October is partial.',
  recommendedAction: 'Restock mugs.',
  confidence: 80,
};

const SAVED_RECORD = {
  id: 'insight-1',
  feature: 'trend' as const,
  report: SAVED_REPORT,
  branchId: null,
  createdBy: 'profile-1',
  createdByName: 'Owner',
  createdAt: '2026-10-12T01:00:00.000Z',
};

/**
 * What this section protects, after the rebuild.
 *
 * The panel is now a TREND panel: the x-axis is the window's whole-period
 * segments, the series are the selected products, and the table ranks the
 * whole window with a per-product change. The fixtures are month-labelled on
 * purpose — the old suite pinned the segment dropdown, and the guarantee it
 * carried (whole periods, newest default) now lives in the axis labels and
 * the model tests.
 */
function trends(buckets: ProductTrends['buckets']): ProductTrends {
  return { range: { from: '2026-08-01', to: '2026-10-12' }, bucket: 'month', buckets };
}

/** Chronological, as the server returns them — the newest is the running month. */
const THREE_MONTHS = trends([
  {
    label: 'August 2026',
    items: [
      { name: 'Tarpaulin 3x4', quantity: 30 },
      { name: 'Mug Print', quantity: 10 },
    ],
  },
  {
    label: 'September 2026',
    items: [
      { name: 'Mug Print', quantity: 22 },
      { name: 'Tarpaulin 3x4', quantity: 18 },
    ],
  },
  {
    label: 'October 2026',
    items: [
      { name: 'Sublimation Shirt', quantity: 44 },
      { name: 'Mug Print', quantity: 12 },
    ],
  },
]);

/** One segment, twenty-five products — the unpaged-table case. */
const MANY_PRODUCTS = trends([
  {
    label: 'October 2026',
    items: Array.from({ length: 25 }, (_, index) => ({
      name: `Product ${String(index + 1).padStart(2, '0')}`,
      quantity: 100 - index,
    })),
  },
]);

function renderSection(productTrends: ProductTrends | null, trendPeriod: 'weekly' | 'monthly' | 'yearly' = 'monthly') {
  return render(
    <MemoryRouter>
      <ProductTrendSection
        productTrends={productTrends}
        error={null}
        isLoading={false}
        trendPeriod={trendPeriod}
        onTrendPeriodChange={vi.fn()}
      />
    </MemoryRouter>,
  );
}

/**
 * The axis tick texts. Recharts renders the tick LABELS in a layer of their
 * own, outside the `.recharts-xAxis` group — so the selector is the tick
 * value class itself, and the x/y axes' ticks share it. A month label among
 * the ticks is the property being pinned: the axis is time.
 */
const axisTickTexts = (container: HTMLElement) =>
  [...container.querySelectorAll('.recharts-cartesian-axis-tick-value')].map((node) => node.textContent);

/** The legend item texts — one per drawn series. */
const legendLabels = (container: HTMLElement) =>
  [...container.querySelectorAll('.recharts-legend-item-text')].map((node) => node.textContent);

beforeEach(() => {
  insightCall.mockReset();
  insightCall.mockResolvedValue(SAVED_RECORD);
  /*
   * A fixed clock for the whole file. The running-segment note, the tiles'
   * pair and the insight payload all key on "today", and a suite that passes
   * only while the real calendar sits in October 2026 is a suite that rots
   * on 1 November. Date only — timers and rAF stay real so recharts renders.
   */
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 12, 10, 0, 0)); // Monday 12 October 2026
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ProductTrendSection — the axis is time, not products', () => {
  it('draws the window segments on the x-axis, oldest first', () => {
    const { container } = renderSection(THREE_MONTHS);

    // The tick labels carry the three whole-period segments — the axis is
    // time, so the old crowding (products as categories) cannot come back.
    const ticks = axisTickTexts(container);
    expect(ticks).toEqual(expect.arrayContaining(['August 2026', 'September 2026', 'October 2026']));
    expect(ticks.indexOf('August 2026')).toBeLessThan(ticks.indexOf('October 2026'));
  });

  it('opens on the window leaders, one line each', () => {
    // Fewer than five products sold, so all three are the default selection.
    const { container } = renderSection(THREE_MONTHS);

    // The legend's ORDER is recharts' own (alphabetical); the SET is the
    // selection, and one line is drawn per product.
    expect([...legendLabels(container)].sort()).toEqual(['Mug Print', 'Sublimation Shirt', 'Tarpaulin 3x4']);
    expect(container.querySelectorAll('.recharts-line')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Products to chart' })).toHaveTextContent('3 products');
  });

  it('names the question it answers', () => {
    renderSection(THREE_MONTHS);
    expect(screen.getByText("How each product's demand moves across months.")).toBeInTheDocument();
  });
});

describe('ProductTrendSection — the tiles read the window', () => {
  it('reports the newest segment with its direction against the previous', () => {
    renderSection(THREE_MONTHS);

    // October is the running month under the file's fixed clock, so the
    // tile is 56 units against September's 40: +16, +40.0%.
    expect(screen.getByText('Units — October 2026 vs September 2026')).toBeInTheDocument();
    expect(screen.getByText('56 (+40.0%)')).toBeInTheDocument();
  });

  it('reports the fair movers: complete August against complete September', () => {
    renderSection(THREE_MONTHS);

    // Mug 10 → 22 is +120.0%; Tarpaulin 30 → 18 is −40.0%. Sublimation has no
    // August baseline, so it has no percentage and cannot win either tile.
    expect(screen.getByText('Biggest Riser')).toBeInTheDocument();
    expect(screen.getByText('Mug Print (+120.0%)')).toBeInTheDocument();
    expect(screen.getByText('Biggest Faller')).toBeInTheDocument();
    expect(screen.getByText('Tarpaulin 3x4 (-40.0%)')).toBeInTheDocument();
  });

  it('counts the products in the window', () => {
    renderSection(THREE_MONTHS);
    // Scoped to the tile: "3" also appears in the table's rank column.
    const tile = screen.getByText('Products Tracked').closest('div');
    expect(tile).toHaveTextContent('3');
  });
});

describe('ProductTrendSection — the running segment is marked partial', () => {
  it('notes the running segment, and stays quiet on a complete one', () => {
    const { unmount } = renderSection(THREE_MONTHS);
    expect(screen.getByText('In progress — sales so far, not the full period.')).toBeInTheDocument();
    unmount();

    // In November, October is complete — the note goes, the tiles keep the
    // same pair (October vs September).
    vi.setSystemTime(new Date(2026, 10, 3, 9, 0, 0));
    renderSection(THREE_MONTHS);
    expect(screen.queryByText('In progress — sales so far, not the full period.')).not.toBeInTheDocument();
    expect(screen.getByText('Units — October 2026 vs September 2026')).toBeInTheDocument();
  });
});

describe('ProductTrendSection — the table ranks the window', () => {
  it('shows each product’s window units and its change against the previous segment', () => {
    renderSection(THREE_MONTHS);
    const table = screen.getByRole('table');

    // Tarpaulin: window 48; October 0 vs September 18 → −18 (−100.0%).
    const tarpaulin = [...table.querySelectorAll('tr')].find((row) => row.textContent?.includes('Tarpaulin 3x4'));
    expect(tarpaulin?.textContent).toContain('48');
    expect(tarpaulin?.textContent).toContain('-18 (-100.0%)');

    // Sublimation is new in October: +44 with no percentage.
    const sublimation = [...table.querySelectorAll('tr')].find((row) => row.textContent?.includes('Sublimation Shirt'));
    expect(sublimation?.textContent).toContain('+44');
    expect(sublimation?.textContent).not.toContain('%');
  });

  it('keeps the ranks global across pages', () => {
    // Twenty-five products, twenty per page: page two starts at 21.
    renderSection(MANY_PRODUCTS);

    expect(screen.getAllByTitle('Rank: 1')).toHaveLength(1);
    expect(screen.queryByTitle('Rank: 21')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '2' }));

    expect(screen.getByTitle('Rank: 21')).toBeInTheDocument();
    expect(screen.getByTitle('Rank: 25')).toBeInTheDocument();
    expect(screen.queryByTitle('Rank: 1')).toBeNull();
  });
});

describe('ProductTrendSection — the insight', () => {
  it('sends the panel’s own trend figures', async () => {
    renderSection(THREE_MONTHS);

    fireEvent.click(screen.getByRole('button', { name: 'Generate Insights' }));

    await waitFor(() => expect(insightCall).toHaveBeenCalledTimes(1));
    // The same numbers the tiles and the ranking show: the running October
    // segment (56, +40.0% against September's 40), the fair movers (Mug
    // 10 → 22 is +120%; Tarpaulin 30 → 18 is −40%), and the window leader.
    expect(insightCall).toHaveBeenCalledWith({
      feature: 'trend',
      period: 'monthly',
      latestSegment: 'October 2026',
      latestUnits: 56,
      changeVsPrevious: 40,
      productsTracked: 3,
      leadingProduct: 'Tarpaulin 3x4',
      leadingUnits: 48,
      biggestRiser: 'Mug Print',
      biggestRiserPercent: 120,
      biggestFaller: 'Tarpaulin 3x4',
      biggestFallerPercent: -40,
    });
  });
});

describe('ProductTrendSection — nothing to show', () => {
  it('says so when the range has no sales', () => {
    renderSection(trends([]));
    expect(screen.getByText('No product sales data available for this range.')).toBeInTheDocument();
  });
});
