import { cloneElement, type ReactElement } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SalesComparisonSection } from './SalesComparisonSection';
import type { SalesTimeline } from '../api/analyticsApi';

/*
 * jsdom has no layout, so `ResponsiveContainer` measures 0×0 and recharts prints
 * a "width(-1) and height(-1) of chart should be greater than 0" warning on every
 * render. Handing the chart a fixed size keeps the assertions below about the
 * panel's *content*, and keeps the suite's output clean enough to read. Same
 * pattern as ForecastSection.test.tsx.
 */
/*
 * Hover behaviour cannot be observed in jsdom — there is no layout, so
 * recharts never computes an active index and neither the cursor nor the
 * tooltip content ever renders. The guard is therefore the tooltip's prop
 * contract: recharts paints a grey cursor rectangle over the whole plot on
 * hover and hard-codes the item text to #000 unless both are overridden, so
 * `cursor: false` and the themed `itemStyle` are the fix and the assertion
 * at once. Removing either makes the contract test below fail.
 */
const tooltipProps = vi.hoisted(() => vi.fn());
vi.mock('recharts', async (importOriginal) => {
  const original = await importOriginal<typeof import('recharts')>();
  return {
    ...original,
    ResponsiveContainer: ({ children }: { children: ReactElement<{ width?: number; height?: number }> }) => (
      <div style={{ width: 800, height: 400 }}>{cloneElement(children, { width: 800, height: 400 })}</div>
    ),
    Tooltip: (props: { cursor?: unknown; itemStyle?: { color?: string } }) => {
      tooltipProps(props);
      return null;
    },
  };
});

/**
 * What this section protects, after the period-switcher repair:
 *
 *   - the Timeline dropdowns offer whole periods of the switcher's size
 *     (weeks in "Weekly") and default to the two most recent, B the newer —
 *     the comparison anyone opens the page to make;
 *   - the tiles measure B against A: the figures the page used to show
 *     backwards (A − B over B, so an improvement read as −11.0%);
 *   - the chart draws one bar per timeline. It used to be a line chart fed a
 *     single row per series, which rendered as two dots.
 *
 * The buckets in the fixtures are week labels on purpose: "weekly" is the
 * switcher position the owner tested, and whole-week labels are what it must
 * now offer.
 */

function timeline(buckets: SalesTimeline['buckets']): SalesTimeline {
  return { range: { from: '2026-09-01', to: '2026-10-12' }, bucket: 'week', buckets };
}

/** Three weeks — the third is the newest, so it is what Timeline B defaults to. */
const THREE_WEEKS = timeline([
  { label: '2026 W36', revenue: 5818, transactionCount: 12 },
  { label: '2026 W37', revenue: 6535, transactionCount: 14 },
  { label: '2026 W38', revenue: 4200, transactionCount: 9 },
]);

function renderSection(salesTimeline: SalesTimeline | null, salesPeriod: 'weekly' | 'monthly' | 'yearly' = 'weekly') {
  return render(
    <MemoryRouter>
      <SalesComparisonSection
        salesTimeline={salesTimeline}
        error={null}
        isLoading={false}
        salesPeriod={salesPeriod}
        onSalesPeriodChange={vi.fn()}
      />
    </MemoryRouter>,
  );
}

describe('SalesComparisonSection — two whole periods, measured the right way round', () => {
  it('defaults to the two most recent periods, B the newer one', () => {
    renderSection(THREE_WEEKS);

    expect(screen.getByLabelText('Timeline A')).toHaveValue('2026 W37');
    expect(screen.getByLabelText('Timeline B')).toHaveValue('2026 W38');
  });

  it('offers whole periods in the dropdowns, not the days inside one', () => {
    renderSection(THREE_WEEKS);

    const options = screen.getByLabelText('Timeline A').querySelectorAll('option');
    expect([...options].map((option) => option.value)).toEqual(['2026 W36', '2026 W37', '2026 W38']);
  });

  it('measures B against A in the tiles', () => {
    renderSection(THREE_WEEKS);

    expect(screen.getByText('₱6,535')).toBeInTheDocument(); // Total A
    expect(screen.getByText('₱4,200')).toBeInTheDocument(); // Total B
    expect(screen.getByText('-₱2,335')).toBeInTheDocument(); // Difference (B − A)
    expect(screen.getByText('-35.7%')).toBeInTheDocument(); // Growth
  });

  it('reports the reported-bug figures as the improvement they were', () => {
    // Timeline A ₱5,818 against timeline B ₱6,535 — the pair whose old
    // rendering said "−₱717" and "−11.0%".
    renderSection(
      timeline([
        { label: '2026 W36', revenue: 5818, transactionCount: 12 },
        { label: '2026 W37', revenue: 6535, transactionCount: 14 },
      ]),
    );

    expect(screen.getByText('+₱717')).toBeInTheDocument();
    expect(screen.getByText('+12.3%')).toBeInTheDocument();
  });

  it('recomputes the tiles when a timeline is changed', () => {
    renderSection(THREE_WEEKS);

    fireEvent.change(screen.getByLabelText('Timeline A'), { target: { value: '2026 W36' } });

    expect(screen.getByText('₱5,818')).toBeInTheDocument(); // new Total A
    expect(screen.getByText('-₱1,618')).toBeInTheDocument(); // B − A: 4,200 − 5,818
  });

  it('draws one bar per timeline, not a dot per series', () => {
    const { container } = renderSection(THREE_WEEKS);

    // A line chart fed one row per series rendered exactly two dots; the
    // repair is two bars of height, one per selected period.
    const bars = container.querySelectorAll('.recharts-bar-rectangle');
    expect(bars).toHaveLength(2);
  });

  it('says so when only one period has sales, instead of comparing it with itself', () => {
    renderSection(timeline([{ label: '2026 W38', revenue: 4200, transactionCount: 9 }]));

    expect(
      screen.getByText('Only one week has sales so far — there is nothing to compare it against yet.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Sales Comparison Chart')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Timeline A')).not.toBeInTheDocument();
  });

  it('names the period it is comparing in its own wording', () => {
    renderSection(THREE_WEEKS, 'monthly');

    expect(screen.getByText('Compare two months by revenue using real transaction data.')).toBeInTheDocument();
  });
});

/**
 * The "so far" note. The default Timeline B is the newest period, which in a
 * part-elapsed month is still accumulating sales — the page now says so
 * instead of letting a reader compare a complete month against twelve days
 * and draw a conclusion. The note keys on the server's own bucket label for
 * the running period, so the clock here is fixed to a date inside it.
 */
describe('SalesComparisonSection — a running period is marked partial', () => {
  it('notes the running month under the timeline that sits on it', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 12, 10, 0, 0)); // Monday 12 October 2026
    try {
      renderSection(
        timeline([
          { label: 'September 2026', revenue: 5818, transactionCount: 12 },
          { label: 'October 2026', revenue: 6535, transactionCount: 14 },
        ]),
        'monthly',
      );

      // B defaults to the newest period — October, which is still running.
      expect(screen.getByText('In progress — sales so far, not the full period.')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the note once a completed period is chosen', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 12, 10, 0, 0));
    try {
      renderSection(
        timeline([
          { label: 'September 2026', revenue: 5818, transactionCount: 12 },
          { label: 'October 2026', revenue: 6535, transactionCount: 14 },
        ]),
        'monthly',
      );

      fireEvent.change(screen.getByLabelText('Timeline B'), { target: { value: 'September 2026' } });
      expect(screen.queryByText('In progress — sales so far, not the full period.')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * The hover fix, asserted as a prop contract — see the recharts mock at the
 * top of this file for why the DOM cannot answer it. A grey cursor band over
 * the plot and #000 item text are both recharts defaults; the fix is their
 * absence, so this test fails the moment either guard is dropped.
 */
describe('SalesComparisonSection — the hovered chart stays clean', () => {
  it('hovers without a grey cursor and with readable item text', () => {
    renderSection(THREE_WEEKS);

    const props = tooltipProps.mock.calls.at(-1)?.[0] as
      | { cursor?: unknown; itemStyle?: { color?: string } }
      | undefined;

    expect(props?.cursor).toBe(false);
    expect(props?.itemStyle?.color).toBe('var(--color-ink-gray-8)');
  });
});
