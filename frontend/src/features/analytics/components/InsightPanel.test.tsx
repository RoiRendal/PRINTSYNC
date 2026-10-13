import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { InsightPanel } from './InsightPanel';
import {
  createEmptyInsightState,
  type InsightHistoryEntry,
  type InsightState,
} from './analytics-types';

/**
 * What the panel owes the manager, after the history work:
 *
 *   - the report it shows is always the one picked from the history (the
 *     newest by default), so the panel is a pure view of the state;
 *   - "Clear Insights" exists when there is something to clear, and does what
 *     it says when pressed;
 *   - the history picker appears once there is a second report, and picking
 *     an older one hands the timestamp back to the section — which one is on
 *     screen is the section's state, not this component's guess;
 *   - a failed request is one line of text, never a replacement report.
 */

const REPORT_FIRST = {
  overview: 'Revenue rose week over week.',
  keyFindings: ['The leader doubled its units.', 'Two items stalled.', 'The newest week is still running.'] as [string, string, string],
  riskWatchout: 'The current week is a partial period.',
  recommendedAction: 'Restock the leading product.',
  confidence: 82.5,
};

const REPORT_SECOND: typeof REPORT_FIRST = {
  ...REPORT_FIRST,
  overview: 'A later look, with different figures.',
  confidence: 61.2,
};

/** Timestamps 01:00 UTC read as 09:00 local across every offset this app runs in. */
const FIRST_AT = '2026-10-10T01:00:00.000Z';
const SECOND_AT = '2026-10-12T01:00:00.000Z';

const ENTRY_FIRST: InsightHistoryEntry = { report: REPORT_FIRST, generatedAt: FIRST_AT };
const ENTRY_SECOND: InsightHistoryEntry = { report: REPORT_SECOND, generatedAt: SECOND_AT };

function stateWith(history: InsightHistoryEntry[], viewingGeneratedAt: string | null = null): InsightState {
  return { ...createEmptyInsightState(), history, viewingGeneratedAt };
}

function renderPanel(state: InsightState, handlers: Partial<{ onGenerate: () => Promise<void>; onClear: () => void; onViewEntry: (generatedAt: string) => void }> = {}) {
  const onGenerate = handlers.onGenerate ?? vi.fn(async () => {});
  const onClear = handlers.onClear ?? vi.fn();
  const onViewEntry = handlers.onViewEntry ?? vi.fn();
  render(
    <InsightPanel state={state} onGenerate={onGenerate} onClear={onClear} onViewEntry={onViewEntry} />,
  );
  return { onGenerate, onClear, onViewEntry };
}

describe('InsightPanel — the report on screen comes from the history', () => {
  it('offers nothing to clear and no picker when the history is empty', () => {
    renderPanel(createEmptyInsightState());

    expect(screen.getByText('Generate insights to view a fixed mini-report.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear Insights' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Insight history' })).not.toBeInTheDocument();
    expect(screen.getByText('Last generated: Not generated yet')).toBeInTheDocument();
  });

  it('renders every part of the newest report, with its confidence', () => {
    renderPanel(stateWith([ENTRY_SECOND, ENTRY_FIRST]));

    // The NEWEST report — ENTRY_SECOND — is the one on screen.
    expect(screen.getByText('A later look, with different figures.')).toBeInTheDocument();
    expect(screen.getByText('The leader doubled its units.')).toBeInTheDocument();
    expect(screen.getByText('The current week is a partial period.')).toBeInTheDocument();
    expect(screen.getByText('Restock the leading product.')).toBeInTheDocument();
    expect(screen.getByText('Confidence 61.2%')).toBeInTheDocument();
    expect(screen.getByText(/Last generated:/)).toBeInTheDocument();
  });

  it('renders the entry being read, not blindly the newest', () => {
    renderPanel(stateWith([ENTRY_SECOND, ENTRY_FIRST], FIRST_AT));

    expect(screen.getByText('Revenue rose week over week.')).toBeInTheDocument();
    expect(screen.queryByText('A later look, with different figures.')).not.toBeInTheDocument();
  });

  it('shows a failed request as one line and keeps the last report', () => {
    renderPanel({ ...stateWith([ENTRY_FIRST]), error: 'The insight service is out of quota.' });

    expect(screen.getByRole('status')).toHaveTextContent('The insight service is out of quota.');
    // The chart's interpretation behind the panel survives the failure.
    expect(screen.getByText('Revenue rose week over week.')).toBeInTheDocument();
  });
});

describe('InsightPanel — Clear Insights', () => {
  it('is offered once there is something to clear, and clears when pressed', () => {
    const { onClear } = renderPanel(stateWith([ENTRY_FIRST]));

    fireEvent.click(screen.getByRole('button', { name: 'Clear Insights' }));

    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('is not offered when there is no history to clear', () => {
    renderPanel(createEmptyInsightState());

    expect(screen.queryByRole('button', { name: 'Clear Insights' })).not.toBeInTheDocument();
  });

  it('asks for a new report when Generate Insights is pressed', async () => {
    const onGenerate = vi.fn(async () => {});
    renderPanel(stateWith([ENTRY_FIRST]), { onGenerate });

    fireEvent.click(screen.getByRole('button', { name: 'Generate Insights' }));

    await waitFor(() => expect(onGenerate).toHaveBeenCalledTimes(1));
  });
});

describe('InsightPanel — the history picker', () => {
  it('stays hidden until there is a second report to choose', () => {
    renderPanel(stateWith([ENTRY_FIRST]));

    expect(screen.queryByRole('button', { name: 'Insight history' })).not.toBeInTheDocument();
  });

  it('offers every past report and hands back the one picked', () => {
    const { onViewEntry } = renderPanel(stateWith([ENTRY_SECOND, ENTRY_FIRST]));

    fireEvent.click(screen.getByRole('button', { name: 'Insight history' }));

    const older = screen.getByRole('menuitemradio', { name: /Oct 10/ });
    fireEvent.click(older);

    expect(onViewEntry).toHaveBeenCalledWith(FIRST_AT);
  });

  it('labels each option with the date and time it was generated', () => {
    renderPanel(stateWith([ENTRY_SECOND, ENTRY_FIRST]));

    fireEvent.click(screen.getByRole('button', { name: 'Insight history' }));

    // Dated, not clock-only: yesterday 9 AM and today 9 AM are two reports.
    expect(screen.getByRole('menuitemradio', { name: /Oct 12/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitemradio', { name: /Oct 10/ })).toBeInTheDocument();
  });

  it('marks the entry being read as the chosen option', () => {
    renderPanel(stateWith([ENTRY_SECOND, ENTRY_FIRST], FIRST_AT));

    fireEvent.click(screen.getByRole('button', { name: 'Insight history' }));

    const older = screen.getByRole('menuitemradio', { name: /Oct 10/ });
    const newer = screen.getByRole('menuitemradio', { name: /Oct 12/ });
    expect(older).toHaveAttribute('aria-checked', 'true');
    expect(newer).toHaveAttribute('aria-checked', 'false');
  });
});
