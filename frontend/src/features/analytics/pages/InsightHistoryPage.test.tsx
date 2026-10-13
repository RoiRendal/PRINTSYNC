import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { InsightHistoryRecord } from '@printsync/shared-types';
import InsightHistoryPage from './InsightHistoryPage';
import { analyticsApi } from '../api/analyticsApi';

/*
 * The table behind "View History".
 *
 * What this page protects: every saved report is listed, one clipped line per
 * row like every other table in the app; the full report is a click away in a
 * dialog (the clipping is undone there, never by growing the row); the pager
 * appears only when there is more than one page; and an empty history says so
 * in words rather than showing an empty grid that could be a failed load.
 *
 * The delete carries the shared table pattern: a tick column, ONE delete
 * square in the toolbar (never a per-row trash), disabled until something is
 * ticked, a confirm that names every row, and one delete per ticked id. Those
 * are the properties `printsync-table-pattern-verification` measures live.
 *
 * The data hook and the branch scope are mocked — the hook's own contract with
 * the API is covered in `useInsightHistory`'s tests, and this file is about
 * what the reader sees and can do. `deleteInsight` is spied rather than
 * mocked, so the real client path is what the page calls.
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
/*
 * Re-created in `beforeEach`, not once at module load: vitest runs with
 * `restoreMocks: true` (vite.config.ts), which un-installs a spy after every
 * test — a module-level spy would only be live for the first one, and every
 * later delete would reach the real client instead.
 */
let deleteCall = vi.spyOn(analyticsApi, 'deleteInsight');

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
    deleteCall = vi.spyOn(analyticsApi, 'deleteInsight').mockResolvedValue({ deleted: true });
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

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));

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

describe('InsightHistoryPage — the toolbar', () => {
  beforeEach(() => {
    historyMock.mockReset();
    scopeMock.mockReset();
    deleteCall.mockReset();
    scopeMock.mockReturnValue({ branchScope: undefined, setBranchScope: vi.fn() });
  });

  it('carries no title of its own — the app toolbar names the screen', () => {
    ready();
    renderPage();

    // The card used to print "Sales comparison — generated insights" above the
    // controls. Removed at the Boss's request; the page is named once, in the
    // toolbar above it.
    expect(screen.queryByText(/generated insights$/i)).not.toBeInTheDocument();
  });

  it('offers a search box alongside the refresh and delete squares', () => {
    ready();
    renderPage();

    expect(screen.getByPlaceholderText('Search...')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /delete selected/i })).toBeInTheDocument();
  });

  it('hands only the settled term to the hook, not every keystroke', async () => {
    // The search is the SERVER's: typing must not filter the loaded rows, it
    // must ask again — once, with what the reader finished typing. The hook is
    // mocked, so what is observable here is which TERMS reached it.
    ready();
    renderPage();

    const search = screen.getByPlaceholderText('Search...');
    fireEvent.change(search, { target: { value: 'res' } });
    fireEvent.change(search, { target: { value: 'rest' } });
    fireEvent.change(search, { target: { value: 'restock' } });

    const termsSoFar = historyMock.mock.calls.map((call) => call[2]);
    expect(termsSoFar).not.toContain('res');
    expect(termsSoFar).not.toContain('rest');

    await vi.waitFor(() => {
      expect(historyMock).toHaveBeenLastCalledWith('sales', undefined, 'restock');
    });
  });

  it('says the search matched nothing when the server returns no rows', async () => {
    ready({ items: [], total: 0 });
    renderPage();

    fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'zzz-no-such-report' } });

    await vi.waitFor(() => {
      expect(screen.getByText('No generated insights match your search.')).toBeInTheDocument();
    });
    // The other nothing — an empty history — says something different.
    expect(screen.queryByText(/have been generated for this section yet/i)).not.toBeInTheDocument();
  });

  it('stops counting a tick the server no longer returns', () => {
    // The safety property, on the server's result set: a row that a search has
    // taken out of the response cannot be part of a delete, however it was
    // ticked. `useRowSelection` intersects the ticks with what is on offer.
    ready();
    const { rerender } = renderPage();

    fireEvent.click(screen.getByLabelText(/^Select the insight generated .*Oct 10/));
    expect(screen.getByRole('button', { name: 'Delete 1 selected generated insight' })).toBeEnabled();

    // The search narrowed the result set and the server returned nothing.
    ready({ items: [], total: 0 });
    rerender(
      <MemoryRouter>
        <InsightHistoryPage
          feature="sales"
          backTo="/analytics/sales"
          backLabel="Back to Comparative Sales Performance"
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('button', { name: /delete selected generated insights/i })).toBeDisabled();
  });

  it('offers the search box on the empty history too', () => {
    ready({ items: [], total: 0 });
    renderPage();

    expect(screen.getByPlaceholderText('Search...')).toBeInTheDocument();
    expect(screen.getByText(/have been generated for this section yet/i)).toBeInTheDocument();
  });
});

describe('InsightHistoryPage — the delete follows the shared table pattern', () => {
  beforeEach(() => {
    historyMock.mockReset();
    scopeMock.mockReset();
    deleteCall = vi.spyOn(analyticsApi, 'deleteInsight').mockResolvedValue({ deleted: true });
    scopeMock.mockReturnValue({ branchScope: undefined, setBranchScope: vi.fn() });
  });

  it('renders a tick box per row plus one in the header', () => {
    ready();
    const { container } = renderPage();

    expect(screen.getAllByLabelText(/select all generated insights/i)).toHaveLength(1);
    expect(container.querySelectorAll('tbody input[type="checkbox"]')).toHaveLength(2);
  });

  it('has exactly one delete control, in the toolbar and never inside a row', () => {
    ready();
    const { container } = renderPage();

    const deleteControls = screen.getAllByRole('button', { name: /delete/i });
    expect(deleteControls).toHaveLength(1);
    expect(deleteControls[0]?.closest('tbody')).toBeNull();
    expect(container.querySelectorAll('tbody button')).toHaveLength(0);
  });

  it('refuses to delete until a row is ticked', () => {
    ready();
    renderPage();

    expect(screen.getByRole('button', { name: /delete selected generated insights/i })).toBeDisabled();

    fireEvent.click(screen.getByLabelText(/^Select the insight generated .*Oct 10/));

    expect(screen.getByRole('button', { name: 'Delete 1 selected generated insight' })).toBeEnabled();
  });

  it('ticking a row does not open its report', () => {
    ready();
    renderPage();

    fireEvent.click(screen.getByLabelText(/^Select the insight generated .*Oct 10/));

    // The row opens the dialog; the tick must swallow the click.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('names the row it is about to delete, by when AND what it said', async () => {
    deleteCall.mockResolvedValue({ deleted: true });
    ready();
    renderPage();

    fireEvent.click(screen.getByLabelText(/^Select the insight generated .*Oct 10/));
    fireEvent.click(screen.getByRole('button', { name: 'Delete 1 selected generated insight' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Confirm Deletion');
    expect(dialog).toHaveTextContent(/Oct 10/);
    // The overview as well as the stamp — found live: a batch generated in the
    // same minute shares one stamp, and a dialog of identical lines names
    // nothing.
    expect(dialog).toHaveTextContent('Revenue rose week over week.');

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await vi.waitFor(() => expect(deleteCall).toHaveBeenCalledTimes(1));
    expect(deleteCall).toHaveBeenCalledWith('insight-1');
  });

  it('keeps two reports generated in the same minute apart in the confirm', () => {
    // Both stamped at RECORD_A's minute, with different overviews: one stamp,
    // two reports. The dialog has to name both, or the reader cannot tell
    // which is which.
    const sameMinute = { ...RECORD_B, id: 'insight-twin', createdAt: RECORD_A.createdAt };
    ready({ items: [RECORD_A, sameMinute], total: 2 });
    renderPage();

    fireEvent.click(screen.getByLabelText(/select all generated insights/i));
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2 selected generated insights' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Revenue rose week over week.');
    expect(dialog).toHaveTextContent('A later look, with different figures.');
  });

  it('deletes every row the header box ticks, and refreshes afterwards', async () => {
    deleteCall.mockResolvedValue({ deleted: true });
    const refresh = vi.fn();
    ready({ refresh });
    renderPage();

    fireEvent.click(screen.getByLabelText(/select all generated insights/i));
    expect(screen.getByRole('button', { name: 'Delete 2 selected generated insights' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2 selected generated insights' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await vi.waitFor(() => expect(deleteCall).toHaveBeenCalledTimes(2));
    expect(deleteCall).toHaveBeenCalledWith('insight-2');
    expect(refresh).toHaveBeenCalled();
  });

  it('names the row that survived when a delete fails', async () => {
    deleteCall.mockRejectedValue(new Error('404'));
    ready();
    renderPage();

    fireEvent.click(screen.getByLabelText(/^Select the insight generated .*Oct 10/));
    fireEvent.click(screen.getByRole('button', { name: 'Delete 1 selected generated insight' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await vi.waitFor(() => expect(screen.getByText(/could not be deleted/)).toBeInTheDocument());
    // Reported by label, not by count — a count alone would not say which row.
    expect(screen.getByText(/1 of 1 generated insights could not be deleted/)).toBeInTheDocument();
  });

  it('closes on Cancel without deleting anything', () => {
    ready();
    renderPage();

    fireEvent.click(screen.getByLabelText(/^Select the insight generated .*Oct 10/));
    fireEvent.click(screen.getByRole('button', { name: 'Delete 1 selected generated insight' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(deleteCall).not.toHaveBeenCalled();
  });
});
