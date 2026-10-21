import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useArchivedRecords } from './useArchivedRecords';
import { makeInventoryItem } from '../../../test/fixtures';
import type { PaymentTransaction } from '../api/paymentsApi';

/*
 * The archive's line enrichment, pinned at the hook level.
 *
 * `useArchivedRecords` reads the whole shelf (changed 2026-10-21) and maps each
 * archived receipt's lines back onto their catalogue row through
 * `mapPaymentTransaction`. The read used to be `useInventory().items` — the
 * Inventory table's page — so a receipt for an item on page two fell into the
 * fallback branch: the recorded unit price, a synthesised sku, no image or
 * category. The archive then carried a different copy of the same receipt than
 * the live list did, depending on where the table was paged.
 *
 * The table's own store stays mocked here as a decoy with a deliberately wrong
 * price — a composition pointed back at it fails these pins.
 */
const h = vi.hoisted(() => {
  const transactions: unknown[] = [];
  const orders: unknown[] = [];
  /** What the whole-shelf read (the catalogue store) answers with. */
  const shelf: unknown[] = [];
  /** What the Inventory table's own page answers with — the decoy. */
  const pageItems: unknown[] = [];
  return { transactions, orders, shelf, pageItems };
});

vi.mock('../../../app/stores/useCatalogStore', () => ({
  useCatalog: () => ({ items: h.shelf }),
}));

vi.mock('../../../app/stores/useInventoryStore', () => ({
  useInventory: () => ({ items: h.pageItems }),
}));

vi.mock('../api/paymentsApi', () => ({
  paymentsApi: {
    list: vi.fn(async () => ({
      data: h.transactions,
      total: h.transactions.length,
      page: 1,
      limit: 100,
    })),
    restore: vi.fn(),
    remove: vi.fn(),
  },
}));

vi.mock('../api/ordersApi', () => ({
  ordersApi: {
    list: vi.fn(async () => ({ data: h.orders, total: h.orders.length, page: 1, limit: 100 })),
  },
}));

/** One archived sale whose only line names a catalogue item by id. */
function makeArchivedSale(): PaymentTransaction {
  return {
    id: 'TRX-ARCH0001',
    status: 'voided',
    items: [{ itemId: 'item-1', name: 'Black T-Shirt', quantity: 2, unitPrice: 250, lineDiscount: 0 }],
    subtotal: 500,
    discount: 0,
    tax: 60,
    total: 560,
    paymentMethod: 'Cash',
    paymentAmount: 560,
    customer: '',
    date: '2026-10-20T09:00:00.000Z',
  };
}

/** Renders the hook and waits for its mount read to land. */
async function renderArchive() {
  const view = renderHook(() => useArchivedRecords());
  await waitFor(() => expect(view.result.current.transactions.length).toBeGreaterThan(0));
  return view;
}

describe('useArchivedRecords — archived receipt lines are enriched from the whole shelf', () => {
  beforeEach(() => {
    h.transactions.length = 0;
    h.orders.length = 0;
    h.shelf.length = 0;
    h.pageItems.length = 0;
  });

  it("maps an archived line onto the shelf row, not onto the table's page", async () => {
    // The whole shelf carries the item at the catalogue price, with its sku.
    h.shelf.push(
      makeInventoryItem({
        id: 'item-1',
        name: 'Black T-Shirt',
        price: 275,
        sku: 'TSHIRT-BLK',
        imageUrl: 'https://example.com/shirt.png',
      }),
    );
    // The table's own page — a different page — never answers for a line.
    h.pageItems.push(makeInventoryItem({ id: 'page-decoy', name: 'Decoy', price: 999 }));
    h.transactions.push(makeArchivedSale());

    const { result } = await renderArchive();

    const line = result.current.transactions[0].items[0];
    expect(line.price).toBe(275);
    expect(line.qty).toBe(2);
    expect(line.sku).toBe('TSHIRT-BLK');
    expect(line.imageUrl).toBe('https://example.com/shirt.png');
  });

  it("resolves a line the table's page no longer holds", async () => {
    // The page is empty (or on another page entirely): the archive's copy must
    // still carry the shelf's figures rather than the recorded ones.
    h.shelf.push(makeInventoryItem({ id: 'item-1', name: 'Black T-Shirt', price: 275 }));
    h.transactions.push(makeArchivedSale());

    const { result } = await renderArchive();

    expect(result.current.transactions[0].items[0].price).toBe(275);
  });

  it('keeps the recorded line for an item the shelf genuinely does not carry', async () => {
    // The fallback is the honest answer for a deleted product: the recorded
    // unit price, a synthesised sku, and no image.
    h.transactions.push(makeArchivedSale());

    const { result } = await renderArchive();

    const line = result.current.transactions[0].items[0];
    expect(line.price).toBe(250);
    expect(line.sku).toBe('item-1');
    expect(line.imageUrl).toBeNull();
  });
});
