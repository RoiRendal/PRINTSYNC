import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cloneElement, type ReactElement } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import DashboardPage from './DashboardPage';
import type { OrdersSummary } from '../../orders/types';

const hook = vi.hoisted(() => ({ useOrdersSummary: vi.fn() }));
/*
 * The branch picker's two dependencies. `useBranches` is mocked because it fires a
 * request on mount and jsdom has no server; `useAuth` because the selector's
 * presence is a permission question and the test has to be able to answer it both
 * ways.
 */
const branchesHook = vi.hoisted(() => ({ useBranches: vi.fn() }));
const authHook = vi.hoisted(() => ({ useAuth: vi.fn() }));

vi.mock('../../../shared/hooks/useBranches', () => ({ useBranches: branchesHook.useBranches }));
vi.mock('../../../app/stores/useAuthStore', () => ({ useAuth: authHook.useAuth }));
/*
 * Hoisted to ONE object on purpose: `useBusinessBranding` is read by the page on
 * every render, and a mock that built a fresh object per call would hand React a
 * new context value each time. The calendar learned this the expensive way with
 * 42 day cells; here it is one call, but the shape is the same and the fix is one
 * line.
 */
const branding = vi.hoisted(() => ({
  useBusinessBranding: vi.fn(() => ({ currencySymbol: '₱' })),
}));

vi.mock('../../orders/hooks/useOrdersSummary', () => ({
  useOrdersSummary: hook.useOrdersSummary,
}));

vi.mock('../../../app/providers/BusinessBrandingProvider', () => ({
  useBusinessBranding: branding.useBusinessBranding,
}));

/*
 * jsdom has no layout, so `ResponsiveContainer` measures 0×0 and recharts prints
 * a "width(-1) and height(-1)" warning on every render — the same mock the
 * analytics tests carry. Handing the chart a fixed size keeps the assertions
 * about the cards' *content*.
 */
vi.mock('recharts', async (importOriginal) => {
  const original = await importOriginal<typeof import('recharts')>();
  return {
    ...original,
    ResponsiveContainer: ({ children }: { children: ReactElement<{ width?: number; height?: number }> }) => (
      <div style={{ width: 800, height: 240 }}>{cloneElement(children, { width: 800, height: 240 })}</div>
    ),
  };
});

/**
 * A summary with one job of every shape the page has to draw: a late one with a
 * balance, an undated one already settled, and three low shelves — one of them
 * empty, so the card's out-of-stock treatment is on screen too.
 *
 * `intake14` ends on 2026-10-24, which is how the page learns the shop's today —
 * so `order-late` (due the 22nd) is exactly two days late.
 */
const SUMMARY: OrdersSummary = {
  total: 73,
  open: 14,
  byStatus: [
    { status: 'Pending', count: 3 },
    { status: 'Designing', count: 0 },
    { status: 'In Production', count: 4 },
    { status: 'Ready for Pickup', count: 5 },
    { status: 'Completed', count: 40 },
    { status: 'Delivered', count: 21 },
  ],
  lowStock: 3,
  totalStock: 148,
  totalValue: 52340.5,
  unpaidCount: 7,
  totalReceivable: 4125.5,
  intake14: Array.from({ length: 14 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 9, 24, 0, 0, 0));
    day.setUTCDate(day.getUTCDate() - (13 - index));
    return { date: day.toISOString().slice(0, 10), count: index };
  }),
  dueToday: 3,
  overdue: 2,
  collectedToday: 8450,
  worklist: [
    {
      id: 'order-late',
      customer: 'Maria Santos',
      status: 'In Production',
      dueDate: '2026-10-22',
      amount: 1850,
      paid: 1000,
      isCustom: true,
      branchName: 'Balayan',
    },
    {
      id: 'order-undated',
      customer: 'Batch 2026 Alumni',
      status: 'Pending',
      dueDate: null,
      amount: 4000,
      paid: 4000,
      isCustom: false,
      branchName: 'Nasugbu',
    },
  ],
  lowStockItems: [
    { id: 'item-1', name: 'Sublimation Paper A4', stock: 0, reorderLevel: 5, branchName: 'Balayan' },
    { id: 'item-2', name: 'White Tee — Large', stock: 2, reorderLevel: 12, branchName: 'Balayan' },
    { id: 'item-3', name: 'Vinyl Roll — Gloss', stock: 4, reorderLevel: 10, branchName: 'Nasugbu' },
  ],
  asOf: '2026-10-24T14:03:00',
};

interface StateShape {
  summary: OrdersSummary | null;
  error: string | null;
  isLoading: boolean;
  refresh: () => void;
}

function setState(state: Partial<StateShape>) {
  hook.useOrdersSummary.mockReturnValue({
    summary: null,
    error: null,
    isLoading: false,
    refresh: vi.fn(),
    ...state,
  });
}

/**
 * Render the page and let React finish committing.
 *
 * `act(async () => {})` after `render` is not decoration. Every assertion below
 * is a synchronous `getBy*`, and under a loaded worker the commit can land
 * AFTER `render()` returns — React 19 time-slices — so the first assertion ran
 * against an empty container. It failed roughly one full-suite run in three and
 * never on its own, which is the signature of a race rather than a regression.
 */
async function renderPage(path = '/dashboard') {
  const result = render(
    <MemoryRouter initialEntries={[path]}>
      <DashboardPage />
    </MemoryRouter>,
  );
  await act(async () => {});
  return result;
}

/** The link a tile points at. */
const hrefFor = (name: RegExp) => screen.getByRole('link', { name }).getAttribute('href') ?? '';

beforeEach(() => {
  branding.useBusinessBranding.mockReturnValue({ currencySymbol: '₱' });
  branchesHook.useBranches.mockReturnValue({
    branches: [
      { id: 'branch-balayan', code: 'BAL', name: 'Balayan' },
      { id: 'branch-nasugbu', code: 'NAS', name: 'Nasugbu' },
    ],
    isLoading: false,
    error: null,
  });
  // Staff by default: no branch picker, which is the common case.
  authHook.useAuth.mockReturnValue({
    currentUser: { branchId: 'branch-balayan', canViewAllBranches: false },
  });
});

/** Head office — the account that may look across shops. */
function asHeadOffice(): void {
  authHook.useAuth.mockReturnValue({
    currentUser: { branchId: 'branch-balayan', canViewAllBranches: true },
  });
}

describe('DashboardPage — the Workspace', () => {
  it('dates the page from the payload, and says when the figures were read', async () => {
    setState({ summary: SUMMARY });
    await renderPage();

    // The day comes from `intake14`'s last entry — the server's own "today", not
    // the browser's — and is spelled out because the weekday is what a promise is
    // made in.
    expect(screen.getByText('Saturday, 24 October 2026')).toBeInTheDocument();
    expect(screen.getByText('Updated 14:03')).toBeInTheDocument();
  });

  it('refreshes on demand', async () => {
    const refresh = vi.fn();
    setState({ summary: SUMMARY, refresh });
    await renderPage();

    await userEvent.click(screen.getByRole('button', { name: /refresh/i }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('points each of the four tiles at the filter that reproduces its count', async () => {
    setState({ summary: SUMMARY });
    await renderPage();

    expect(hrefFor(/due today/i)).toBe('/orders?due=today');
    expect(hrefFor(/overdue/i)).toBe('/orders?overdue=true');
    expect(hrefFor(/ready for pickup/i)).toContain('status=Ready');
    expect(hrefFor(/open jobs/i)).toBe('/orders?open=true');
  });

  it('shows the four counts, formatted', async () => {
    setState({ summary: { ...SUMMARY, open: 1234 } });
    await renderPage();

    expect(screen.getByRole('link', { name: /due today/i })).toHaveTextContent('3');
    expect(screen.getByRole('link', { name: /overdue/i })).toHaveTextContent('2');
    expect(screen.getByRole('link', { name: /ready for pickup/i })).toHaveTextContent('5');
    // Grouped, so a four-digit figure stays readable.
    expect(screen.getByRole('link', { name: /open jobs/i })).toHaveTextContent('1,234');
  });

  it('lists the jobs to act on, in the order the payload gave them', async () => {
    setState({ summary: SUMMARY });
    await renderPage();

    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    // The server sorts late → today → soonest → undated; the page must not re-sort.
    expect(within(rows[0]!).getByText('Maria Santos')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Batch 2026 Alumni')).toBeInTheDocument();
  });

  it('says how late a row is, and leaves an undated job undated', async () => {
    setState({ summary: SUMMARY });
    await renderPage();

    const [late, undated] = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    // Two days before the payload's own today.
    expect(within(late!).getByText(/2d late/)).toBeInTheDocument();
    // A job that predates the due-date rule says so rather than showing a blank.
    expect(within(undated!).getByText('No due date')).toBeInTheDocument();
  });

  it('shows the balance owed, and an em dash when nothing is', async () => {
    setState({ summary: SUMMARY });
    await renderPage();

    const [late, settled] = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    // 1850 - 1000, formatted without a symbol: the column header names it.
    expect(within(late!).getByText('850.00')).toBeInTheDocument();
    expect(within(settled!).getByText('—')).toBeInTheDocument();
  });

  it('opens the order from a row, and remembers where it came from', async () => {
    setState({ summary: SUMMARY });
    await renderPage();

    const link = screen.getByRole('link', { name: 'Maria Santos' });
    expect(link).toHaveAttribute('href', '/orders/order-late');
  });

  it('says the board is clear instead of drawing an empty table', async () => {
    setState({ summary: { ...SUMMARY, worklist: [] } });
    await renderPage();

    expect(screen.getByText(/board is clear/i)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('reports the day’s takings and what is still owed', async () => {
    setState({ summary: SUMMARY });
    await renderPage();

    expect(screen.getByText('₱8,450.00')).toBeInTheDocument();
    // The owed figure is the one that has a list behind it.
    expect(screen.getByRole('link', { name: /4,125\.50 owed/i })).toHaveAttribute(
      'href',
      '/orders?unpaid=true',
    );
    expect(screen.getByText(/7 orders/)).toBeInTheDocument();
  });

  it('names every shelf that is running out, with nothing held back', async () => {
    setState({ summary: SUMMARY });
    await renderPage();

    // All three, not the first few and a summary of the rest: the card scrolls
    // instead, so there is no tail to hide behind a "+N more".
    expect(screen.getByText('Sublimation Paper A4')).toBeInTheDocument();
    expect(screen.getByText('White Tee — Large')).toBeInTheDocument();
    expect(screen.getByText('Vinyl Roll — Gloss')).toBeInTheDocument();
    // An empty shelf reads 0 / reorder, and `stockFigureClass` paints it red —
    // the one state that cannot be sold at all.
    expect(screen.getByText('0 / 5')).toBeInTheDocument();
    expect(screen.getByText('2 / 12')).toBeInTheDocument();
    expect(screen.queryByText(/\+\d+ more/)).not.toBeInTheDocument();
  });

  it('keeps the two stock totals as a caption, not as tiles', async () => {
    setState({ summary: SUMMARY });
    await renderPage();

    expect(screen.getByText(/148 units on hand/)).toBeInTheDocument();
    expect(screen.getByText(/52,340\.50 valuation/)).toBeInTheDocument();
    // They used to be two of five money-and-stock tiles. The figure survives; the
    // headline does not.
    expect(screen.queryByText('Total Stock')).not.toBeInTheDocument();
    expect(screen.queryByText('Stock Value')).not.toBeInTheDocument();
  });

  it('draws the intake chart and no status chart', async () => {
    setState({ summary: SUMMARY });
    await renderPage();

    expect(screen.getByText('Order intake')).toBeInTheDocument();
    // The status chart printed four of the four queue tiles' numbers again; the
    // tiles carry those now, and the chart is gone.
    expect(screen.queryByText('Orders by status')).not.toBeInTheDocument();
    // Money with a date range still belongs to Analytics.
    expect(screen.queryByText(/revenue/i)).not.toBeInTheDocument();
  });

  it('shows a loading state on first load, before any count exists', async () => {
    setState({ summary: null, isLoading: true });
    await renderPage();

    expect(screen.getByRole('status', { name: /loading figures/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /due today/i })).not.toBeInTheDocument();
  });

  it('says so on failure and renders no zero cards', async () => {
    setState({ summary: null, error: 'The workspace counts could not be loaded.' });
    await renderPage();

    expect(screen.getByText(/workspace unavailable/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /due today/i })).not.toBeInTheDocument();
  });

  it('keeps the last good counts on screen when a background reload fails', async () => {
    setState({ summary: SUMMARY, error: 'The network is down.' });
    await renderPage();

    // The figures stay, and the page says they may be behind — it does not blank.
    expect(screen.getByText(/showing the last known counts/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /overdue/i })).toHaveTextContent('2');
  });

  /*
   * The branch scope. A single-branch account is the common case and gets no
   * picker; head office does, and when it chooses "All branches" every door the
   * page opens has to carry that choice — a tile that counted two shops and opened
   * one is the defect this page exists to prevent.
   */
  it('gives a single-branch account no branch picker', async () => {
    setState({ summary: SUMMARY });
    await renderPage();

    expect(screen.queryByRole('button', { name: /branch to report on/i })).not.toBeInTheDocument();
    // And the worklist has no Shop column, because every row would say the same.
    expect(screen.queryByRole('columnheader', { name: 'Shop' })).not.toBeInTheDocument();
  });

  it('gives head office a branch picker', async () => {
    asHeadOffice();
    setState({ summary: SUMMARY });
    await renderPage();

    expect(screen.getByRole('button', { name: /branch to report on/i })).toBeInTheDocument();
  });

  it('carries the scope into every tile link', async () => {
    asHeadOffice();
    setState({ summary: SUMMARY });
    await renderPage('/dashboard?branch=all');

    expect(hrefFor(/due today/i)).toBe('/orders?due=today&branch=all');
    expect(hrefFor(/overdue/i)).toBe('/orders?overdue=true&branch=all');
    expect(hrefFor(/ready for pickup/i)).toContain('branch=all');
    expect(hrefFor(/open jobs/i)).toBe('/orders?open=true&branch=all');
    // The order page's back link must return here, scope and all.
    expect(screen.getByRole('link', { name: 'Maria Santos' })).toHaveAttribute(
      'href',
      '/orders/order-late?branch=all',
    );
  });

  it('names the shop on every row once the scope is combined', async () => {
    asHeadOffice();
    setState({ summary: SUMMARY });
    await renderPage('/dashboard?branch=all');

    expect(screen.getByRole('columnheader', { name: 'Shop' })).toBeInTheDocument();
    // Both shops appear, from the payload's own `branchName`.
    expect(screen.getAllByText('Balayan').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Nasugbu').length).toBeGreaterThan(0);
    // The stock card names its shop on every row, and no longer summarises a tail
    // it used to withhold — it draws the whole list in a fixed-height box.
    expect(screen.queryByText(/\+\d+ more/)).not.toBeInTheDocument();
  });

  it('asks the server for the scope it is showing', async () => {
    asHeadOffice();
    setState({ summary: SUMMARY });
    await renderPage('/dashboard?branch=all');

    expect(hook.useOrdersSummary).toHaveBeenCalledWith('all');
  });
});
