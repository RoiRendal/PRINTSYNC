import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { InsightHistoryRecord, InsightReport } from '@printsync/shared-types';
import { InsightPanel } from './InsightPanel';
import { createEmptyInsightState, type InsightState } from './analytics-types';

/**
 * What the panel owes the manager, after the history moved to the database:
 *
 *   - the report on screen is always one of the saved rows (the newest, or the
 *     one picked from the history), so the panel is a pure view of the state;
 *   - the three actions the Boss asked for share one row — "Clear Insights"
 *     (offered only when there is something to clear, and clearing only the
 *     report text, not the records), "Generate Insights", and "View History",
 *     which hands the section's route back for navigation;
 *   - the history picker appears once there is a second report, addresses
 *     entries by their database row id, and reports the pick upward — which
 *     report is on screen is the section's state, not this component's guess;
 *   - a failed read of the history is one quiet line that does not disturb
 *     the report area; a failed generation is the louder line beside it.
 */

const REPORT_FIRST: InsightReport = {
  overview: 'Revenue rose week over week.',
  keyFindings: ['The leader doubled its units.', 'Two items stalled.', 'The newest week is still running.'] as [string, string, string],
  riskWatchout: 'The current week is a partial period.',
  recommendedAction: 'Restock the leading product.',
  confidence: 82.5,
};

const REPORT_SECOND: InsightReport = {
  ...REPORT_FIRST,
  overview: 'A later look, with different figures.',
  confidence: 61.2,
};

/** Timestamps 01:00 UTC read as 09:00 local across every offset this app runs in. */
const FIRST_AT = '2026-10-10T01:00:00.000Z';
const SECOND_AT = '2026-10-12T01:00:00.000Z';

const ENTRY_FIRST: InsightHistoryRecord = {
  id: 'insight-1',
  feature: 'sales',
  report: REPORT_FIRST,
  branchId: null,
  createdBy: 'profile-1',
  createdByName: 'Owner',
  createdAt: FIRST_AT,
};

const ENTRY_SECOND: InsightHistoryRecord = {
  ...ENTRY_FIRST,
  id: 'insight-2',
  report: REPORT_SECOND,
  createdAt: SECOND_AT,
};

function stateWith(history: InsightHistoryRecord[], viewingId: string | null = null): InsightState {
  return { ...createEmptyInsightState(), history, viewingId };
}

function renderPanel(
  state: InsightState,
  handlers: Partial<{
    onGenerate: () => Promise<void>;
    onClear: () => void;
    onViewHistory: () => void;
    onViewEntry: (id: string) => void;
    historyError: string | null;
  }> = {},
) {
  const onGenerate = handlers.onGenerate ?? vi.fn(async () => {});
  const onClear = handlers.onClear ?? vi.fn();
  const onViewHistory = handlers.onViewHistory ?? vi.fn();
  const onViewEntry = handlers.onViewEntry ?? vi.fn();
  render(
    <InsightPanel
      state={state}
      onGenerate={onGenerate}
      onClear={onClear}
      onViewHistory={onViewHistory}
      onViewEntry={onViewEntry}
      historyError={handlers.historyError ?? null}
    />,
  );
  return { onGenerate, onClear, onViewHistory, onViewEntry };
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
    renderPanel(stateWith([ENTRY_SECOND, ENTRY_FIRST], 'insight-1'));

    expect(screen.getByText('Revenue rose week over week.')).toBeInTheDocument();
    expect(screen.queryByText('A later look, with different figures.')).not.toBeInTheDocument();
  });

  it('shows the hint and still offers the history after Clear Insights', () => {
    // "Clear Insights" clears the panel's TEXT; the records stay, so the
    // picker stays too — the reader can bring one back without regenerating.
    renderPanel({ ...stateWith([ENTRY_SECOND, ENTRY_FIRST]), isReportCleared: true });

    expect(screen.getByText('Generate insights to view a fixed mini-report.')).toBeInTheDocument();
    expect(screen.queryByText('Revenue rose week over week.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Insight history' })).toBeInTheDocument();
  });

  it('shows a failed request as one line and keeps the last report', () => {
    renderPanel({ ...stateWith([ENTRY_FIRST]), error: 'The insight service is out of quota.' });

    expect(screen.getByRole('status')).toHaveTextContent('The insight service is out of quota.');
    // The chart's interpretation behind the panel survives the failure.
    expect(screen.getByText('Revenue rose week over week.')).toBeInTheDocument();
  });

  it('shows a failed history read as a quiet line, apart from the report', () => {
    renderPanel(stateWith([ENTRY_FIRST]), { historyError: 'The insight history could not be loaded.' });

    expect(screen.getByText('The insight history could not be loaded.')).toBeInTheDocument();
    expect(screen.getByText('Revenue rose week over week.')).toBeInTheDocument();
  });
});

describe('InsightPanel — the three actions in one row', () => {
  it('offers Clear Insights once there is something to clear, and clears when pressed', () => {
    const { onClear } = renderPanel(stateWith([ENTRY_FIRST]));

    fireEvent.click(screen.getByRole('button', { name: 'Clear Insights' }));

    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('does not offer Clear Insights when there is no history to clear', () => {
    renderPanel(createEmptyInsightState());

    expect(screen.queryByRole('button', { name: 'Clear Insights' })).not.toBeInTheDocument();
  });

  it('asks for a new report when Generate Insights is pressed', async () => {
    const onGenerate = vi.fn(async () => {});
    renderPanel(stateWith([ENTRY_FIRST]), { onGenerate });

    fireEvent.click(screen.getByRole('button', { name: 'Generate Insights' }));

    await waitFor(() => expect(onGenerate).toHaveBeenCalledTimes(1));
  });

  it('hands the intent back when View History is pressed', () => {
    // The panel owns no navigation — the section knows its own route, so the
    // button reports the intent upward and the page does the navigating.
    const { onViewHistory } = renderPanel(stateWith([ENTRY_FIRST]));

    fireEvent.click(screen.getByRole('button', { name: 'View History' }));

    expect(onViewHistory).toHaveBeenCalledTimes(1);
  });

  it('offers View History even before anything has been generated', () => {
    renderPanel(createEmptyInsightState());

    // The page behind it shows an empty table, which is the honest answer to
    // "what has been generated so far" — the button is not a lie.
    expect(screen.getByRole('button', { name: 'View History' })).toBeInTheDocument();
  });
});

describe('InsightPanel — the history picker', () => {
  it('stays hidden until there is a second report to choose', () => {
    renderPanel(stateWith([ENTRY_FIRST]));

    expect(screen.queryByRole('button', { name: 'Insight history' })).not.toBeInTheDocument();
  });

  it('offers every past report and hands back the row id picked', () => {
    const { onViewEntry } = renderPanel(stateWith([ENTRY_SECOND, ENTRY_FIRST]));

    fireEvent.click(screen.getByRole('button', { name: 'Insight history' }));

    const older = screen.getByRole('menuitemradio', { name: /Oct 10/ });
    fireEvent.click(older);

    expect(onViewEntry).toHaveBeenCalledWith('insight-1');
  });

  it('labels each option with the date and time it was generated', () => {
    renderPanel(stateWith([ENTRY_SECOND, ENTRY_FIRST]));

    fireEvent.click(screen.getByRole('button', { name: 'Insight history' }));

    // Dated, not clock-only: yesterday 9 AM and today 9 AM are two reports.
    expect(screen.getByRole('menuitemradio', { name: /Oct 12/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitemradio', { name: /Oct 10/ })).toBeInTheDocument();
  });

  it('marks the entry being read as the chosen option', () => {
    renderPanel(stateWith([ENTRY_SECOND, ENTRY_FIRST], 'insight-1'));

    fireEvent.click(screen.getByRole('button', { name: 'Insight history' }));

    const older = screen.getByRole('menuitemradio', { name: /Oct 10/ });
    const newer = screen.getByRole('menuitemradio', { name: /Oct 12/ });
    expect(older).toHaveAttribute('aria-checked', 'true');
    expect(newer).toHaveAttribute('aria-checked', 'false');
  });
});
