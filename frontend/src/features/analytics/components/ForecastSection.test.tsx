import { cloneElement, type ReactElement } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ForecastSection } from './ForecastSection';
import type { InventoryForecast } from '../api/analyticsApi';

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
      recommendedReorder: 35,
      projectedEndStock: -35,
      status: 'critical',
    },
    {
      name: 'Sublimation Shirt',
      sku: 'S-SUB',
      currentStock: 100,
      reorderLevel: 20,
      avgDailyDemand: 0.5,
      forecastDemand: 15,
      recommendedReorder: 0,
      projectedEndStock: 85,
      status: 'healthy',
    },
    {
      name: 'Mug Print',
      sku: 'M-01',
      currentStock: 3,
      reorderLevel: 2,
      avgDailyDemand: 0.3,
      forecastDemand: 9,
      recommendedReorder: 6,
      projectedEndStock: -6,
      status: 'warning',
    },
  ],
};

/**
 * The catalogue is bigger than the chart's cut (the chart plots ten). Twelve
 * items gives the A3 assertions their boundary: every one must appear in the
 * table, the last two must not reach the chart, and the panel must say so.
 */
const LARGE_CATALOG: InventoryForecast = {
  ...FORECAST,
  items: Array.from({ length: 12 }, (_, index) => ({
    name: `Item ${String(index + 1).padStart(2, '0')}`,
    sku: `SKU-${index + 1}`,
    currentStock: 10,
    reorderLevel: 5,
    avgDailyDemand: 1,
    forecastDemand: 40 - index,
    recommendedReorder: 30 - index,
    projectedEndStock: index - 30,
    status: 'warning' as const,
  })),
};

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

    expect(screen.getByText('Forecast demand')).toBeInTheDocument();
    expect(screen.getByText('69')).toBeInTheDocument(); // 45 + 15 + 9
    expect(screen.getByText('Units to reorder')).toBeInTheDocument();
    expect(screen.getByText('41')).toBeInTheDocument(); // 35 + 0 + 6
    expect(screen.getByText('Items to reorder')).toBeInTheDocument();
    expect(screen.getByText('Below reorder level')).toBeInTheDocument();
  });

  /* ---- A2: the status and the quantity can never disagree ---- */

  it('never charges a reorder quantity to a healthy row', () => {
    // The Boss saw "healthy … reorder 18" in production. The server now derives
    // status from `recommendedReorder`, and this walks the whole table so a
    // regression cannot hide behind a single fixture row.
    renderSection();

    const rows = screen.getAllByRole('row').slice(1); // drop the header
    for (const row of rows) {
      const cells = within(row).getAllByRole('cell');
      const status = cells[0]!.textContent;
      const reorderQuantity = cells[cells.length - 1]!.textContent;
      if (status === 'healthy') {
        expect(reorderQuantity).toBe('—');
      }
    }
  });

  it('shows the end-of-horizon stock so an order is explained', () => {
    // `projectedEndStock` is the reading the quantity used to hide: negative
    // exactly where an order is owed. Tarpaulin (10 − 45) and Mug (3 − 9) are
    // short; the Shirt (100 − 15) is not.
    renderSection();

    expect(screen.getByText('End of Horizon')).toBeInTheDocument();
    expect(screen.getAllByText('-35').length).toBeGreaterThan(0);
    expect(screen.getAllByText('-6').length).toBeGreaterThan(0);
    expect(screen.getAllByText('85').length).toBeGreaterThan(0);
  });

  /* ---- A3: tiles, table and chart describe the same universe ---- */

  it('lists every item in the table, not just the charted ten', () => {
    // Twelve items against a chart cut of ten. The table is the reorder list
    // and must be complete; only the chart may cut.
    renderSection(LARGE_CATALOG);

    for (let index = 1; index <= 12; index += 1) {
      const name = `Item ${String(index).padStart(2, '0')}`;
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
  });

  it('states the universe the tiles count', () => {
    renderSection(LARGE_CATALOG);

    expect(screen.getByText('Across all 12 items in the catalog')).toBeInTheDocument();
  });

  it('says so when the chart is showing a subset', () => {
    renderSection(LARGE_CATALOG);

    expect(
      screen.getByText('Chart shows the 10 items with the highest projected need; the table lists all 12.'),
    ).toBeInTheDocument();
  });

  it('stays quiet about a cut when there is nothing cut', () => {
    renderSection(); // three items, chart limit ten

    expect(screen.queryByText(/highest projected need/)).not.toBeInTheDocument();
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

  it('says so plainly when there is nothing to forecast', () => {
    renderSection({ range: FORECAST.range, horizonDays: 30, items: [] });

    expect(screen.getByText('No inventory forecast data available for this period.')).toBeInTheDocument();
  });
});

/**
 * A1: the horizon switcher says what it sets.
 *
 * The control's options were "Weekly / Monthly / Yearly" — period names
 * borrowed from the bucketing panels — while the forecast it drives is a day
 * count: 7 / 30 / 90. "Yearly" set a 90-day horizon, and the panel's own
 * subtitle below it promised "the next 90 days", so one screen made two
 * promises. The switcher now labels the horizon, and these assertions hold
 * both halves of the fix: the days are offered, the period names are gone
 * from this control, and the selection still carries the period value the
 * server's horizon comes from.
 */
describe('ForecastSection — the switcher labels the horizon it sets', () => {
  it('offers the horizon in days, not period names', () => {
    renderSection();

    const control = screen.getByRole('radiogroup', { name: 'forecast period' });
    for (const horizon of ['7 days', '30 days', '90 days']) {
      expect(within(control).getByText(horizon)).toBeInTheDocument();
    }
    for (const period of ['Weekly', 'Monthly', 'Yearly']) {
      expect(within(control).queryByText(period)).not.toBeInTheDocument();
    }
  });

  it('still reports the period value when a horizon is picked', () => {
    // The label is display-only. Pressing "90 days" must still hand the
    // section `yearly`, because that is what `periodToHorizonDays` reads.
    const onForecastPeriodChange = vi.fn();
    render(
      <MemoryRouter>
        <ForecastSection
          inventoryForecast={FORECAST}
          error={null}
          isLoading={false}
          forecastPeriod="monthly"
          onForecastPeriodChange={onForecastPeriodChange}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByText('90 days'));

    expect(onForecastPeriodChange).toHaveBeenCalledWith('yearly');
  });

  it('keeps the switcher, the subtitle and the table caption on one horizon', () => {
    // The contradiction this fixes, pinned: a 30-day forecast on screen means
    // "30 days" is the selected option, and the copy says the same thing.
    renderSection();

    const control = screen.getByRole('radiogroup', { name: 'forecast period' });
    const selected = within(control).getByRole('radio', { name: '30 days' });
    expect(selected).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/Units expected over the next 30 days/)).toBeInTheDocument();
    expect(screen.getByText('Inventory Reorder Recommendations (30-day horizon)')).toBeInTheDocument();
  });
});

/**
 * B1: the panel answers "by when".
 *
 * The forecast said how many units a horizon would need but never whether an
 * item runs out in ten days or in eight weeks — no time dimension at all,
 * which is the biggest gap the audit found. `Days of Cover` (stock ÷ the
 * fitted daily rate) and the run-out date in its tooltip supply it, both
 * against the shop's own calendar, and an item with no sales history gets a
 * dash that says why instead of a fabricated zero.
 */
describe('ForecastSection — the shelf gets a clock', () => {
  beforeEach(() => {
    // Date only — timers and rAF stay real so recharts renders. A suite that
    // depends on the real calendar rots the moment the month turns.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 14, 10, 0, 0)); // Wednesday 14 October 2026
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('says how long each shelf lasts, one decimal like the rate beside it', () => {
    renderSection();

    // The fixture's payload order: Tarpaulin, Shirt, Mug.
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]!).getAllByRole('cell')[5]!.textContent).toBe('6.7'); // 10 ÷ 1.5
    expect(within(rows[1]!).getAllByRole('cell')[5]!.textContent).toBe('200.0'); // 100 ÷ 0.5
    expect(within(rows[2]!).getAllByRole('cell')[5]!.textContent).toBe('10.0'); // 3 ÷ 0.3
  });

  it('names the run-out date and the rate\'s basis in the tooltip', () => {
    renderSection();

    // 6.7 days from 14 October is 20 October — and the tooltip says what the
    // rate is averaged over, so the date is not read as a promise.
    expect(
      screen.getByTitle('Days of Cover: 6.7 days at 1.5/day — runs out around Oct 20, 2026 (rate averaged over this year to date)'),
    ).toBeInTheDocument();
  });

  it('puts the cover column between the rate and the forecast it does not use', () => {
    renderSection();

    const headers = screen.getAllByRole('columnheader').map((head) => head.textContent);
    expect(headers).toEqual([
      'Status', 'Item', 'Stock', 'Reorder Lvl', 'Avg Daily', 'Days of Cover', 'Forecast', 'End of Horizon', 'Reorder Qty',
    ]);
  });

  it('shows a dash and says why when an item has no sales history', () => {
    // The "no data" boundary: a zero rate must not become Infinity cover or
    // an invented run-out date. The dash and its reason are the whole of
    // that case on screen.
    renderSection({
      range: FORECAST.range,
      horizonDays: 30,
      items: [
        {
          name: 'Never Sold Item',
          sku: 'NS-1',
          currentStock: 8,
          reorderLevel: 2,
          avgDailyDemand: 0,
          forecastDemand: 0,
          recommendedReorder: 0,
          projectedEndStock: 8,
          status: 'healthy',
        },
      ],
    });

    const row = screen.getAllByRole('row')[1]!;
    const coverCell = within(row).getAllByRole('cell')[5]!;
    expect(coverCell.textContent).toBe('—');
    expect(coverCell).toHaveAttribute('title', 'Days of Cover: no sales in the fitting window — cover and run-out cannot be projected');
  });
});

/**
 * C1: the windows are named.
 *
 * The panel answers two questions over two different clocks — every rate is a
 * year-to-date average, the forecast column is the next N days — and neither
 * window appeared anywhere on screen, so a reader had no way to tell the bases
 * apart. The audit's sketch was parentheticals in the column headers
 * ("Avg Daily (year to date)"), and measurement rejected it: `TableHead` is one
 * line by rule, and at 12px a 90px column holds about 74px of text, so the
 * label would have rendered as an ellipsis. The disclosure therefore lives
 * where there is room — the description, the table's own header bar, and the
 * cell tooltips that complete each visible figure — and these assertions hold
 * all three to the same one phrasing.
 */
describe('ForecastSection — the windows are named', () => {
  it('names the fitting window in the description', () => {
    renderSection();

    expect(
      screen.getByText('Units expected over the next 30 days, projected from a trend line fitted to this year\'s sales to date, against what is on the shelf now.'),
    ).toBeInTheDocument();
  });

  it('names each column\'s basis in the table\'s header bar, on the same horizon', () => {
    renderSection();

    expect(
      screen.getByText('"Avg Daily" averages this year\'s sales to date; "Forecast" covers the next 30 days.'),
    ).toBeInTheDocument();
  });

  it('completes each truncated figure with its basis in the tooltip', () => {
    renderSection();

    // The fixture's first row: 1.5/day over the year-to-date window, 45 units
    // over the 30-day horizon. The visible cell shows only the number.
    expect(screen.getByTitle('Avg Daily: 1.5 units a day, averaged over this year to date')).toBeInTheDocument();
    expect(screen.getByTitle('Forecast: 45 units over the next 30 days')).toBeInTheDocument();
  });

  it('keeps the column headers short enough to render, disclosing in words instead', () => {
    // The audit's sketch, pinned as deliberately NOT taken: a parenthetical in
    // the header clips on a one-line TableHead. If this ever fails, the column
    // width has to give (the colgroup comment records the measurements) — the
    // header does not get to grow into an ellipsis.
    renderSection();

    expect(screen.getByText('Avg Daily')).toBeInTheDocument();
    expect(screen.queryByText('Avg Daily (year to date)')).not.toBeInTheDocument();
    expect(screen.queryByText(/Forecast \(next/)).not.toBeInTheDocument();
  });
});
