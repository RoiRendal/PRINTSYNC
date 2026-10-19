import { cloneElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ForecastSection } from './ForecastSection';
import { analyticsApi } from '../api/analyticsApi';
import type { InventoryForecast, InventoryForecastItem } from '../api/analyticsApi';

/*
 * jsdom has no layout, so `ResponsiveContainer` measures 0×0 and recharts prints
 * a "width(-1) and height(-1) of chart should be greater than 0" warning on every
 * render. Handing the chart a fixed size keeps the assertions below about the
 * panel's *content*, and keeps the suite's output clean enough to read.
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
 * The HTTP client is the seam for the insight: the panel's generate path
 * ends there, and the body it sends is the published contract with the
 * backend (route zod ↔ InsightContext ↔ this mirror). Only the two methods
 * the panel touches are mocked — the payload test below asserts on what
 * leaves the machine.
 */
vi.mock('../api/analyticsApi', () => ({
  analyticsApi: {
    insight: vi.fn(),
    insightHistory: vi.fn(),
  },
}));

/**
 * The forecast panel shows inventory requirements, and these tests keep it that way.
 *
 * It used to be titled "Financial Forecasting" and open on an Income/Expenses
 * toggle over two money series. Neither series was real: "actual expenses" was
 * `avgDailyDemand × unitPrice × 0.63 × 30`, where 0.63 was a hardcoded cost ratio
 * that nothing in the system produced — and it disagreed with the forecast
 * expenses shown beside it, which used the inventory row's real `cost_price`.
 * "Forecast Confidence" was `100 - |delta| / forecast × 100`, a deviation measure
 * wearing the name of a statistical confidence.
 *
 * The assertions below are therefore mostly *absences*. A figure that cannot be
 * computed must not be shown, and the failure mode is silent — it renders
 * perfectly well, and only a question from the panel reveals it.
 */

const FORECAST: InventoryForecast = {
  range: { from: '2026-09-01', to: '2026-09-30' },
  horizonDays: 30,
  items: [
    {
      name: 'Tarpaulin 3x5',
      sku: 'T-35',
      currentStock: 10,
      reorderLevel: 5,
      avgDailyDemand: 1.5,
      forecastDemand: 45,
      recommendedReorder: 40,
      unitPrice: 100,
      status: 'critical',
      r2: 0.86,
      thinHistory: false,
    },
    {
      name: 'Sublimation Shirt',
      sku: 'S-SUB',
      currentStock: 100,
      reorderLevel: 20,
      avgDailyDemand: 0.5,
      forecastDemand: 15,
      recommendedReorder: 0,
      unitPrice: 50,
      status: 'healthy',
      r2: 0.42,
      // Sold in fewer periods than the fit considers a sample — the flag wins
      // over the score on screen, because it changes how the score is read.
      thinHistory: true,
    },
    {
      name: 'Mug Print',
      sku: 'M-01',
      currentStock: 3,
      reorderLevel: 2,
      avgDailyDemand: 0.3,
      forecastDemand: 9,
      recommendedReorder: 8,
      unitPrice: 20,
      status: 'warning',
      // No variance in the history: no R² to report, so a dash.
      r2: null,
      thinHistory: false,
    },
  ],
};

/** A short name for the same item, so fixtures can build many rows cheaply. */
function row(sku: string, overrides: Partial<InventoryForecastItem>): InventoryForecastItem {
  return {
    name: sku,
    sku,
    currentStock: 0,
    reorderLevel: 0,
    avgDailyDemand: 0,
    forecastDemand: 0,
    recommendedReorder: 0,
    unitPrice: 0,
    status: 'healthy',
    r2: null,
    thinHistory: false,
    ...overrides,
  };
}

function renderSection(forecast: InventoryForecast | null = FORECAST) {
  return render(
    <MemoryRouter>
      <ForecastSection
        inventoryForecast={forecast}
        error={null}
        isLoading={false}
        forecastPeriod="monthly"
        onForecastPeriodChange={vi.fn()}
      />
    </MemoryRouter>,
  );
}

/*
 * The run-out dates are computed from a clock the section reads once per
 * mount, so "today" is frozen: without this, Oct 25 is only true the day
 * the test happens to run.
 */
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 9, 19, 12, 0));
  // The panel's history read, so the mount does not hit a real network.
  vi.mocked(analyticsApi.insightHistory).mockResolvedValue({ items: [], page: 1, pageSize: 50, total: 0 });
});

afterEach(() => {
  vi.useRealTimers();
});

/*
 * A tile's value: StatTile renders the label and the value as sibling
 * paragraphs, so the value is read from beside its label. A bare
 * `getByText('2')` would match every "2" in the table too.
 */
function tileValue(label: string): string | null {
  return screen.getByText(label).nextElementSibling?.textContent ?? null;
}

describe('ForecastSection — inventory requirements, not finance', () => {
  it('names the objective it serves', () => {
    renderSection();

    expect(screen.getByText('Inventory Requirements Forecast')).toBeInTheDocument();
    expect(screen.queryByText('Financial Forecasting')).not.toBeInTheDocument();
  });

  it('offers no Income/Expenses toggle', () => {
    renderSection();

    // The segmented control carried `aria-label="Forecast metric"`.
    expect(screen.queryByLabelText('Forecast metric')).not.toBeInTheDocument();
    expect(screen.queryByText('Income')).not.toBeInTheDocument();
    expect(screen.queryByText('Expenses')).not.toBeInTheDocument();
  });

  it('shows no forecast confidence and no cost ratio', () => {
    renderSection();

    // `forecastConfidence` was a deviation proxy, and 0.63 was invented. Neither
    // may appear — in a tile, a column, or a tooltip.
    expect(screen.queryByText(/confidence/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/0\.63/)).not.toBeInTheDocument();
  });

  it('counts units and items from the forecast it was given', () => {
    renderSection();

    expect(tileValue('Forecast demand')).toBe('69'); // 45 + 15 + 9
    expect(tileValue('Units to reorder')).toBe('48'); // 40 + 0 + 8
    expect(tileValue('Items to reorder')).toBe('2'); // the two that owe an order
  });

  it('answers "by when" with the soonest stock-out', () => {
    renderSection();

    // The tile the panel never had: the item that runs out first, with its
    // day. Tarpaulin's 10 units at 1.5/day runs out during day 7.
    expect(tileValue('Soonest stock-out')).toBe('Tarpaulin 3x5 (Oct 25)');
  });

  it('shows a legend for the status words it uses', () => {
    renderSection();

    // The audit (C3) found the thresholds nowhere on screen, which is why
    // "warning" and "healthy" read as interchangeable.
    expect(screen.getByText('critical = at or below the reorder level · warning = an order is recommended · healthy = no order needed')).toBeInTheDocument();
  });

  it('derives the status from the recommendation, not the payload', () => {
    renderSection();

    // The fixture's Tarpaulin carries the old rule's "critical" while owing
    // only a warning-level order — the audit's contradiction (A2). The row
    // must show what its own numbers say, in the table's urgent-first order:
    // Tarpaulin (owes 40), Mug Print (owes 8), Sublimation Shirt (owes none).
    // `cellTitle` puts the word in the tooltip; the cell's text is the word.
    const statuses = screen.getAllByTitle(/^Status:/).map((cell) => cell.textContent);

    expect(statuses).toEqual(['warning', 'warning', 'healthy']);
  });

  it('shows days of cover with the rate and the run-out day it divides', () => {
    renderSection();

    // Stock 10 at 1.5/day — the "by when" the panel lacked (audit B1), with
    // its basis in the tooltip so the number is never a bare figure.
    expect(screen.getByText('6.7')).toBeInTheDocument();
    expect(screen.getByTitle("Days of Cover: 6.7 days — current stock divided by the observed daily rate, averaged over this year to date; runs out Oct 25.")).toBeInTheDocument();
  });

  it('shows the stock the item finishes the horizon with', () => {
    renderSection();

    // Stock minus projection, negative exactly where an order is owed:
    // 10 − 45 = −35 for the tarpaulin (audit B2).
    expect(screen.getByText('-35')).toBeInTheDocument();
    expect(screen.getByTitle('End of Horizon: 10 in stock minus 45 projected = -35 by the end of the horizon.')).toBeInTheDocument();
  });

  it('marks an item the window has nothing to say about', () => {
    renderSection({
      ...FORECAST,
      items: [
        ...FORECAST.items,
        row('New Stock Item', { currentStock: 12, reorderLevel: 5, avgDailyDemand: 0, forecastDemand: 0, recommendedReorder: 0 }),
      ],
    });

    // A dash with the reason, never a zero that would read "runs out today"
    // (audit B4): the panel can tell "no data" from "no need".
    expect(screen.getByTitle('Days of Cover: No sales in the fitting window — nothing to compute cover from.')).toBeInTheDocument();
    expect(screen.getByTitle('Forecast: Nothing projected for the horizon.')).toBeInTheDocument();
  });

  it('lists every row, and states the universe the tiles read', () => {
    renderSection({
      ...FORECAST,
      items: [
        ...FORECAST.items,
        ...Array.from({ length: 9 }, (_, index) => row(`Stock ${index}`, { currentStock: 30 - index, reorderLevel: 4, recommendedReorder: 12 })),
        // The twelfth row's name is long enough that the CHART shortens it,
        // so the full name can only be the table's cell.
        row('Twelfth Item With A Deliberately Long Name', { currentStock: 30, reorderLevel: 4, recommendedReorder: 12 }),
      ],
    });

    // Thirteen items: the tiles count all thirteen, the table shows all
    // thirteen (audit A3 — the old table silently dropped the rows past
    // ten), and the chart says where its own five come from.
    expect(screen.getByText('All 13 items, most urgent first.')).toBeInTheDocument();
    expect(screen.getByText('Twelfth Item With A Deliberately Long Name')).toBeInTheDocument();
    expect(screen.getByText(/The 5 most urgent of 13 items/)).toBeInTheDocument();
  });

  it('still lists what to reorder, with the horizon it was computed over', () => {
    renderSection();

    expect(screen.getByText('Inventory Reorder Recommendations (30-day horizon)')).toBeInTheDocument();

    // `getAllBy` because each name appears twice: once as a bar label on the
    // chart and once as a table row. Both are wanted; neither is the assertion.
    for (const item of ['Tarpaulin 3x5', 'Sublimation Shirt', 'Mug Print']) {
      expect(screen.getAllByText(item).length).toBeGreaterThan(0);
    }
  });

  it('draws the chart with the reorder level as a reference, in the table’s order', () => {
    renderSection();

    // The three quantities each row draws, and the caption that ties the
    // chart to the table's order (audit D2/D4). The order itself is pinned in
    // forecastModel's suite — chartRows keeps forecastTableRows' sequence.
    for (const series of ['In stock', 'Reorder level', 'Projected need']) {
      expect(screen.getByText(series)).toBeInTheDocument();
    }
    // The legend follows the bars' drawing order, not Recharts' alphabetical
    // sort (the Boss's fix, 2026-10-19).
    const legendTexts = Array.from(document.querySelectorAll('.recharts-legend-item-text')).map((node) => node.textContent);
    expect(legendTexts).toEqual(['In stock', 'Reorder level', 'Projected need']);
    expect(screen.getByText(/The 3 most urgent of 3 items/)).toBeInTheDocument();
  });

  it('draws every stock bar in one grey, whatever the item’s status', () => {
    renderSection();

    // The Boss's correction (2026-10-19): the stock bar was coloured per row
    // by status, and a red bar read as a claim about the STOCK rather than
    // about its status. The stock series is the first bar group; every
    // rectangle in it must share the neutral grey.
    const stockGroup = document.querySelectorAll('.recharts-bar')[0];
    const fills = Array.from(stockGroup.querySelectorAll('path')).map((node) => node.getAttribute('fill'));

    expect(fills.length).toBeGreaterThan(0);
    expect(new Set(fills).size).toBe(1);
    expect(fills[0]).toBe('#6e6e73');
  });

  it('offers a selector for any five items to chart, capped at five', async () => {
    // The menu is a set-builder that stays open, and it needs the real
    // timers this file otherwise freezes for the run-out dates.
    vi.useRealTimers();

    renderSection();

    // The Boss's follow-up to the browser pass: ten rows were cramped at
    // ~8px per bar, so the chart draws five and the reader can choose
    // which five — the Product Trends panel's pattern. Untouched, the
    // trigger names the table's most urgent rows.
    const trigger = screen.getByRole('button', { name: 'Items to chart' });
    expect(trigger).toHaveTextContent('3 items');

    // The panel stays open over a toggle (a set is being built), so each
    // tick lands without reopening it.
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Sublimation Shirt/ }));
    expect(trigger).toHaveTextContent('2 items');
    expect(screen.getByText(/The 2 items you picked, in the table's order below/)).toBeInTheDocument();

    // Close the panel before counting: while it is open its own option rows
    // carry the names. Closed, a charted name appears twice (axis + table)
    // and an uncharted one once — the file's own convention.
    await userEvent.keyboard('{Escape}');
    expect(screen.getAllByText('Sublimation Shirt')).toHaveLength(1);

    // Down to one, the trigger names the item itself and the caption reads
    // the same way the tiles do. Tarpaulin is what remains after the two
    // un-ticks, so it is the one the trigger names.
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Mug Print/ }));
    expect(trigger).toHaveTextContent('Tarpaulin 3x5');
    expect(screen.getByText(/The item you picked, in the table's order below/)).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.getAllByText('Mug Print')).toHaveLength(1);
  });

  it('caps the selector at five when the catalogue is bigger', async () => {
    vi.useRealTimers();

    const items = Array.from({ length: 8 }, (_, index) =>
      row(`Stock ${index}`, { currentStock: 40 - index, reorderLevel: 4, recommendedReorder: 20 - index }),
    );
    renderSection({ ...FORECAST, items });

    // The default already holds the table's most urgent five, so the
    // unticked rows are disabled — the control enforces the cap, not the
    // caller — and un-ticking one makes room for another.
    const trigger = screen.getByRole('button', { name: 'Items to chart' });
    expect(trigger).toHaveTextContent('5 items');
    await userEvent.click(trigger);
    expect(screen.getByRole('menuitemcheckbox', { name: /Stock 5/ })).toBeDisabled();

    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Stock 0/ }));
    expect(trigger).toHaveTextContent('4 items');
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Stock 5/ }));
    expect(trigger).toHaveTextContent('5 items');
    expect(screen.getByText(/The 5 items you picked, in the table's order below/)).toBeInTheDocument();
  });

  it('names the window the trend line is fitted to, and each figure’s basis', () => {
    renderSection();

    // The line is fitted to year-to-date periods and the horizon is the
    // picker's — two different windows, one of which is printed nowhere on
    // screen until now (audit C1). A reader who cannot see either cannot
    // tell what the numbers beside them were measured over.
    expect(screen.getByText(/fitted to this year's sales to date/)).toBeInTheDocument();
    expect(screen.getByText("Avg Daily averages this year's sales to date; Forecast covers the next 30 days.")).toBeInTheDocument();

    // The same basis travels with each figure into its tooltip. The header
    // cannot carry it: TableHead truncates at 12px, and the proposed
    // parentheticals measured 130px of text into a 74px usable box.
    expect(screen.getByTitle("Avg Daily: 1.5 units a day, averaged over this year's sales to date")).toBeInTheDocument();
    expect(screen.getByTitle('Forecast: 45 units expected over the next 30 days')).toBeInTheDocument();
  });

  it('discloses how well each line fits its history — the score and the caveat', () => {
    renderSection();

    // Three display states, one per fixture item (audit C2; the Boss's choice
    // 2026-10-19): a scored fit with enough history, a scored fit that is ALSO
    // thin — "42% · thin", so the warning no longer hides the number — and a
    // history with no variance to score.
    expect(screen.getByText('86%')).toBeInTheDocument();
    expect(screen.getByText('42% · thin')).toBeInTheDocument();
    expect(screen.getByTitle('Fit: 86% — how much of the period-to-period movement the trend line explains over the fitting window.')).toBeInTheDocument();
    expect(screen.getByTitle('Fit: 42% of the movement explained by the trend line, but fitted on fewer than three selling periods — treat the projection with care.')).toBeInTheDocument();
    expect(screen.getByTitle('Fit: No variance in the history — every period sold the same amount, so there is no fit to score.')).toBeInTheDocument();

    // A scored thin line never shows the bare word — the score rides with it.
    expect(screen.queryByText('thin')).not.toBeInTheDocument();

    // The column's vocabulary, stated once above the table.
    expect(screen.getByText(/Fit = how well each item's trend line follows its history/)).toBeInTheDocument();
  });

  it('prints a rate too small for the column, and caps an absurd cover', () => {
    renderSection({
      ...FORECAST,
      items: [row('Slow Mover', { currentStock: 500, reorderLevel: 5, avgDailyDemand: 0.004, forecastDemand: 2, recommendedReorder: 3 })],
    });

    // 0.004 a day is true but unreadable beside a forecast of 2, and 125,000
    // days of cover is true but drowns the rows that need attention. Both
    // exact figures stay in the tooltips, so the caps cost nothing.
    expect(screen.getByText('<0.1')).toBeInTheDocument();
    expect(screen.getByText('999+')).toBeInTheDocument();
    expect(screen.getByTitle(/125000\.0 days/)).toBeInTheDocument();
    expect(screen.getByTitle(/0\.004 units a day/)).toBeInTheDocument();
  });

  it('sends the re-scoped forecast figures the report needs', async () => {
    const saved = {
      id: 'insight-9',
      feature: 'forecast',
      report: {
        overview: 'Two items need orders.',
        keyFindings: ['Tarpaulin runs out first.'],
        riskWatchout: 'Thin history on one line.',
        recommendedAction: 'Order the tarpaulin.',
        confidence: 80,
      },
      branchId: null,
      createdBy: 'profile-1',
      createdByName: 'Owner',
      createdAt: '2026-10-19T04:00:00.000Z',
    };
    vi.mocked(analyticsApi.insight).mockResolvedValue(saved as never);

    renderSection();
    // `act` flushes the promise chain (the mocked client resolves in
    // microtasks) — `waitFor` cannot poll under this file's frozen clock.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Generate Insights' }));
    });

    expect(analyticsApi.insight).toHaveBeenCalledTimes(1);

    // The payload IS the contract — assert it whole, because a report that
    // says "48 units across 2 items" without names or a date is the defect
    // Phase 6 exists to fix.
    expect(vi.mocked(analyticsApi.insight).mock.calls[0][0]).toEqual({
      feature: 'forecast',
      horizonDays: 30,
      windowLabel: 'year to date',
      totalForecastDemand: 69,
      unitsToReorder: 48,
      itemsToReorder: 2,
      soonestStockout: { name: 'Tarpaulin 3x5', date: 'Oct 25' },
      topReorderItems: [
        { name: 'Tarpaulin 3x5', status: 'warning', qty: 40 },
        { name: 'Mug Print', status: 'warning', qty: 8 },
      ],
    });
  });

  it('pages the table at twenty rows, most urgent first', async () => {
    // The Boss's request after the chart change: the table pages like the
    // Product Trends ranking, twenty to a page, so a long catalogue does
    // not become one wall of rows.
    vi.useRealTimers();

    const items = Array.from({ length: 25 }, (_, index) =>
      row(`Item ${String(index).padStart(2, '0')}`, {
        currentStock: 60 - index,
        reorderLevel: 4,
        recommendedReorder: 50 - index,
      }),
    );
    renderSection({ ...FORECAST, items });

    // Page one: twenty rows, and the pager states the universe.
    expect(screen.getAllByTitle(/^Status:/)).toHaveLength(20);
    expect(screen.getByText('Page 1 of 2 (25 total)')).toBeInTheDocument();

    // Page two carries the tail — five rows, not a second twenty.
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getAllByTitle(/^Status:/)).toHaveLength(5);
    expect(screen.getByText('Item 24')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 2 (25 total)')).toBeInTheDocument();

    // Back, and the first page is whole again.
    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(screen.getAllByTitle(/^Status:/)).toHaveLength(20);
  });

  it('hides the pager when the catalogue fits on one page', () => {
    renderSection();

    // Three items: no pager at all, rather than a disabled one.
    expect(screen.queryByText(/^Page \d+ of \d+/)).not.toBeInTheDocument();
  });

  it('says so plainly when there is nothing to forecast', () => {
    renderSection({ range: FORECAST.range, horizonDays: 30, items: [] });

    expect(screen.getByText('No inventory forecast data available for this period.')).toBeInTheDocument();
  });
});
