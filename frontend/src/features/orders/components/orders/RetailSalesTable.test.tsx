import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { RetailSalesTable } from './RetailSalesTable';
import { makeOrder } from '../../../../test/fixtures';
import type { Transaction as PaymentTransaction } from '@printsync/shared-types';

/*
 * The delete square on the retail-sales list, pinned at the component level.
 *
 * This is the third action square in that toolbar, and the one with a live
 * danger in its history: the table used to carry a delete that ran on LIVE
 * sales — it reversed the sale, returning stock that had physically left the
 * shop months earlier, and dropped the row out of revenue, so tidying a list
 * quietly rewrote the books. Archiving replaced it for exactly that reason.
 *
 * The Boss asked for the erase back, scoped to receipts that have already been
 * voided — where the reversal has already happened, so erasing the row moves
 * neither stock nor revenue and only removes the record. Every test below
 * guards that scoping, because all four failure modes are silent: a delete
 * that reaches a live sale, a delete that reaches a custom order, a confirm
 * that erases more than the user ticked, and a batch whose failures close the
 * dialog without naming what survived all behave exactly like the feature
 * working correctly.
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
  return { deleteTransaction, archiveTransaction, voidTransaction, archiveOrder, transactions, orders };
});

vi.mock('../../../../app/stores/useInventoryStore', () => ({
  useInventory: () => ({ items: [] }),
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

  it('never offers a custom order for erasure, even with every row ticked', () => {
    h.orders.push(makeOrder({ id: 'ORD-0001', customer: 'Ana Cruz' }));
    h.transactions.push(makeSale({ id: 'TRX-COMP0001', status: 'completed' }));
    renderTable();

    // Select-all ticks the whole page — the custom order included — and the
    // erase square stays dead: a job is not a receipt, and it has its own
    // delete in the custom orders table.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all sales on this page' }));
    expect(deleteSquare()).toBeDisabled();

    // The order's own row on its own changes nothing either.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select ORD-0001' }));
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
});
