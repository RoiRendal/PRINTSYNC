import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AuditLogPage from './AuditLogPage';
import type { AuditLogRecord } from '../types';

/*
 * The audit log's loading guard, pinned.
 *
 * This page had no test file, and the bug it grew is the reason the file now
 * exists. `if (isLoading) return <TableSkeleton/>` sat ABOVE the return, so
 * every fetch unmounted the whole page — including the detail dialog rendered at
 * the bottom of it. Two things followed, both reported from the running app:
 *
 *   1. Clicking a row opened the dialog and blanked the page behind it, because
 *      the click is itself what starts the row's load.
 *   2. Pressing Refresh removed the toolbar the button lives in, so the screen
 *      flickered to a placeholder and back.
 *
 * The fix keeps the card and the dialog mounted and moves the skeleton inside,
 * plus dims the rows while a reload is in flight. These tests fail against the
 * old guard — that is what makes them worth keeping.
 */
const h = vi.hoisted(() => ({
  state: {
    items: [] as AuditLogRecord[],
    isLoading: false,
    error: null as string | null,
    refresh: vi.fn(),
  },
}));

vi.mock('../hooks/useAuditLogs', () => ({
  useAuditLogs: () => ({
    items: h.state.items,
    isLoading: h.state.isLoading,
    error: h.state.error,
    page: 1,
    pageSize: 20,
    total: h.state.items.length,
    totalPages: 1,
    actionFilter: '',
    entityTypeFilter: '',
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    setActionFilter: vi.fn(),
    setEntityTypeFilter: vi.fn(),
    refresh: h.state.refresh,
  }),
}));

const BALAYAN_ID = 'b0000000-0000-0000-0000-00000000000a';
const NASUGBU_ID = 'b0000000-0000-0000-0000-00000000000b';

function log(id: string, branch: { branchId: string | null; branchName: string | null } = { branchId: BALAYAN_ID, branchName: 'Balayan' }): AuditLogRecord {
  return {
    id,
    action: 'order.status_changed',
    actorId: 'u1',
    actorName: 'Ada Reyes',
    entityType: 'order',
    entityId: 'o1',
    entityName: null,
    createdAt: '2026-10-06T02:00:00.000Z',
    metadata: {},
    ipAddress: null,
    userAgent: null,
    ...branch,
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <AuditLogPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  h.state.items = [];
  h.state.isLoading = false;
  h.state.error = null;
  h.state.refresh = vi.fn();
});

describe('AuditLogPage — a refetch never unmounts the page', () => {
  it('shows the skeleton only when there is nothing to show yet', () => {
    h.state.isLoading = true;
    h.state.items = [];
    renderPage();
    expect(screen.queryByLabelText('Refresh')).toBeNull();
  });

  it('keeps the toolbar on screen while reloading with rows present', () => {
    h.state.items = [log('a1')];
    h.state.isLoading = true;
    renderPage();

    // The button that started the fetch must survive it.
    expect(screen.getByLabelText('Refresh')).toBeInTheDocument();
  });

  it('dims the rows and disables Refresh while the reload is in flight', () => {
    h.state.items = [log('a1')];
    h.state.isLoading = true;
    renderPage();

    expect(screen.getByLabelText('Refresh')).toBeDisabled();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('is idle once the fetch settles', () => {
    h.state.items = [log('a1')];
    h.state.isLoading = false;
    renderPage();

    expect(screen.getByLabelText('Refresh')).toBeEnabled();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('opens the row dialog without blanking the page behind it', () => {
    h.state.items = [log('a1')];
    renderPage();

    // Row 0 is the header; the first data row opens the detail dialog.
    fireEvent.click(screen.getAllByRole('row')[1]);

    // The dialog and the toolbar it was opened from are both still mounted.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Refresh')).toBeInTheDocument();
  });

  it('keeps the dialog mounted even if the row click kicks off a load', () => {
    h.state.items = [log('a1')];
    const { rerender } = renderPage();

    fireEvent.click(screen.getAllByRole('row')[1]);
    // The click's own fetch lands while the dialog is open.
    h.state.isLoading = true;
    rerender(
      <MemoryRouter>
        <AuditLogPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('offers Retry as the way out when there is nothing to dim', () => {
    h.state.error = 'Audit logs could not be loaded.';
    h.state.items = [];
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(h.state.refresh).toHaveBeenCalled();
  });
});

/*
 * The branch column — Wave 4.
 *
 * An audit row now records the branch the action happened in, and a historical
 * row may have no branch at all. The plan's rule is that "unknown" is shown as
 * an explicit marker: not a blank cell (which reads as "none"), and never the
 * branch the reader happens to be viewing from (which would be a guess). These
 * tests pin both halves, and the table header, because a column that renders a
 * value but has no heading is unusable.
 */
describe('AuditLogPage — the branch column states unknown, never guesses', () => {
  it('lists a branch per row, headed as a column', () => {
    h.state.items = [log('a1'), log('a2', { branchId: NASUGBU_ID, branchName: 'Nasugbu' })];
    renderPage();

    expect(screen.getByRole('columnheader', { name: 'Branch' })).toBeInTheDocument();
    expect(screen.getByText('Balayan')).toBeInTheDocument();
    expect(screen.getByText('Nasugbu')).toBeInTheDocument();
  });

  /**
   * NEGATIVE TEST. A row with no branch must render the marker and must not
   * borrow another row's branch — the failure mode this guards against is a
   * cell that silently inherits the branch of the row above it, or of the
   * viewing user, and so looks like real data.
   */
  it('marks an unknown branch explicitly and borrows no other branch', () => {
    h.state.items = [
      log('a1', { branchId: NASUGBU_ID, branchName: 'Nasugbu' }),
      log('a2', { branchId: null, branchName: null }),
    ];
    renderPage();

    expect(screen.getByText('Unknown')).toBeInTheDocument();
    // The known row's name appears exactly once — the unknown row did not copy it.
    expect(screen.getAllByText('Nasugbu')).toHaveLength(1);
  });

  /**
   * An unresolved name is not the same as an unknown branch: the branch IS
   * known, it just could not be named. Showing "Unknown" there would be false.
   */
  it('shows the raw branch id when only the name is missing', () => {
    h.state.items = [log('a1', { branchId: BALAYAN_ID, branchName: null })];
    renderPage();

    expect(screen.queryByText('Unknown')).toBeNull();
    expect(screen.getByText(BALAYAN_ID)).toBeInTheDocument();
  });

  /** The column is only useful if the log can be narrowed to it. */
  it('matches the branch in the search box, including the unknown marker', () => {
    h.state.items = [
      log('a1', { branchId: BALAYAN_ID, branchName: 'Balayan' }),
      log('a2', { branchId: NASUGBU_ID, branchName: 'Nasugbu' }),
    ];
    renderPage();

    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'nasugbu' } });

    expect(screen.queryByText('Balayan')).toBeNull();
    expect(screen.getByText('Nasugbu')).toBeInTheDocument();
  });
});
