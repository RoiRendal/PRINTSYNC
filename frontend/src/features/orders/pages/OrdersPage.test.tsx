import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OrdersPage from './OrdersPage';
import { makeOrder } from '../../../test/fixtures';

// The store is mocked so the test exercises the page's URL wiring without a
// backend. `setFilters` is the one call we assert on; everything else is a no-op.
const h = vi.hoisted(() => {
  const setFilters = vi.fn();
  const refreshOrder = vi.fn();
  /*
   * The rows the mocked store reports. Typed `unknown[]` rather than `Order[]`
   * on purpose: this callback is moved above the import statements, so a type it
   * named would have to survive the move.
   */
  const orders: unknown[] = [];
  /*
   * What the payments client answers. Held here rather than in the `vi.mock`
   * factory below so a test can decide what a recorded payment returns and what
   * the history holds — the factory cannot close over per-test values.
   */
  const paymentsList = vi.fn<() => Promise<unknown[]>>(() => Promise.resolve([]));
  const paymentsCreate = vi.fn<() => Promise<unknown>>(() => Promise.resolve({}));
  return { setFilters, refreshOrder, orders, paymentsList, paymentsCreate };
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
    deleteOrder: vi.fn(),
    refreshOrder: h.refreshOrder,
    setFilters: h.setFilters,
  }),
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
 * The Order Production Detail dialog loads the order's payments on mount. Stub
 * the client so reopening it in a test costs no network call.
 */
vi.mock('../api/orderPaymentsApi', () => ({
  orderPaymentsApi: {
    list: () => h.paymentsList(),
    create: () => h.paymentsCreate(),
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

  it('narrows to unpaid orders when the payment dropdown asks for them', () => {
    h.setFilters.mockClear();
    renderAt('/orders');
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by payment' }), { target: { value: 'unpaid' } });
    expect(h.setFilters).toHaveBeenLastCalledWith({ unpaid: true });
  });
});

/*
 * Cancel in the till navigates here carrying the order it was reworking. The
 * dialog is where that detour started, so the page has to put it back on screen
 * — and, just as importantly, NOT put it back when no order was named.
 */
describe('OrdersPage — reopening the order the till sent back', () => {
  beforeEach(() => {
    h.orders = [];
    h.refreshOrder.mockReset();
  });

  it('opens the order dialog for the order named in the router state', async () => {
    h.orders = [makeOrder({ id: 'ORD-0001' })];
    renderAt('/orders', { openOrderId: 'ORD-0001' });

    expect(
      await screen.findByRole('dialog', { name: 'Order Production Detail' }),
    ).toBeInTheDocument();
  });

  it('opens no dialog when the till sent no order back', () => {
    renderAt('/orders');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks the server for the order when the list no longer holds it', async () => {
    // The status filter can move a row out of the loaded page, so the store copy
    // is not guaranteed to be there — the page must fall back to a fetch.
    h.refreshOrder.mockResolvedValue(makeOrder({ id: 'ORD-0002' }));
    renderAt('/orders', { openOrderId: 'ORD-0002' });

    expect(
      await screen.findByRole('dialog', { name: 'Order Production Detail' }),
    ).toBeInTheDocument();
    expect(h.refreshOrder).toHaveBeenCalledWith('ORD-0002');
  });
});

/*
 * The figures move the moment the payment is recorded.
 *
 * `refreshOrder` updates the LIST's row, but the dialog renders from the page's
 * own `selectedOrder` copy. Without a write-back the store went fresh while the
 * dialog kept the pre-payment figures on screen, and the new balance only appeared
 * after closing and reopening it — the manager asked for exactly this fix.
 *
 * The assertions read the labelled row rather than a bare currency string:
 * "Total Value", "Total Paid" and "Balance Due" can carry the same figure, so a
 * loose `getByText('₱2300.00')` matches several elements and proves nothing about
 * which one moved.
 */
describe('OrdersPage — the dialog reflects a recorded payment immediately', () => {
  beforeEach(() => {
    h.orders = [];
    h.refreshOrder.mockReset();
    h.paymentsList.mockReset();
    h.paymentsCreate.mockReset();
    h.paymentsList.mockResolvedValue([]);
    h.paymentsCreate.mockResolvedValue({});
  });

  /** The value rendered on the row whose label is `label`. */
  function rowValue(label: string): string {
    const row = screen.getByText(label).closest('div');
    if (!row) throw new Error(`no row for ${label}`);
    return row.querySelector('span:last-child')?.textContent ?? '';
  }

  it('updates Total Paid and Balance Due without closing the dialog', async () => {
    h.orders = [makeOrder({ id: 'ORD-0001', isCustom: true, amount: 2300, totalPaid: 0, balanceDue: 2300 })];
    renderAt('/orders', { openOrderId: 'ORD-0001' });

    expect(await screen.findByRole('dialog', { name: 'Order Production Detail' })).toBeInTheDocument();
    // The dialog opens on the unpaid figures.
    expect(rowValue('Total Paid')).toBe('₱0.00');
    expect(rowValue('Balance Due')).toBe('₱2300.00');

    // The server's answer after the payment: ₱1,300 applied, ₱1,000 left.
    h.refreshOrder.mockResolvedValue(
      makeOrder({ id: 'ORD-0001', isCustom: true, amount: 2300, totalPaid: 1300, balanceDue: 1000 }),
    );

    fireEvent.change(screen.getByPlaceholderText('Amount tendered'), { target: { value: '1300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record Payment' }));

    // No close/reopen: the dialog stays up and its numbers move in place.
    await screen.findByText('₱1000.00');
    expect(rowValue('Total Paid')).toBe('₱1300.00');
    expect(rowValue('Balance Due')).toBe('₱1000.00');
    expect(screen.getByRole('dialog', { name: 'Order Production Detail' })).toBeInTheDocument();
    // Still open, and the field was cleared rather than left holding the tender.
    expect(screen.getByPlaceholderText('Amount tendered')).toHaveValue(null);
    expect(h.refreshOrder).toHaveBeenCalledWith('ORD-0001');
  });

  it('settles the dialog when the payment clears the balance', async () => {
    // Paying the last of it must also close the form, not just move the numbers:
    // a settled order has nothing left to record against.
    h.orders = [makeOrder({ id: 'ORD-0001', isCustom: true, amount: 2300, totalPaid: 1300, balanceDue: 1000 })];
    renderAt('/orders', { openOrderId: 'ORD-0001' });
    expect(await screen.findByRole('dialog', { name: 'Order Production Detail' })).toBeInTheDocument();

    h.refreshOrder.mockResolvedValue(
      makeOrder({ id: 'ORD-0001', isCustom: true, amount: 2300, totalPaid: 2300, balanceDue: 0 }),
    );

    fireEvent.change(screen.getByPlaceholderText('Amount tendered'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record Payment' }));

    expect(await screen.findByText('This order is paid in full.')).toBeInTheDocument();
    expect(rowValue('Balance Due')).toBe('₱0.00');
  });

  it('does not repaint a closed dialog when a stale refresh lands afterwards', async () => {
    /*
     * Not a regression test for the stale-figures bug — without the write-back
     * there is nothing to leak, so this passed before the fix too. It guards the
     * write-back's own safety, which is easy to lose in a refactor: the refresh
     * is a network round trip, so the dialog can be closed while it is in flight,
     * and the answer must not reopen it or paint its figures into whatever the
     * page shows next.
     */
    h.orders = [makeOrder({ id: 'ORD-0001', isCustom: true, amount: 2300, totalPaid: 0, balanceDue: 2300 })];
    renderAt('/orders', { openOrderId: 'ORD-0001' });
    expect(await screen.findByRole('dialog', { name: 'Order Production Detail' })).toBeInTheDocument();

    let release: (order: unknown) => void = () => {};
    h.refreshOrder.mockReturnValue(new Promise((resolve) => { release = resolve; }));

    fireEvent.change(screen.getByPlaceholderText('Amount tendered'), { target: { value: '1300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record Payment' }));

    // Close the dialog before the refresh comes back.
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    await vi.waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Order Production Detail' })).not.toBeInTheDocument();
    });

    // A late answer arrives for an order no longer on screen.
    release(makeOrder({ id: 'ORD-0001', isCustom: true, amount: 2300, totalPaid: 1300, balanceDue: 1000 }));

    expect(screen.queryByRole('dialog', { name: 'Order Production Detail' })).not.toBeInTheDocument();
    expect(screen.queryByText('₱1000.00')).not.toBeInTheDocument();
  });
});
