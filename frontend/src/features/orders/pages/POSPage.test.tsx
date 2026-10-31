import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import POSPage from './POSPage';
import { makeInventoryItem, makeOrder } from '../../../test/fixtures';
import type { InventoryItem } from '../../inventory/types';
import type { Order } from '../types';
import { paymentsApi, type PaymentTransaction } from '../api/paymentsApi';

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
  /** The order store, so a test can hand the till an order to rework. */
  const orders: Order[] = [];
  const updateOrder = vi.fn(async (id: string, order: Partial<Order>) => ({ ...order, id }) as Order);
  return { catalog, sharedPage, ensureCatalogLoaded, orders, updateOrder };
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
  useOrders: () => ({ orders: h.orders, addOrder: vi.fn(), updateOrder: h.updateOrder }),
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

/** The order's own screen, standing in for the real one. */
function OrderDetailMarker() {
  const { orderId } = useParams();
  return <h1>Order Detail {orderId}</h1>;
}

function renderTill(entry: string | { pathname: string; state?: unknown } = '/pos') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/pos" element={<POSPage />} />
        <Route path="/orders/:orderId" element={<OrderDetailMarker />} />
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
  h.orders.length = 0;
  h.updateOrder.mockClear();
  vi.mocked(paymentsApi.create).mockReset();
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

/*
 * The catalogue's shape, read from the URL and written back to it.
 *
 * The page owns the value the way the stock list and the design repository
 * own theirs, so what is pinned here is the URL half: an absent param means
 * the tiles, `?view=list` opens the rows, and a value that was never a view
 * falls back rather than blanking the shelf. The last test is the write —
 * because the picker is controlled by the URL, a choice that sticks IS the
 * param moving, and a picker wired to a dead callback could not pass it.
 */
describe('POSPage — the catalogue view', () => {
  const viewTrigger = () => screen.getByRole('button', { name: 'Catalog view' });

  it('opens on the tiles when the URL says nothing', () => {
    renderTill();

    expect(viewTrigger()).toHaveTextContent('Image View');
    expect(tiles()).toHaveLength(25);
  });

  it('opens on the rows when the URL asks for the list', () => {
    renderTill('/pos?view=list');

    expect(viewTrigger()).toHaveTextContent('List View');
    // The row is the add-to-cart affordance in this shape. The item name is a
    // heading in both shapes, so the row BUTTON is what says which one is on
    // screen.
    expect(screen.getByRole('button', { name: /Shelf Item 03/ })).toBeInTheDocument();
  });

  it('falls back to the tiles on a value that was never a view', () => {
    renderTill('/pos?view=gallery');

    expect(viewTrigger()).toHaveTextContent('Image View');
    expect(tiles()).toHaveLength(25);
  });

  it('writes the chosen shape, and the till follows it', () => {
    renderTill();

    fireEvent.click(viewTrigger());
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'List View' }));

    // The picker is controlled by the URL, so the rows on screen are the
    // proof the param moved — no probe needed.
    expect(viewTrigger()).toHaveTextContent('List View');
    expect(screen.getByRole('button', { name: /Shelf Item 03/ })).toBeInTheDocument();
  });
});

/*
 * Where a saved edit ends.
 *
 * The till is a detour from the order's own page, and an edit's success belongs
 * to the job rather than to the next customer — so the success panel's beat is
 * followed by the order, not by an empty cart. The second test is the guard on
 * that: the panel offers the job ticket, and leaving while it is open would take
 * the dialog the cashier just asked for with it.
 */
describe('POSPage — a saved edit returns to the order', () => {
  /** An order the till can rework, priced from the shelf fixture. */
  const editableOrder = (): Order =>
    makeOrder({
      id: 'ORD-9',
      customer: 'Ada Lovelace',
      isCustom: true,
      status: 'In Production',
      /*
       * A promise date, because since 2026-10-23 the till will not save a custom
       * order without one — the cart's button stays disabled. An order in
       * production written after that rule always has this field.
       */
      dueDate: '2026-10-30',
      updatedAt: '2026-10-20T00:00:00.000Z',
      lineItems: [
        { itemId: 'item-1', name: 'Shelf Item 01', quantity: 2, unitPrice: 100, lineDiscount: 0 },
      ],
    });

  /** Opens the till on the order and walks the two confirm clicks to a save. */
  async function saveEdit() {
    // The cart is hydrated from the order and offers the edit's own verb...
    fireEvent.click(await screen.findByRole('button', { name: 'Update Order' }));
    // ...and the checkout panel it opens says the same thing.
    fireEvent.click(await screen.findByRole('button', { name: 'Update Order' }));
    expect(await screen.findByText('Order Updated')).toBeInTheDocument();
  }

  /*
   * Both tests wait out the panel's real two-second beat, so they carry their
   * own timeout — without one, a regression would report "timed out" instead of
   * naming the assertion that broke.
   */
  it('returns to the edited order only when explicitly requested', async () => {
    h.orders.push(editableOrder());
    renderTill({ pathname: '/pos', state: { editOrderId: 'ORD-9', returnTo: '/orders/ORD-9' } });

    await saveEdit();

    fireEvent.click(screen.getAllByRole('button', { name: 'Back to order' })[0]!);

    // A confirmation, not a destination: the order the change belongs to is
    // where the work continues.
    expect(
      await screen.findByRole('heading', { name: 'Order Detail ORD-9' }, { timeout: 4000 }),
    ).toBeInTheDocument();
  }, 10_000);

  it('waits for the job ticket to be closed before leaving', async () => {
    h.orders.push(editableOrder());
    renderTill({ pathname: '/pos', state: { editOrderId: 'ORD-9', returnTo: '/orders/ORD-9' } });

    await saveEdit();

    // The cashier asks for paper before the panel's beat is up.
    fireEvent.click(screen.getByRole('button', { name: 'Print Order Summary' }));
    expect(await screen.findByRole('button', { name: 'New Order' })).toBeInTheDocument();

    // Past the beat and still at the till: leaving would take the dialog — and
    // the print just asked for — with it.
    await new Promise((resolve) => setTimeout(resolve, 2200));
    expect(screen.queryByRole('heading', { name: /Order Detail/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New Order' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Back to order' })[0]!);

    expect(
      await screen.findByRole('heading', { name: 'Order Detail ORD-9' }, { timeout: 2000 }),
    ).toBeInTheDocument();
  }, 10_000);
});

/*
 * The basket a sale was rung up from is spent once the sale is a record.
 *
 * This is the end-to-end half of the hook's own test: the till used to hand the
 * column back to a cart still holding the last customer's items, which the next
 * cashier could ring up a second time with one click.
 */
describe('POSPage — a completed sale empties the basket', () => {
  /** The sale the API answers with, priced from the shelf fixture. */
  const sale = (): PaymentTransaction => ({
    id: 'TRX-1',
    status: 'completed',
    customer: '',
    items: [{ itemId: 'item-1', name: 'Shelf Item 01', quantity: 1, unitPrice: 100, lineDiscount: 0 }],
    subtotal: 100,
    discount: 0,
    tax: 12,
    total: 112,
    paymentMethod: 'Cash',
    paymentAmount: 112,
    date: '2026-10-23T07:00:00.000Z',
  });

  it('leaves the till ready for the next customer, not holding the last sale', async () => {
    vi.mocked(paymentsApi.create).mockResolvedValueOnce(sale());

    renderTill();

    // Ring up one item and pay for it.
    fireEvent.click(screen.getByRole('button', { name: /Shelf Item 01/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Quick Pay' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm & Pay' }));

    expect(await screen.findByText('Transaction Successful')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Next sale' })[0]!);

    // The panel gives the column back to the cart — and that cart is empty, so
    // the next customer does not begin with the last one's items in it.
    expect(
      await screen.findByText('No items in cart.', {}, { timeout: 4000 }),
    ).toBeInTheDocument();
  }, 10_000);
});
