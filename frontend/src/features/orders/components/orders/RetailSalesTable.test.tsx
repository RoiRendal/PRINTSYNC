import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { RetailSalesTable } from './RetailSalesTable';
import { makeInventoryItem, makeOrder } from '../../../../test/fixtures';
import type { Transaction as PaymentTransaction } from '@printsync/shared-types';

/*
 * The retail-sales list, pinned at the component level.
 *
 * The list is WALK-IN RECEIPTS ONLY — the Boss had custom orders taken out of
 * it, because a job already has its own table on the same page and one record
 * in two lists reads as a duplication. The orders store is still mocked to hold
 * a job here, so a composition ever pointed back at it fails the test below
 * rather than quietly putting jobs back on screen.
 *
 * The delete square is the third action square in that toolbar, and the one
 * with a live danger in its history: the table used to carry a delete that ran
 * on LIVE sales — it reversed the sale, returning stock that had physically
 * left the shop months earlier, and dropped the row out of revenue, so tidying
 * a list quietly rewrote the books. Archiving replaced it for exactly that
 * reason.
 *
 * The Boss asked for the erase back, scoped to receipts that have already been
 * voided — where the reversal has already happened, so erasing the row moves
 * neither stock nor revenue and only removes the record. Every test below
 * guards that scoping, because all four failure modes are silent: a delete
 * that reaches a live sale, a confirm that erases more than the user ticked,
 * and a batch whose failures close the dialog without naming what survived all
 * behave exactly like the feature working correctly.
 */

// The stores are mocked so the test exercises the table's own wiring without a
// backend. Arrays are hoisted mutable state, the same shape `OrdersPage.test`
// uses, because the mock callbacks are moved above the imports.
const h = vi.hoisted(() => {
  const deleteTransaction = vi.fn();
  const archiveTransaction = vi.fn();
  const voidTransaction = vi.fn();
  const archiveOrder = vi.fn();
  const transactions: unknown[] = [];
  const orders: unknown[] = [];
  /** What the whole-shelf read (the catalogue store) answers with. */
  const shelf: unknown[] = [];
  /**
   * What the Inventory table's own store answers with — one page, and
   * deliberately a DIFFERENT page: the decoy row below must never reach a
   * receipt line, and a composition that reads the table's store instead of
   * the catalogue fails on it.
   */
  const pageItems: unknown[] = [];
  return { deleteTransaction, archiveTransaction, voidTransaction, archiveOrder, transactions, orders, shelf, pageItems };
});

vi.mock('../../../../app/stores/useInventoryStore', () => ({
  useInventory: () => ({ items: h.pageItems }),
}));

vi.mock('../../../../app/stores/useCatalogStore', () => ({
  useCatalog: () => ({ items: h.shelf }),
}));

vi.mock('../../../../app/stores/useOrderStore', () => ({
  useOrders: () => ({ orders: h.orders, archiveOrder: h.archiveOrder }),
}));

vi.mock('../../../../app/stores/usePaymentStore', () => ({
  usePayments: () => ({
    transactions: h.transactions,
    error: null,
    hasLoaded: true,
    ensureLoaded: vi.fn(),
    voidTransaction: h.voidTransaction,
    deleteTransaction: h.deleteTransaction,
    archiveTransaction: h.archiveTransaction,
    prependTransaction: vi.fn(),
  }),
}));

/**
 * One recorded sale, in the shape the server sends.
 *
 * The ids are chosen so the row's short reference (`#` + the last eight
 * characters, what the table shows and the confirmations name) is readable in
 * an assertion: `TRX-VOID0001` shows as `#VOID0001`.
 */
function makeSale(overrides: { id: string; status?: 'completed' | 'voided'; date?: string }): PaymentTransaction {
  return {
    id: overrides.id,
    status: overrides.status ?? 'completed',
    items: [{ name: 'Black T-Shirt', quantity: 2, unitPrice: 250 }],
    subtotal: 500,
    discount: 0,
    tax: 60,
    total: 560,
    paymentMethod: 'Cash',
    paymentAmount: 560,
    customer: '',
    date: overrides.date ?? '2026-10-20T09:00:00.000Z',
  };
}

function renderTable() {
  return render(
    <RetailSalesTable
      listView="retail"
      onListViewChange={vi.fn()}
      onNewOrder={vi.fn()}
      onRefresh={vi.fn()}
    />,
  );
}

const deleteSquare = () => screen.getByRole('button', { name: 'Delete selected receipts' });
const tick = (label: string) => fireEvent.click(screen.getByRole('checkbox', { name: label }));

describe('RetailSalesTable — the delete square erases voided receipts only', () => {
  beforeEach(() => {
    h.transactions.length = 0;
    h.orders.length = 0;
    h.shelf.length = 0;
    h.pageItems.length = 0;
    h.deleteTransaction.mockReset();
    h.archiveTransaction.mockReset();
    h.voidTransaction.mockReset();
    h.archiveOrder.mockReset();
  });

  it('stays dead until a voided receipt is ticked — a live sale does not qualify', () => {
    h.transactions.push(makeSale({ id: 'TRX-COMP0001', status: 'completed', date: '2026-10-20T10:00:00.000Z' }));
    h.transactions.push(makeSale({ id: 'TRX-VOID0001', status: 'voided' }));
    renderTable();

    // Nothing ticked: dead, with the reason on the hover title.
    expect(deleteSquare()).toBeDisabled();
    expect(deleteSquare()).toHaveAttribute('title', 'Tick the voided sales you want to delete first.');

    // A live sale ticked on its own: still dead. The delete this square offers
    // must never be the thing that reverses a sale — the void square owns that.
    tick('Select #COMP0001');
    expect(deleteSquare()).toBeDisabled();

    // A voided receipt ticked: live, and renamed for the count.
    tick('Select #VOID0001');
    expect(screen.getByRole('button', { name: 'Delete 1 selected receipt' })).toBeEnabled();
  });

  it('confirms by reference and erases exactly the ticked voided receipts, reversing nothing', async () => {
    h.transactions.push(makeSale({ id: 'TRX-COMP0001', status: 'completed', date: '2026-10-20T10:00:00.000Z' }));
    h.transactions.push(makeSale({ id: 'TRX-VOID0001', status: 'voided' }));
    renderTable();

    tick('Select #VOID0001');
    fireEvent.click(screen.getByRole('button', { name: 'Delete 1 selected receipt' }));

    // The dialog element itself, so the note can be read off it — `within()`
    // hands back bound queries, not the element.
    const dialogElement = screen.getByRole('dialog');
    const dialog = within(dialogElement);
    expect(dialog.getByText('Confirm Delete')).toBeTruthy();
    expect(dialog.getByText('#VOID0001')).toBeTruthy();
    // The one thing genuinely given up is said out loud, so a cashier never
    // assumes a voided slip can still be reprinted after erasing the record.
    expect(dialogElement.textContent).toContain('can no longer be reprinted');

    fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }));

    // The voided receipt is erased, the live sale is untouched, and NOTHING is
    // reversed on the way out — the void already did that, which is the whole
    // reason this scoping is safe. The batch runs one row at a time, so the
    // last call lands a microtask after the click.
    await waitFor(() => expect(h.deleteTransaction).toHaveBeenCalledTimes(1));
    expect(h.deleteTransaction).toHaveBeenCalledWith('TRX-VOID0001');
    expect(h.voidTransaction).not.toHaveBeenCalled();
    expect(h.archiveTransaction).not.toHaveBeenCalled();
  });

  it('never puts a custom order on this list, whatever the orders store holds', () => {
    h.orders.push(makeOrder({ id: 'ORD-0001', customer: 'Ana Cruz' }));
    h.transactions.push(makeSale({ id: 'TRX-COMP0001', status: 'completed' }));
    renderTable();

    /*
      The Boss had jobs taken out of this list: a custom order already appears
      in the Custom Orders table, and one record showing up in two lists on the
      same page reads as a duplication — the panel's first question, and a fair
      one. The orders store is still mocked to HOLD a job here on purpose: the
      table no longer reads it, and if the composition is ever pointed back at
      the orders store, this fails.
    */
    expect(screen.queryByRole('checkbox', { name: 'Select ORD-0001' })).not.toBeInTheDocument();
    expect(screen.queryByText('Ana Cruz')).not.toBeInTheDocument();
    expect(screen.queryByText('ORD-0001')).not.toBeInTheDocument();

    // The receipt is the only row, and the list stays receipt-shaped: a
    // completed sale is still offered for reversal, never for erasure.
    expect(screen.getByRole('checkbox', { name: 'Select #COMP0001' })).toBeInTheDocument();
    expect(deleteSquare()).toBeDisabled();
  });

  it('narrows a mixed selection to the voided receipts and names only those', async () => {
    h.transactions.push(makeSale({ id: 'TRX-COMP0001', status: 'completed', date: '2026-10-20T10:00:00.000Z' }));
    h.transactions.push(makeSale({ id: 'TRX-VOID0001', status: 'voided' }));
    h.transactions.push(makeSale({ id: 'TRX-VOID0002', status: 'voided', date: '2026-10-20T08:00:00.000Z' }));
    renderTable();

    tick('Select #COMP0001');
    tick('Select #VOID0001');
    tick('Select #VOID0002');
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2 selected receipts' }));

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('#VOID0001')).toBeTruthy();
    expect(dialog.getByText('#VOID0002')).toBeTruthy();
    expect(dialog.queryByText('#COMP0001')).toBeNull();

    fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(h.deleteTransaction).toHaveBeenCalledTimes(2));
    expect(h.deleteTransaction).toHaveBeenCalledWith('TRX-VOID0001');
    expect(h.deleteTransaction).toHaveBeenCalledWith('TRX-VOID0002');
  });

  it('names the receipts that survived a failed erase, and the rest are still erased', async () => {
    h.transactions.push(makeSale({ id: 'TRX-VOID0001', status: 'voided', date: '2026-10-20T10:00:00.000Z' }));
    h.transactions.push(makeSale({ id: 'TRX-VOID0002', status: 'voided' }));
    // One row of the batch fails the way the API refuses it.
    h.deleteTransaction.mockImplementation(async (id: string) => {
      if (id === 'TRX-VOID0002') throw new Error('The transaction could not be deleted.');
    });
    renderTable();

    tick('Select #VOID0001');
    tick('Select #VOID0002');
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2 selected receipts' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm' }));

    // The batch is not abandoned on one failure — the good row is erased — and
    // the survivor is named by reference so the user can retry just it.
    await waitFor(() => expect(h.deleteTransaction).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/We couldn't delete 1 of 2 receipts: #VOID0002\. It is still in the list/)).toBeTruthy();
  });

  it('archives every ticked receipt — completed and voided alike — through the one endpoint', async () => {
    h.transactions.push(makeSale({ id: 'TRX-COMP0001', status: 'completed', date: '2026-10-20T10:00:00.000Z' }));
    h.transactions.push(makeSale({ id: 'TRX-VOID0001', status: 'voided' }));
    renderTable();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all sales on this page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Archive 2 selected records' }));

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Confirm Archive')).toBeTruthy();
    expect(dialog.getByText('#COMP0001')).toBeTruthy();
    expect(dialog.getByText('#VOID0001')).toBeTruthy();

    fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }));

    // Both states are archivable, and everything on this list goes through the
    // receipts endpoint. The order endpoint this loop used to dispatch to is
    // gone with the custom orders, and nothing may call it from here.
    await waitFor(() => expect(h.archiveTransaction).toHaveBeenCalledTimes(2));
    expect(h.archiveTransaction).toHaveBeenCalledWith('TRX-COMP0001');
    expect(h.archiveTransaction).toHaveBeenCalledWith('TRX-VOID0001');
    expect(h.archiveOrder).not.toHaveBeenCalled();
  });
});

/*
 * The list's own catalogue read.
 *
 * A receipt line is looked up in the shelf to put the catalogue's figures back
 * on a line the record only names. The read used to be `useInventory().items` —
 * the Inventory table's page — so a receipt for an item on page two fell into
 * the "the catalogue no longer carries it" branch: its line took the RECORDED
 * unit price instead of the catalogue's, with a synthesised sku and no image or
 * category, and the same receipt therefore showed different money depending on
 * where the Inventory table happened to be paged.
 *
 * The table's own store stays mocked here, holding a decoy row with a
 * deliberately wrong price. A composition pointed back at it fails this block,
 * because the modal would then quote the recorded price rather than the shelf's.
 */
describe('RetailSalesTable — receipt lines are enriched from the whole shelf', () => {
  // A cleared slate of its own: the arrays are hoisted module state shared by
  // every describe in this file, and a sale pushed by an earlier test would
  // otherwise come back as a second row with the same short reference.
  beforeEach(() => {
    h.transactions.length = 0;
    h.shelf.length = 0;
    h.pageItems.length = 0;
  });

  /** A sale whose only line names a catalogue item by id. */
  function makeSaleWithLine(overrides: Partial<PaymentTransaction> = {}): PaymentTransaction {
    return {
      ...makeSale({ id: 'TRX-WHOLE01', status: 'completed', date: '2026-10-20T10:00:00.000Z' }),
      items: [{ itemId: 'item-1', name: 'Black T-Shirt', quantity: 2, unitPrice: 250, lineDiscount: 0 }],
      ...overrides,
    };
  }

  /** Opens the row's detail the way a click on it does, and returns the modal. */
  function openDetail() {
    renderTable();
    fireEvent.click(screen.getByText('#WHOLE01'));
    return within(screen.getByRole('dialog'));
  }

  it('prices a receipt line from the shelf, not from the recorded line price', () => {
    // The whole shelf carries the item at the catalogue price.
    h.shelf.push(makeInventoryItem({ id: 'item-1', name: 'Black T-Shirt', price: 275 }));
    // The table's own store — a different page — never answers for a line.
    h.pageItems.push(makeInventoryItem({ id: 'page-decoy', name: 'Decoy', price: 999 }));
    h.transactions.push(makeSaleWithLine());

    const dialog = openDetail();

    expect(dialog.getByText('2 × ₱275.00')).toBeTruthy();
    expect(dialog.queryByText('2 × ₱250.00')).toBeNull();
  });

  it('keeps the line on the shelf even when the table\'s own store holds nothing for it', () => {
    // The table's page is empty (or on another page entirely): the line must
    // still resolve against the shelf rather than degrading to the recorded
    // price, which is what the fallback branch would have shown.
    h.shelf.push(makeInventoryItem({ id: 'item-1', name: 'Black T-Shirt', price: 275 }));
    h.transactions.push(makeSaleWithLine());

    const dialog = openDetail();

    expect(dialog.getByText('2 × ₱275.00')).toBeTruthy();
  });
});
