import { describe, it, expect, vi } from 'vitest';
import { cloneElement, type ReactElement } from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import DashboardPage from './DashboardPage';
import type { OrdersSummary } from '../../orders/types';

const hook = vi.hoisted(() => ({ useOrdersSummary: vi.fn() }));

vi.mock('../../orders/hooks/useOrdersSummary', () => ({
  useOrdersSummary: hook.useOrdersSummary,
}));

/*
 * jsdom has no layout, so `ResponsiveContainer` measures 0×0 and recharts prints
 * a "width(-1) and height(-1)" warning on every render — the same mock the
 * analytics tests carry. Handing the chart a fixed size keeps the assertions
 * below about the cards' *content*.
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

const SUMMARY: OrdersSummary = {
  total: 73,
  open: 14,
  byStatus: [
    { status: 'Pending', count: 3 },
    { status: 'Designing', count: 0 },
    { status: 'In Production', count: 4 },
    { status: 'Ready for Pickup', count: 5 },
    { status: 'Completed', count: 40 },
    { status: 'Delivered', count: 19 },
  ],
  lowStock: 5,
  totalStock: 148,
  totalValue: 52340.5,
  unpaidCount: 7,
  totalReceivable: 4125.5,
  intake14: Array.from({ length: 14 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 9, 12, 0, 0, 0));
    day.setUTCDate(day.getUTCDate() - (13 - index));
    return { date: day.toISOString().slice(0, 10), count: index };
  }),
};

interface StateShape {
  summary: OrdersSummary | null;
  error: string | null;
  isLoading: boolean;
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

function renderPage() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

const hrefFor = (name: RegExp) => screen.getByRole('link', { name }).getAttribute('href') ?? '';

describe('DashboardPage — the Workspace', () => {
  it('links every work-waiting queue to its filtered list', () => {
    setState({ summary: SUMMARY });
    renderPage();

    expect(hrefFor(/pending/i)).toBe('/orders?status=Pending');
    expect(hrefFor(/designing/i)).toBe('/orders?status=Designing');
    expect(hrefFor(/in production/i)).toContain('status=In');
    expect(hrefFor(/ready for pickup/i)).toContain('status=Ready');
  });

  it('shows the counts from the summary, zero-filling an empty status', () => {
    setState({ summary: SUMMARY });
    renderPage();

    expect(screen.getByRole('link', { name: /pending/i })).toHaveTextContent('3');
    // Designing has no orders — the card still renders a 0, it does not vanish.
    expect(screen.getByRole('link', { name: /designing/i })).toHaveTextContent('0');
  });

  it("shows Inventory's three figures in the stock row, with Low Stock linked", () => {
    setState({ summary: SUMMARY });
    renderPage();

    expect(screen.getByText('Total Stock')).toBeInTheDocument();
    expect(screen.getByText('148')).toBeInTheDocument();
    expect(screen.getByText('Stock Value')).toBeInTheDocument();
    expect(screen.getByText('₱52340.50')).toBeInTheDocument();

    // The low-stock figure appears exactly once on the page — the queue row no
    // longer carries a second copy — and it still opens the filtered list.
    expect(screen.getAllByRole('link', { name: /low stock/i })).toHaveLength(1);
    expect(hrefFor(/low stock/i)).toBe('/inventory?lowStock=1');
    expect(screen.getByRole('link', { name: /low stock/i })).toHaveTextContent('5');
  });

  it('shows the unpaid figures in the money-and-stock row, both linked to the unpaid list', () => {
    setState({ summary: SUMMARY });
    renderPage();

    expect(screen.getByText('Unpaid orders')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('Receivables')).toBeInTheDocument();
    expect(screen.getByText('₱4125.50')).toBeInTheDocument();

    // Both tiles open the same board list, which is the list both figures are
    // counted from — a number the reader cannot walk behind is a number they
    // cannot trust.
    expect(hrefFor(/unpaid orders/i)).toBe('/orders?unpaid=true');
    expect(hrefFor(/receivables/i)).toBe('/orders?unpaid=true');
  });

  it('renders both charts from the summary payload, with no dated money anywhere', () => {
    setState({ summary: SUMMARY });
    renderPage();

    expect(screen.getByText('Order intake')).toBeInTheDocument();
    expect(screen.getByText('Orders by status')).toBeInTheDocument();
    // Every phase appears — the zero-filled statuses must not vanish from the
    // axis, or "no bar" would read as "no such phase".
    expect(screen.getByText('Designing')).toBeInTheDocument();

    // The page's money figures are snapshots. A dated revenue figure belongs to
    // Analytics, and its absence here is the rule, not an oversight.
    expect(screen.queryByText(/revenue/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/sales/i)).not.toBeInTheDocument();
  });

  it('counts unpaid orders as work waiting in the all-clear note', () => {
    setState({
      summary: {
        ...SUMMARY,
        unpaidCount: 3,
        lowStock: 0,
        byStatus: SUMMARY.byStatus.map((entry) => ({ ...entry, count: 0 })),
      },
    });
    renderPage();

    // The queues are clear but three orders are owed money — the note must not
    // claim the shop has nothing to do.
    expect(screen.queryByText(/nothing is waiting/i)).not.toBeInTheDocument();
  });

  it('shows a loading state on first load, before any count exists', () => {
    setState({ summary: null, isLoading: true });
    renderPage();

    // The Workspace's placeholder is a row of figure boxes, not a spinner and
    // not a card grid — and still not five real tiles, because a screen of zeros
    // would look like a quiet morning.
    expect(screen.getByRole('status', { name: /loading figures/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /pending/i })).not.toBeInTheDocument();
  });

  it('says so on failure and renders no zero cards', () => {
    setState({ summary: null, error: 'The workspace counts could not be loaded.' });
    renderPage();

    expect(screen.getByText(/workspace unavailable/i)).toBeInTheDocument();
    expect(screen.getByText(/could not be loaded/i)).toBeInTheDocument();
    // Crucially, no tiles: a screen of zeros would look like a quiet morning.
    expect(screen.queryByRole('link', { name: /pending/i })).not.toBeInTheDocument();
  });

  it('notes when nothing is waiting', () => {
    setState({
      summary: {
        ...SUMMARY,
        unpaidCount: 0,
        lowStock: 0,
        byStatus: SUMMARY.byStatus.map((entry) => ({ ...entry, count: 0 })),
      },
    });
    renderPage();

    expect(screen.getByText(/nothing is waiting/i)).toBeInTheDocument();
  });
});
