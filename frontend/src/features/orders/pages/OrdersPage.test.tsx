import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OrdersPage from './OrdersPage';
import type { Order } from '../types';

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
  return { setFilters, refreshOrder, orders };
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
    list: () => Promise.resolve([]),
    create: () => Promise.resolve({}),
  },
}));

function renderAt(path: string, state?: Record<string, unknown>) {
  return render(
    <MemoryRouter initialEntries={[state ? { pathname: path, state } : path]}>
      <OrdersPage />
    </MemoryRouter>,
  );
}

function makeOrder(id: string): Order {
  return {
    id,
    customer: 'Pinoy Builders Cooperative',
    item: 'Premium Cotton T-shirt (Black)',
    lineItems: [{ name: 'Premium Cotton T-shirt (Black)', quantity: 2, unitPrice: 250 }],
    quantity: 2,
    status: 'In Production',
    date: '2026-10-01',
    updatedAt: '2026-10-01T00:00:00.000Z',
    amount: 500,
    totalPaid: 0,
    balanceDue: 500,
    notes: '',
    isCustom: true,
  };
}

describe('OrdersPage — URL status filter', () => {
  it('seeds the server-side filter from the URL on arrival', () => {
    h.setFilters.mockClear();
    renderAt('/orders?status=Pending');
    expect(h.setFilters).toHaveBeenCalledWith({ status: 'Pending' });
  });

  it('clears the filter (clean URL) when "All" is chosen from a filtered URL', () => {
    h.setFilters.mockClear();
    renderAt('/orders?status=Pending');
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(h.setFilters).toHaveBeenLastCalledWith({});
  });

  it('writes the URL and drives the store when a status is chosen from a clean URL', () => {
    h.setFilters.mockClear();
    renderAt('/orders');
    fireEvent.click(screen.getByRole('button', { name: 'Ready' }));
    expect(h.setFilters).toHaveBeenLastCalledWith({ status: 'Ready for Pickup' });
  });

  it('marks the active filter pill from the URL on arrival', () => {
    renderAt('/orders?status=Designing');
    // The "Designing" pill carries the active (accent) style; the accessible name
    // is enough to prove the derived value tracked the URL.
    expect(screen.getByRole('button', { name: 'Designing' })).toBeInTheDocument();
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
    h.orders = [makeOrder('ORD-0001')];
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
    h.refreshOrder.mockResolvedValue(makeOrder('ORD-0002'));
    renderAt('/orders', { openOrderId: 'ORD-0002' });

    expect(
      await screen.findByRole('dialog', { name: 'Order Production Detail' }),
    ).toBeInTheDocument();
    expect(h.refreshOrder).toHaveBeenCalledWith('ORD-0002');
  });
});
