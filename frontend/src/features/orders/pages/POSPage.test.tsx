import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import POSPage from './POSPage';
import { makeInventoryItem } from '../../../test/fixtures';
import type { InventoryItem } from '../../inventory/types';

/*
 * What the till's grid is allowed to show: EVERY stock item, not the page the
 * Inventory table happens to be parked on.
 *
 * The till used to read the shared inventory store, which is deliberately
 * page-scoped — paging the table rewrites its `items`. The symptom in the bug
 * report was the catalogue mirroring the table: twenty rows on page one, two
 * on page two. The till now keeps its own whole-catalogue read
 * (`useCatalogStore`), and this file pins that wiring. The two sources are
 * made disjoint on purpose: the shared store answers with two rows that are
 * NOT on the shelf, so a rendered set always identifies which store it came
 * from — the regression cannot pass by rendering an intersection.
 */

const h = vi.hoisted(() => {
  const catalog = {
    items: [] as InventoryItem[],
    isLoading: false,
    error: null as string | null,
  };
  /** What the shared inventory store answers with: page two of the table. */
  const sharedPage: InventoryItem[] = [];
  const ensureCatalogLoaded = vi.fn<() => Promise<void>>(() => Promise.resolve());
  return { catalog, sharedPage, ensureCatalogLoaded };
});

vi.mock('../../../app/stores/useCatalogStore', () => ({
  useCatalog: () => ({
    items: h.catalog.items,
    isLoading: h.catalog.isLoading,
    error: h.catalog.error,
    refresh: vi.fn(),
    ensureLoaded: () => h.ensureCatalogLoaded(),
  }),
}));

vi.mock('../../../app/stores/useInventoryStore', () => ({
  // The source the till used to read. If the page regresses to it, the grid
  // below renders these two rows and nothing else.
  useInventory: () => ({ items: h.sharedPage }),
}));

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

vi.mock('../../../app/stores/useAuthStore', () => ({
  useAuthStore: (selector: (state: { currentUser: { email: string } | null }) => unknown) =>
    selector({ currentUser: { email: 'cashier@printsync.test' } }),
}));

vi.mock('../../../app/stores/useDesignStore', () => ({
  useDesigns: () => ({ designs: [] }),
}));

vi.mock('../../../app/stores/useCustomerStore', () => ({
  useCustomers: () => ({ customers: [] }),
}));

vi.mock('../../../app/stores/useOrderStore', () => ({
  useOrders: () => ({ orders: [], addOrder: vi.fn(), updateOrder: vi.fn() }),
}));

vi.mock('../../../app/stores/usePaymentStore', () => ({
  usePayments: () => ({
    transactions: [],
    error: null,
    ensureLoaded: vi.fn(),
    voidTransaction: vi.fn(),
    deleteTransaction: vi.fn(),
    archiveTransaction: vi.fn(),
    prependTransaction: vi.fn(),
  }),
}));

vi.mock('../api/paymentsApi', () => ({
  paymentsApi: {
    create: vi.fn(),
    findByIdempotencyKey: vi.fn(),
  },
}));

/** The whole shelf: twenty-five items, the count that spans two table pages. */
function shelf(count: number): InventoryItem[] {
  return Array.from({ length: count }, (_, index) =>
    makeInventoryItem({
      id: `item-${index + 1}`,
      sku: `SKU-${index + 1}`,
      name: `Shelf Item ${String(index + 1).padStart(2, '0')}`,
      category: 'Paper',
      stock: 10,
      price: 100,
    }),
  );
}

/** Page two of the Inventory table, as the bug report describes it. */
const PAGE_TWO: InventoryItem[] = [
  makeInventoryItem({ id: 'page-two-left', name: 'Page Two Left' }),
  makeInventoryItem({ id: 'page-two-right', name: 'Page Two Right' }),
];

function renderTill() {
  return render(
    <MemoryRouter initialEntries={['/pos']}>
      <Routes>
        <Route path="/pos" element={<POSPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Every tile on the grid — the product names are the grid's own headings. */
const tiles = () => screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent);

beforeEach(() => {
  h.catalog.items = shelf(25);
  h.catalog.isLoading = false;
  h.catalog.error = null;
  h.sharedPage = PAGE_TWO;
  h.ensureCatalogLoaded.mockClear();
});

describe('POSPage — the catalogue shows the whole shelf', () => {
  it('renders every item the till read, not the table page the shared store holds', () => {
    renderTill();

    // All twenty-five, including the ones no table page was showing.
    expect(tiles()).toHaveLength(25);
    expect(screen.getByText('Shelf Item 03')).toBeInTheDocument();
    expect(screen.getByText('Shelf Item 25')).toBeInTheDocument();
  });

  it('renders nothing that only exists on the shared store’s current page', () => {
    renderTill();

    // The two rows the Inventory table was parked on. Their absence is what
    // proves the grid reads the catalogue store and not the paged one.
    expect(screen.queryByText('Page Two Left')).not.toBeInTheDocument();
    expect(screen.queryByText('Page Two Right')).not.toBeInTheDocument();
  });

  it('loads its own catalogue when the till opens', () => {
    renderTill();

    expect(h.ensureCatalogLoaded).toHaveBeenCalledTimes(1);
  });

  it('shows the loading form, not the empty state, while the first read is in flight', () => {
    h.catalog.items = [];
    h.catalog.isLoading = true;

    renderTill();

    expect(screen.getByRole('status', { name: 'Loading catalog items' })).toBeInTheDocument();
    expect(screen.queryByText('No catalog items found')).not.toBeInTheDocument();
  });

  it('says so, with a retry, when the catalogue read fails', () => {
    h.catalog.items = [];
    h.catalog.error = 'The stock catalogue could not be loaded.';

    renderTill();

    expect(screen.getByText('The stock catalogue could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
