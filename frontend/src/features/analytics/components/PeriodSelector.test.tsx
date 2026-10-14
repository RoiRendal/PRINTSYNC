import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PeriodSelector } from './PeriodSelector';
import { periodHorizonLabel, periodLabel } from './analytics-types';

/**
 * The shared period control, and the one axis it was widened along.
 *
 * Three analytics sections share this switcher, and they ask it two different
 * questions. The bucketing panels (sales comparison, product trends) pick a
 * period — a whole week, month or year — so their options are period names.
 * The forecast picks a horizon in days, and until it was given its own
 * vocabulary it borrowed the period names: the control offered "Weekly" for 7
 * days and "Yearly" for 90, while the panel below it promised "the next 90
 * days". The label lied about the setting; the setting never changed.
 *
 * The widening is a defaulted `labels` prop, so these tests pin both halves:
 * the default every existing consumer still compiles against, and the
 * override the forecast passes.
 */
describe('PeriodSelector — one control, two vocabularies', () => {
  it('defaults to the period names, so the bucketing panels are untouched', () => {
    render(<PeriodSelector value="monthly" onChange={vi.fn()} prefix="sales" />);

    for (const period of ['weekly', 'monthly', 'yearly'] as const) {
      expect(screen.getByText(periodLabel[period])).toBeInTheDocument();
    }
    // The day-count vocabulary must not leak into the default.
    for (const horizon of Object.values(periodHorizonLabel)) {
      expect(screen.queryByText(horizon)).not.toBeInTheDocument();
    }
  });

  it('shows the labels it is given', () => {
    render(<PeriodSelector value="yearly" onChange={vi.fn()} prefix="forecast" labels={periodHorizonLabel} />);

    for (const horizon of ['7 days', '30 days', '90 days']) {
      expect(screen.getByText(horizon)).toBeInTheDocument();
    }
    for (const period of ['Weekly', 'Monthly', 'Yearly']) {
      expect(screen.queryByText(period)).not.toBeInTheDocument();
    }
  });

  it('still selects by period value whatever the labels say', () => {
    // The label is display-only: the control's value stays a Period, so the
    // horizon days the server receives cannot drift from the option pressed.
    const onChange = vi.fn();
    render(<PeriodSelector value="monthly" onChange={onChange} prefix="forecast" labels={periodHorizonLabel} />);

    fireEvent.click(screen.getByText('90 days'));

    expect(onChange).toHaveBeenCalledWith('yearly');
  });

  it('keeps the group addressable by its prefix', () => {
    // Two selectors can share one screen; the aria-label is how a test (and
    // a screen reader) tells them apart.
    render(<PeriodSelector value="monthly" onChange={vi.fn()} prefix="forecast" labels={periodHorizonLabel} />);

    expect(screen.getByRole('radiogroup', { name: 'forecast period' })).toBeInTheDocument();
  });
});
