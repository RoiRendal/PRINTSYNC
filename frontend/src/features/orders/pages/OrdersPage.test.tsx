import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OrdersPage from './OrdersPage';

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
