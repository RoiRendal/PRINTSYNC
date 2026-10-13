import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { InsightHistoryRecord } from '@printsync/shared-types';
import InsightHistoryPage from './InsightHistoryPage';

/*
 * The table behind "View History".
 *
 * What this page protects: every saved report is listed, one clipped line per
 * row like every other table in the app; the full report is a click away in a
 * dialog (the clipping is undone there, never by growing the row); the pager
 * appears only when there is more than one page; and an empty history says so
 * in words rather than showing an empty grid that could be a failed load.
 *
 * The data hook and the branch scope are mocked — the hook's own contract
 * with the API is covered in `useInsightHistory`'s and the panels' tests, and
 * this file is about what the reader sees.
 */
vi.mock('../hooks/useInsightHistory', () => ({
  useInsightHistory: vi.fn(),
}));

vi.mock('../hooks/useAnalyticsScope', () => ({
  useAnalyticsScope: vi.fn(),
}));

import { useInsightHistory } from '../hooks/useInsightHistory';
import { useAnalyticsScope } from '../hooks/useAnalyticsScope';

const historyMock = vi.mocked(useInsightHistory);
const scopeMock = vi.mocked(useAnalyticsScope);

const RECORD_A: InsightHistoryRecord = {
  id: 'insight-1',
  feature: 'sales',
  report: {
    overview: 'Revenue rose week over week.',
    keyFindings: ['The leader doubled its units.', 'Two items stalled.', 'The newest week is still running.'],
    riskWatchout: 'The current week is a partial period.',
    recommendedAction: 'Restock the leading product.',
    confidence: 82.5,
  },
  branchId: null,
  createdBy: 'profile-1',
  createdByName: 'Grantly',
  createdAt: '2026-10-10T01:00:00.000Z',
};

const RECORD_B: InsightHistoryRecord = {
  ...RECORD_A,
  id: 'insight-2',
  createdAt: '2026-10-12T01:00:00.000Z',
  report: { ...RECORD_A.report, overview: 'A later look, with different figures.', confidence: 61.2 },
};

function renderPage() {
  return render(
    <MemoryRouter>
      <InsightHistoryPage
        feature="sales"
        title="Sales comparison — generated insights"
        backTo="/analytics/sales"
        backLabel="Back to Comparative Sales Performance"
      />
    </MemoryRouter>,
  );
}

/** A settled, non-loading page with the given rows. */
function ready(overrides: Partial<ReturnType<typeof useInsightHistory>> = {}) {
  historyMock.mockReturnValue({
    items: [RECORD_B, RECORD_A],
    total: 2,
    page: 1,
    pageSize: 20,
    isLoading: false,
    error: null,
    setPage: vi.fn(),
    refresh: vi.fn(),
    ...overrides,
  });
}

describe('InsightHistoryPage — every generated insight, one line each', () => {
  beforeEach(() => {
    historyMock.mockReset();
    scopeMock.mockReset();
    scopeMock.mockReturnValue({ branchScope: undefined, setBranchScope: vi.fn() });
  });

  it('lists each saved report with its time, overview, confidence and author', () => {
    ready();
    renderPage();

    // Dated, not clock-only: two reports hours apart on different days must
    // not read as the same label. (Matched on the date alone — the clock the
    // label shows is the reader's own timezone's.)
    expect(screen.getByText(/Oct 10/)).toBeInTheDocument();
    expect(screen.getByText(/Oct 12/)).toBeInTheDocument();
    expect(screen.getByText('Revenue rose week over week.')).toBeInTheDocument();
    expect(screen.getByText('A later look, with different figures.')).toBeInTheDocument();
    expect(screen.getByText('82.5%')).toBeInTheDocument();
    expect(screen.getByText('61.2%')).toBeInTheDocument();
    expect(screen.getAllByText('Grantly')).toHaveLength(2);
  });

  it('opens the full report in a dialog when a row is clicked', () => {
    ready();
    renderPage();

    fireEvent.click(screen.getByText('Revenue rose week over week.'));

    // The dialog is where the row's clipping is undone — every field present.
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Generated insight');
    expect(dialog).toHaveTextContent('Risk / Watchout');
    expect(dialog).toHaveTextContent('The current week is a partial period.');
    expect(dialog).toHaveTextContent('Recommended Action');
    expect(dialog).toHaveTextContent('Restock the leading product.');
    expect(dialog).toHaveTextContent('82.5%');
    // The key findings, which the one-line table has no room for at all.
    expect(dialog).toHaveTextContent('The leader doubled its units.');
  });

  it('says so in words when the section has no saved reports', () => {
    ready({ items: [], total: 0 });
    renderPage();

    expect(screen.getByText('No insights have been generated for this section yet.')).toBeInTheDocument();
  });

  it('shows a skeleton on the first load and an error state on a failed one', () => {
    ready({ items: [], total: 0, isLoading: true });
    const { unmount } = renderPage();
    expect(screen.queryByText('No insights have been generated for this section yet.')).not.toBeInTheDocument();
    unmount();

    ready({ items: [], total: 0, error: 'The insight history could not be loaded.' });
    renderPage();
    expect(screen.getByText('The insight history could not be loaded.')).toBeInTheDocument();
  });

  it('offers the pager only when there is more than one page', () => {
    ready({ total: 40 });
    const first = renderPage();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeInTheDocument();
    first.unmount();

    ready({ total: 2 });
    renderPage();
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument();
  });

  it('hands the picked page back to the hook', () => {
    const setPage = vi.fn();
    ready({ total: 40, setPage });
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: "Next page" }));

    expect(setPage).toHaveBeenCalledWith(2);
  });

  it('refreshes when the toolbar square is pressed', () => {
    const refresh = vi.fn();
    ready({ refresh });
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
