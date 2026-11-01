import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import OrdersPage from './OrdersPage';
import { ordersApi } from '../api/ordersApi';
import { makeOrder } from '../../../test/fixtures';

// The store is mocked so the test exercises the page's URL wiring without a
// backend. `setFilters` is the one call we assert on; everything else is a no-op.
const h = vi.hoisted(() => {
  const setFilters = vi.fn();
  const refreshOrder = vi.fn();
  const deleteOrder = vi.fn();
  const archiveOrder = vi.fn();
  const updateOrder = vi.fn();
  /*
   * The rows the mocked store reports. Typed `unknown[]` rather than `Order[]`
   * on purpose: this callback is moved above the import statements, so a type it
   * named would have to survive the move.
   */
  const orders: unknown[] = [];
  return { setFilters, refreshOrder, deleteOrder, archiveOrder, updateOrder, orders };
});

vi.mock('../../../app/stores/useOrderStore', () => ({
  useOrders: () => ({
    orders: h.orders,
    total: 0,
    page: 1,
    limit: 20,
    isLoading: false,
    error: null,
    refresh: vi.fn(),
    goToPage: vi.fn(),
    updateOrder: vi.fn(),
    deleteOrder: h.deleteOrder,
    archiveOrder: h.archiveOrder,
    refreshOrder: h.refreshOrder,
    setFilters: h.setFilters,
  }),
  /*
   * The calendar's reschedule path reads `updateOrder` off the store DIRECTLY
   * (`useOrderReschedule`), not through `useOrders()`, because it needs the one
   * action that emits the `orders` change event. Without this export the hook
   * receives `undefined` and the whole card fails to render — which is how these
   * tests failed the first time.
   */
  useOrderStore: (selector: (state: { updateOrder: unknown }) => unknown) =>
    selector({ updateOrder: h.updateOrder }),
}));

// `OrdersTable` reads business branding (logo, currency) from context. Stub the
// hook so the page renders without standing up the full branding provider — and
// its settings fetch — in a unit test.
vi.mock('../../../app/providers/BusinessBrandingProvider', () => ({
  useBusinessBranding: () => ({
    businessDisplayName: 'PrintSync',
    businessLogoUrl: '',
    currencySymbol: '₱',
    vatRate: 12,
    brandingError: null,
    setBusinessDisplayName: vi.fn(),
    uploadBusinessLogo: vi.fn(),
    setVatRate: vi.fn(),
    setCurrencySymbol: vi.fn(),
  }),
}));

/*
 * The calendar reads its own window from the API — a different question from the
 * store's page — so the page test stubs the call rather than letting it reach
 * `fetch`. Only the calendar branch touches it; the table's tests never do.
 */
vi.mock('../api/ordersApi', () => ({
  ordersApi: {
    calendar: vi.fn(),
    get: vi.fn(),
  },
}));

function renderAt(path: string, state?: Record<string, unknown>) {
  return render(
    <MemoryRouter initialEntries={[state ? { pathname: path, state } : path]}>
      <OrdersPage />
    </MemoryRouter>,
  );
}

/*
 * The status and payment filters are dropdowns in the table's toolbar (the
 * Audit Log's control, moved up from the pills that used to sit above the
 * card). What is pinned here is unchanged: the URL is the source of truth, the
 * store is driven from it, and the control reports it.
 */
describe('OrdersPage — URL status filter', () => {
  const statusFilter = () => screen.getByRole('combobox', { name: 'Filter by status' });

  it('seeds the server-side filter from the URL on arrival', () => {
    h.setFilters.mockClear();
    renderAt('/orders?status=Pending');
    expect(h.setFilters).toHaveBeenCalledWith({ status: 'Pending' });
  });

  it('clears the filter (clean URL) when "All statuses" is chosen from a filtered URL', () => {
    h.setFilters.mockClear();
    renderAt('/orders?status=Pending');
    fireEvent.change(statusFilter(), { target: { value: 'All' } });
    expect(h.setFilters).toHaveBeenLastCalledWith({});
  });

  it('writes the URL and drives the store when a status is chosen from a clean URL', () => {
    h.setFilters.mockClear();
    renderAt('/orders');
    fireEvent.change(statusFilter(), { target: { value: 'Ready for Pickup' } });
    expect(h.setFilters).toHaveBeenLastCalledWith({ status: 'Ready for Pickup' });
  });

  it('reports the active status from the URL on arrival', () => {
    renderAt('/orders?status=Designing');
    // The dropdown carries the derived value, so it shows whichever status the
    // URL names rather than always resting on "All statuses".
    expect(statusFilter()).toHaveValue('Designing');
  });

  it('clears combined URL filters in one action', () => {
    renderAt('/orders?status=Designing&unpaid=true&overdue=true&branch=all');
    fireEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));
    expect(screen.getByRole('combobox', { name: 'Filter by status' })).toHaveValue('All');
    expect(h.setFilters).toHaveBeenLastCalledWith({});
  });

  it('narrows to unpaid orders when the payment dropdown asks for them', () => {
    h.setFilters.mockClear();
    renderAt('/orders');
    fireEvent.click(screen.getByRole('button', { name: /More filters/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by payment' }), { target: { value: 'unpaid' } });
    expect(h.setFilters).toHaveBeenLastCalledWith({ unpaid: true });
  });
});

/*
 * The way to the record.
 *
 * The dialog is a quick look; the order's page is the record, and this button is
 * the only route between them. What travels with the navigation is the list's
 * own URL, so the page's "Back to Orders" can land on the filtered list the
 * reader was working in rather than on a bare `/orders`.
 */
describe('OrdersPage — See Full Details opens the order\'s own address', () => {
  /** Renders whatever the order route was handed, so its router state can be read. */
  function OrderPageProbe() {
    const location = useLocation();
    return <p>the order page {JSON.stringify(location.state)}</p>;
  }

  it('navigates to /orders/:id carrying the list URL', async () => {
    h.orders = [makeOrder({ id: 'ORD-0007', customer: 'Ana Reyes' })];
    render(
      <MemoryRouter initialEntries={['/orders?status=Pending']}>
        <Routes>
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/orders/:orderId" element={<OrderPageProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    // The row opens the quick look; the button under it is the way out.
    fireEvent.click(screen.getAllByRole('row')[1]);
    fireEvent.click(await screen.findByRole('button', { name: 'See Full Details' }));

    expect(await screen.findByText(/the order page/)).toHaveTextContent('/orders?status=Pending');
  });
});

/*
 * A calendar chip is a way in, like a table row.
 *
 * The Boss's ask (2026-10-24): pressing a chip opens the order's production page.
 * It covers three surfaces, because all three go through the same `onOpenEvent` —
 * the chip in a cell, a row inside a busy day's list ("+N more"), and a chip on the
 * undated rail.
 *
 * It used to open the quick-look dialog instead, after fetching the order, which
 * put a second way in that stopped where the page starts, made the grid do a
 * request per click, and gave the calendar a failure line of its own.
 */
describe('OrdersPage — a calendar chip opens the order\'s own page', () => {
  /** Renders whatever the order route was handed, so its router state can be read. */
  function OrderPageProbe() {
    const location = useLocation();
    return <p>the order page {JSON.stringify(location.state)}</p>;
  }

  /** One job as the window read projects it — only the columns a cell draws. */
  const job = (id: string, customer: string) => ({
    id,
    customer,
    status: 'In Production' as const,
    dueDate: '2026-10-22',
    date: '2026-10-01',
    amount: 1200,
    isCustom: true,
    updatedAt: '2026-10-24T05:00:00.000Z',
  });

  function renderCalendarWith(events: Array<ReturnType<typeof job>>) {
    vi.mocked(ordersApi.calendar).mockResolvedValue({
      from: '2026-09-27',
      to: '2026-11-07',
      anchor: 'due',
      events,
      undated: { count: 0, events: [] },
    });
    render(
      <MemoryRouter initialEntries={['/orders?layout=month&status=In%20Production&cursor=2026-10-22']}>
        <Routes>
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/orders/:orderId" element={<OrderPageProbe />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('navigates to /orders/:id carrying the calendar URL', async () => {
    renderCalendarWith([job('order-1', 'Acme Print Co')]);

    fireEvent.click(await screen.findByText('Acme Print Co'));

    // The grid's own URL travels with it, so "Back to Orders" returns to this grid.
    expect(await screen.findByText(/the order page/)).toHaveTextContent(
      '/orders?layout=month&status=In%20Production&cursor=2026-10-22',
    );
  });

  it('does the same from a busy day\'s list', async () => {
    // Four on one day: the cell draws three and a "+1 more", so the fourth is only
    // reachable through the dialog — which is why the Boss named it.
    renderCalendarWith([
      job('order-1', 'Acme Print Co'),
      job('order-2', 'Bayan Press'),
      job('order-3', 'Cebu Signs'),
      job('order-4', 'Davao Tees'),
    ]);

    // The overflow link's accessible name is its aria-label, not the "+1 more" it
    // draws — a screen reader is told what the button does, not what it saves.
    fireEvent.click(await screen.findByRole('button', { name: /Show all 4 orders/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Davao Tees'));

    expect(await screen.findByText(/the order page/)).toHaveTextContent('layout=month');
  });
});

/*
 * The archive flow, pinned at the page level.
 *
 * The square itself is covered in `OrdersTable.test.tsx`; what lives HERE is
 * the loop the page owns — snapshot, one row at a time, per-row failure
 * named — because that is the part a component test can only hand a mock to.
 * The store's `archiveOrder` is a single-row endpoint on purpose, and the
 * sentence that names what survived is the difference between a user who can
 * retry one job and a user who re-ticks everything and hopes.
 */
describe('OrdersPage — the archive square takes ticked jobs off the board', () => {
  beforeEach(() => {
    h.orders.length = 0;
    h.deleteOrder.mockReset();
    h.archiveOrder.mockReset();
  });

  it('archives the ticked orders through the store, and never through the delete writer', async () => {
    h.orders.push(makeOrder({ id: 'ORD-0001', customer: 'Ana Cruz' }));
    renderAt('/orders');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select order ORD-0001' }));
    fireEvent.click(screen.getByRole('button', { name: 'Archive 1 selected order' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Confirm Archive')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(h.archiveOrder).toHaveBeenCalledWith('ORD-0001'));
    expect(h.archiveOrder).toHaveBeenCalledTimes(1);
    // The two squares sit side by side in the toolbar; a click on one must
    // never reach the other's writer.
    expect(h.deleteOrder).not.toHaveBeenCalled();
  });

  it('names the orders that survived a failed archive, and still archives the rest', async () => {
    h.orders.push(makeOrder({ id: 'ORD-0001', customer: 'Ana Cruz' }));
    h.orders.push(makeOrder({ id: 'ORD-0002', customer: 'Ben Santos' }));
    // One row of the batch fails the way the API refuses it.
    h.archiveOrder.mockImplementation(async (id: string) => {
      if (id === 'ORD-0002') throw new Error('The order could not be archived.');
    });
    renderAt('/orders');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select order ORD-0001' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select order ORD-0002' }));
    fireEvent.click(screen.getByRole('button', { name: 'Archive 2 selected orders' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm' }));

    // The batch is not abandoned on one failure — the good row is archived —
    // and the survivor is named by customer, the way the dialog named it.
    await waitFor(() => expect(h.archiveOrder).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/1 of 2 orders could not be archived: Ben Santos\. The rest were taken off the list/)).toBeTruthy();
  });
});

/*
 * The calendar, pinned at the page level.
 *
 * What lives here rather than in the component test is the URL wiring: the
 * calendar is a SHAPE of the same list, so it is chosen and remembered the same
 * way the status filter is — in the query string, not in component state. The
 * grid's own behaviour (days, tones, paging) is covered in
 * `OrdersCalendar.test.tsx`.
 */
describe('OrdersPage — the calendar view', () => {
  const calendarAnswer = {
    from: '2026-09-27',
    to: '2026-11-07',
    anchor: 'due' as const,
    events: [],
    undated: { count: 0, events: [] },
  };

  /** Renders the current query string, so a URL write can be read back. */
  function UrlProbe() {
    const location = useLocation();
    return <p>the list is at {location.search}</p>;
  }

  it('draws the grid, not the table, when the URL asks for the calendar', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(calendarAnswer);
    renderAt('/orders?layout=month');

    expect(await screen.findByRole('button', { name: 'Orders view' })).toHaveTextContent('Month View');
    await waitFor(() => expect(document.querySelectorAll('[data-date]')).toHaveLength(42));
    // The table's own header must be gone — two ways of drawing one list on
    // screen at once would be a bug nobody could describe.
    expect(screen.queryByText('Order ID')).not.toBeInTheDocument();
  });

  it('leaves the table exactly as it was when the URL says nothing', () => {
    renderAt('/orders');

    expect(screen.getByText('Order ID')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-date]')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Orders view' })).toHaveTextContent('List View');
  });

  it('falls back to the table on a shape this board cannot draw', () => {
    // `image` is a real value of the shared vocabulary — the stock list's — and a
    // stale bookmark carrying it must land somewhere usable.
    renderAt('/orders?layout=image');

    expect(screen.getByText('Order ID')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-date]')).toHaveLength(0);
  });

  it('writes the chosen shape into the URL', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(calendarAnswer);
    render(
      <MemoryRouter initialEntries={['/orders']}>
        <OrdersPage />
        <UrlProbe />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Orders view' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Month View' }));

    // The URL is the one source of truth for what the board is drawn as, so the
    // probe is the proof — not the component's own state.
    expect(await screen.findByText(/the list is at/)).toHaveTextContent('layout=month');
  });
});

/*
 * P2's two new axes, pinned where they live: the URL.
 *
 * The week is another SHAPE of the same list and the anchor is another FILTER on
 * it, so both are query parameters rather than component state — a link to "the
 * week of the 18th, by order date" has to survive being sent to someone.
 */
describe('OrdersPage — the week and the anchor', () => {
  const calendarAnswer = {
    from: '2026-10-18',
    to: '2026-10-24',
    anchor: 'due' as const,
    events: [],
    undated: { count: 0, events: [] },
  };

  function UrlProbe() {
    const location = useLocation();
    return <p>the list is at {location.search}</p>;
  }

  it('draws seven days when the URL asks for the week', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(calendarAnswer);
    renderAt('/orders?layout=week');

    expect(await screen.findByRole('button', { name: 'Orders view' })).toHaveTextContent('Week View');
    await waitFor(() => expect(document.querySelectorAll('[data-date]')).toHaveLength(7));
  });

  it('plots by the order date when the URL says so', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue({ ...calendarAnswer, anchor: 'created' });
    renderAt('/orders?layout=month&anchor=created');

    await waitFor(() => expect(ordersApi.calendar).toHaveBeenCalled());
    expect(ordersApi.calendar).toHaveBeenCalledWith(expect.objectContaining({ anchor: 'created' }));
    expect(screen.getByRole('button', { name: 'Place orders by' })).toHaveTextContent('By order date');
  });

  it('writes the anchor into the URL when it is changed', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(calendarAnswer);
    render(
      <MemoryRouter initialEntries={['/orders?layout=month']}>
        <OrdersPage />
        <UrlProbe />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Place orders by' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'By order date' }));

    expect(await screen.findByText(/the list is at/)).toHaveTextContent('anchor=created');
  });
});
