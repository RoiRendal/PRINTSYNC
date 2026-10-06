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

function log(id: string): AuditLogRecord {
  return {
    id,
    action: 'order.status_changed',
    actorId: 'u1',
    actorName: 'Ada Reyes',
    entityType: 'order',
    entityId: 'o1',
    createdAt: '2026-10-06T02:00:00.000Z',
    metadata: {},
  } as AuditLogRecord;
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
