import { cloneElement, type ReactElement } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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

/**
 * What this section protects, after the switcher repair.
 *
 * The period switcher names whole periods — weeks in "Weekly", months in
 * "Monthly" — and the segment dropdown must offer exactly those. It used to
 * borrow the day/week/quarter mapping, so "Weekly" listed every single day of
 * the year-to-date window (~290 segments) and "Monthly" listed weeks: the
 * label promised a granularity the dropdown could not deliver. The per-period
 * window also keeps the list to a readable dozen segments.
 *
 * The assertion that catches the old behaviour is the shape of the options
 * themselves, so the fixtures are month-labelled on purpose.
 */

function trends(buckets: ProductTrends['buckets']): ProductTrends {
  return { range: { from: '2026-08-01', to: '2026-10-12' }, bucket: 'month', buckets };
}

/** Chronological, as the server returns them — the newest is the default. */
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

describe('ProductTrendSection — segments are whole periods', () => {
  it('offers whole months as segments, not the days inside one', () => {
    renderSection(THREE_MONTHS);

    const options = screen.getByRole('combobox').querySelectorAll('option');
    expect([...options].map((option) => option.value)).toEqual(['August 2026', 'September 2026', 'October 2026']);
  });

  it('opens on the newest segment, not the oldest', () => {
    renderSection(THREE_MONTHS);

    // October's products are on screen; August's are not — the old default
    // was the first (oldest) bucket in the list. Names appear twice each
    // (chart axis + table row), so presence is a count, not a match.
    expect(screen.getByRole('combobox')).toHaveValue('October 2026');
    expect(screen.getAllByText('Sublimation Shirt').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Tarpaulin 3x4')).toHaveLength(0);
  });

  it('switching segment reloads the products on screen', () => {
    renderSection(THREE_MONTHS);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'September 2026' } });

    expect(screen.getAllByText('Tarpaulin 3x4').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Sublimation Shirt')).toHaveLength(0);
  });

  it('names the period it is segmenting by', () => {
    renderSection(THREE_MONTHS);

    expect(screen.getByText('Per-product demand by monthly segment with total volume tracking.')).toBeInTheDocument();
  });

  it('notes the running segment as partial', () => {
    // Only the clock is faked; timers and rAF stay real so recharts renders.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 12, 10, 0, 0)); // Monday 12 October 2026
    try {
      renderSection(THREE_MONTHS);

      expect(screen.getByText('In progress — sales so far, not the full period.')).toBeInTheDocument();

      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'September 2026' } });
      expect(screen.queryByText('In progress — sales so far, not the full period.')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says so when there is nothing to show', () => {
    renderSection(trends([]));

    expect(screen.getByText('No product sales data available for this period.')).toBeInTheDocument();
  });
});
