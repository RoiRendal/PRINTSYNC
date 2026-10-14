import { cloneElement, type ReactElement } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
      recommendedReorder: 40,
      unitPrice: 100,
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
      unitPrice: 50,
      status: 'healthy',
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
    },
  ],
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
    expect(screen.getByText('48')).toBeInTheDocument(); // 40 + 0 + 8
    expect(screen.getByText('Items to reorder')).toBeInTheDocument();
    expect(screen.getByText('Below reorder level')).toBeInTheDocument();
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
