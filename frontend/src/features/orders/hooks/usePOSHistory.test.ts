import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { usePOSHistory } from './usePOSHistory';
import { makeCartItem, makeInventoryItem, makeOrder } from '../../../test/fixtures';
import type { Transaction } from '../types';

/**
 * Characterisation tests for the history timeline.
 *
 * These pin what `POSPage` already did: an order flattened into the shape of a
 * sale, the newest-first ordering of the two sources mixed together, and the
 * three fields the search box looks at per source. One quirk is recorded rather
 * than fixed — a legacy order splits its quantity between named items, while
 * hydrating the same order into the cart does not.
 */

const PAPER = makeInventoryItem({ id: 'item-1', name: 'Glossy Paper A4', stock: 3, price: 100 });
const STAPLER = makeInventoryItem({ id: 'item-2', name: 'Stapler', stock: 50, price: 25 });
const CATALOGUE = [PAPER, STAPLER];

function makeTransaction(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 'TRX-1',
    date: '2026-09-21T10:00:00.000Z',
    items: [makeCartItem()],
    subtotal: 200,
    tax: 24,
    total: 224,
    paymentMethod: 'Cash',
    // An anonymous walk-in is the unremarkable default for a counter sale.
    customer: '',
    ...overrides,
  };
}

function renderHistory(
  transactions: Transaction[],
  orders = [makeOrder()],
  page = 1,
  pageSize = 20,
) {
  return renderHook(() =>
    usePOSHistory({ transactions, orders, inventory: CATALOGUE, page, pageSize }),
  );
}

describe('usePOSHistory', () => {
  it('starts unfiltered with nothing selected', () => {
    const { result } = renderHistory([makeTransaction()]);

    expect(result.current.historySearchTerm).toBe('');
    expect(result.current.selectedTransaction).toBeNull();
  });

  describe('orderToHistoryTransaction', () => {
    it('reads a modern order from its line items', () => {
      const { result } = renderHistory([]);
      const order = makeOrder({
        id: 'order-7',
        date: '2026-09-20T09:00:00.000Z',
        amount: 500,
        notes: 'Rush job',
        lineItems: [
          { itemId: 'item-1', name: 'Glossy Paper A4', quantity: 3, designId: 'design-1', unitPrice: 0, lineDiscount: 0 },
          { itemId: 'item-2', name: 'Stapler', quantity: 2, unitPrice: 0, lineDiscount: 0 },
        ],
      });

      const transaction = result.current.orderToHistoryTransaction(order);

      expect(transaction.id).toBe('order-7');
      expect(transaction.paymentMethod).toBe('Custom Order');
      expect(transaction.subtotal).toBe(500);
      expect(transaction.total).toBe(500);
      // A custom job carries no tax figure; it is priced as a job, not a sale.
      expect(transaction.tax).toBe(0);
      expect(transaction.vatRatePercent).toBe(0);
      expect(transaction.discount).toBeUndefined();
      expect(transaction.items).toMatchObject([
        { id: 'item-1', qty: 3, designId: 'design-1', isCustom: true, notes: 'Rush job' },
        { id: 'item-2', qty: 2, isCustom: true },
      ]);
    });

    it('carries the order customer, which the history row shows', () => {
      const { result } = renderHistory([]);
      const order = makeOrder({ customer: 'Acme Trading' });

      expect(result.current.orderToHistoryTransaction(order).customer).toBe('Acme Trading');
    });

    it('falls back to the item name when a line carries no id', () => {
      const { result } = renderHistory([]);
      const order = makeOrder({ lineItems: [{ name: 'Stapler', quantity: 1, unitPrice: 0, lineDiscount: 0 }] });

      expect(result.current.orderToHistoryTransaction(order).items[0]?.id).toBe('item-2');
    });

    it('invents a priced line for a product the catalogue no longer carries', () => {
      const { result } = renderHistory([]);
      const order = makeOrder({
        amount: 400,
        quantity: 2,
        lineItems: [{ itemId: 'gone', name: 'Discontinued Ink', quantity: 2, unitPrice: 0, lineDiscount: 0 }],
      });

      const line = result.current.orderToHistoryTransaction(order).items[0];

      // Priced from the order's own average so the row still adds up.
      expect(line).toMatchObject({ id: 'gone', category: '—', stock: 0, price: 200, qty: 2 });
    });

    it('splits a legacy order across the items it names', () => {
      const { result } = renderHistory([]);
      const order = makeOrder({
        item: 'Glossy Paper A4, Stapler',
        quantity: 4,
        lineItems: undefined,
      });

      const transaction = result.current.orderToHistoryTransaction(order);

      expect(transaction.items.map((item) => [item.id, item.qty])).toEqual([
        ['item-1', 2],
        ['item-2', 2],
      ]);
    });

    it('gives a legacy line at least one, whatever the quantity says', () => {
      const { result } = renderHistory([]);
      const order = makeOrder({ item: 'Stapler', quantity: 0, lineItems: undefined });

      expect(result.current.orderToHistoryTransaction(order).items[0]?.qty).toBe(1);
    });

    /*
     * A reprint of a custom order reads its figures from this row. `amount` is
     * the quoted total and already includes the printing charge, so the row's
     * subtotal must be the items value — the same split the job ticket prints —
     * or the receipt's totals block would show a subtotal equal to the total
     * while also claiming a charge on top of it.
     */
    it('splits the printing charge out of the subtotal it reprints', () => {
      const { result } = renderHistory([]);
      const order = makeOrder({
        amount: 850,
        printingCost: 350,
        lineItems: [{ itemId: 'item-1', name: 'Glossy Paper A4', quantity: 1, unitPrice: 500, lineDiscount: 0, printType: 'sublimation' }],
      });

      const transaction = result.current.orderToHistoryTransaction(order);

      expect(transaction.printingCost).toBe(350);
      expect(transaction.subtotal).toBe(500);
      // The block has to add up to the order's own amount.
      expect(transaction.subtotal + 350).toBe(transaction.total);
      expect(transaction.total).toBe(850);
      expect(transaction.items[0]?.printType).toBe('sublimation');
    });

    it('leaves an order with no printing charge printing exactly as it did', () => {
      const { result } = renderHistory([]);
      const order = makeOrder({ amount: 500, printingCost: undefined });

      const transaction = result.current.orderToHistoryTransaction(order);

      expect(transaction.printingCost).toBeUndefined();
      expect(transaction.subtotal).toBe(500);
      expect(transaction.total).toBe(500);
    });
  });

  describe('the timeline', () => {
    it('mixes sales and orders, newest first', () => {
      const { result } = renderHistory(
        [makeTransaction({ id: 'TRX-old', date: '2026-09-01T10:00:00.000Z' })],
        [makeOrder({ id: 'order-new', date: '2026-09-21T10:00:00.000Z' })],
      );

      expect(result.current.rows.map((row) => row.source)).toEqual(['order', 'trx']);
    });

    it('is empty when there is nothing to show', () => {
      const { result } = renderHistory([], []);

      expect(result.current.rows).toEqual([]);
    });
  });

  describe('searching', () => {
    const orders = [makeOrder({ id: 'order-1', customer: 'Ada Lovelace', item: 'Tarpaulin' })];
    const transactions = [makeTransaction({ id: 'TRX-abc', items: [makeCartItem({ name: 'Stapler' })] })];

    it('shows everything when the box is blank', () => {
      const { result } = renderHistory(transactions, orders);

      expect(result.current.filteredRows).toHaveLength(2);
    });

    it('matches a sale by its reference', () => {
      const { result } = renderHistory(transactions, orders);

      act(() => result.current.setHistorySearchTerm('trx-AB'));

      expect(result.current.filteredRows.map((row) => row.trx?.id)).toEqual(['TRX-abc']);
    });

    it('matches a sale by an item it contains', () => {
      const { result } = renderHistory(transactions, orders);

      act(() => result.current.setHistorySearchTerm('stap'));

      expect(result.current.filteredRows.map((row) => row.trx?.id)).toEqual(['TRX-abc']);
    });

    it('matches an order by customer', () => {
      const { result } = renderHistory(transactions, orders);

      act(() => result.current.setHistorySearchTerm('lovelace'));

      expect(result.current.filteredRows.map((row) => row.order?.id)).toEqual(['order-1']);
    });

    it('matches an order by the item it names', () => {
      const { result } = renderHistory(transactions, orders);

      act(() => result.current.setHistorySearchTerm('tarpaulin'));

      expect(result.current.filteredRows.map((row) => row.order?.id)).toEqual(['order-1']);
    });

    it('ignores surrounding whitespace', () => {
      const { result } = renderHistory(transactions, orders);

      act(() => result.current.setHistorySearchTerm('  '));

      expect(result.current.filteredRows).toHaveLength(2);
    });

    it('finds nothing that is not there', () => {
      const { result } = renderHistory(transactions, orders);

      act(() => result.current.setHistorySearchTerm('heliograph'));

      expect(result.current.filteredRows).toEqual([]);
    });
  });

  it('selects and clears the row being inspected', () => {
    const { result } = renderHistory([makeTransaction()]);
    const transaction = makeTransaction({ id: 'TRX-9' });

    act(() => result.current.selectTransaction(transaction));
    expect(result.current.selectedTransaction?.id).toBe('TRX-9');

    act(() => result.current.selectTransaction(null));
    expect(result.current.selectedTransaction).toBeNull();
  });

  /**
   * The paging and the tick set share one list, and the reason is safety: a
   * bulk void acts on `selectableRows`, so if that list reached past the page
   * being rendered the action could take rows the user never saw. These pin the
   * two rules that keep it honest — the list is cut to whole pages, and a page
   * past the end is pulled back rather than left empty.
   */
  describe('paging', () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      makeTransaction({ id: `TRX-${String(i).padStart(2, '0')}`, date: `2026-09-${String(25 - i).padStart(2, '0')}T10:00:00.000Z` }),
    );

    it('cuts the list to whole pages, so the last page has no overhang', () => {
      const { result } = renderHistory(many, [], 2, 20);

      expect(result.current.totalRows).toBe(25);
      expect(result.current.totalPages).toBe(2);
      // 25 rows over pages of 20: the second page holds 5, not 20.
      expect(result.current.filteredRows).toHaveLength(5);
    });

    it('never returns more rows than a page holds', () => {
      const { result } = renderHistory(many, [], 1, 20);

      expect(result.current.filteredRows).toHaveLength(20);
    });

    it('pulls a page past the end back onto the last real page', () => {
      const { result } = renderHistory(many, [], 9, 20);

      expect(result.current.filteredRows).toHaveLength(5);
      expect(result.current.filteredRows.map((row) => row.trx?.id)).toEqual([
        'TRX-20',
        'TRX-21',
        'TRX-22',
        'TRX-23',
        'TRX-24',
      ]);
    });

    it('comes back to page one rather than an empty list when the search shortens it', () => {
      const { result } = renderHistory(many, [], 2, 20);

      act(() => result.current.setHistorySearchTerm('TRX-01'));

      // One match, and the caller is still asking for page 2.
      expect(result.current.totalPages).toBe(1);
      expect(result.current.filteredRows).toHaveLength(1);
      expect(result.current.filteredRows[0]?.trx?.id).toBe('TRX-01');
    });
  });

  /**
   * Every row in this list has an action, so every row is tickable.
   *
   * A sale can be voided (if it is still completed) and archived; a custom order
   * can be archived. Withholding a tick is how a row would be made inert, and the
   * two kinds that used to be inert — a voided receipt and a custom order — are
   * exactly what this list was reported as impossible to clear out.
   */
  describe('what a bulk action may act on', () => {
    it('offers every row, because every row has an action', () => {
      const { result } = renderHistory(
        [
          makeTransaction({ id: 'TRX-ok', status: 'completed' }),
          makeTransaction({ id: 'TRX-void', status: 'voided' }),
        ],
        [makeOrder({ id: 'order-1' })],
      );

      expect(result.current.filteredRows).toHaveLength(3);
      expect(result.current.selectableRows).toHaveLength(3);
      // Newest first: the two sales (2026-09-21) then the order (2026-09-01).
      expect(result.current.selectableRows.map((row) => row.trx?.id ?? row.order?.id)).toEqual([
        'TRX-ok',
        'TRX-void',
        'order-1',
      ]);
    });

    it('offers a sale that carries no status at all', () => {
      // Nothing reads the status to decide whether a row is tickable any more; it
      // only decides whether a reversal is on offer alongside the delete.
      const { result } = renderHistory([makeTransaction({ id: 'TRX-nostatus', status: undefined })], []);

      expect(result.current.filteredRows).toHaveLength(1);
      expect(result.current.selectableRows.map((row) => row.trx?.id)).toEqual(['TRX-nostatus']);
    });

    it('offers a custom order, which can be archived here even though it is not a sale', () => {
      const { result } = renderHistory([], [makeOrder({ id: 'order-1' })]);

      expect(result.current.filteredRows).toHaveLength(1);
      expect(result.current.selectableRows.map((row) => row.order?.id)).toEqual(['order-1']);
    });

    it('scopes the offer to the page being rendered', () => {
      const many = Array.from({ length: 25 }, (_, i) =>
        makeTransaction({ id: `TRX-${String(i).padStart(2, '0')}`, status: 'completed' }),
      );

      const { result } = renderHistory(many, [], 1, 20);

      // 25 completed sales exist, but only the 20 on screen may be ticked.
      expect(result.current.selectableRows).toHaveLength(20);
    });
  });
});
