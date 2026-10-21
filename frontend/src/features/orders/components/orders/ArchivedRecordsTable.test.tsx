import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { ArchivedRecordsTable } from './ArchivedRecordsTable';
import { makeOrder } from '../../../../test/fixtures';
import type { Transaction as PaymentTransaction } from '@printsync/shared-types';

/*
 * The delete square on the archive, pinned at the component level.
 *
 * The archive could already put records back; this adds the one thing that
 * cannot be undone, under the same rule the live list follows: an
 * already-voided walk-in receipt can be erased for good, because the void
 * already returned the stock and took the sale out of revenue. Every failure
 * mode here is silent — a completed receipt erased with its stock returned
 * months later and its revenue quietly dropped, or a job mistaken for a
 * receipt — and each looks exactly like the feature working.
 *
 * The API modules are mocked rather than the hook, so these run the REAL
 * `useArchivedRecords`: the mount read, the delete, and the re-read that takes
 * the erased row off this screen are all exercised, not stubbed out.
 */

const h = vi.hoisted(() => {
  const transactions: unknown[] = [];
  const orders: unknown[] = [];
  const remove = vi.fn();
  const restore = vi.fn();
  const emitDataChange = vi.fn();
  /** What the whole-shelf read (the catalogue store) answers with. */
  const shelf: unknown[] = [];
  /**
   * What the Inventory table's own page answers with — a decoy read, so a
   * composition pointed back at it is caught by the enrichment pins in
   * `useArchivedRecords.test.ts`.
   */
  const pageItems: unknown[] = [];
  return { transactions, orders, remove, restore, emitDataChange, shelf, pageItems };
});

vi.mock('../../../../app/stores/useCatalogStore', () => ({
  useCatalog: () => ({ items: h.shelf }),
}));

vi.mock('../../../../app/stores/useInventoryStore', () => ({
  useInventory: () => ({ items: h.pageItems }),
}));

vi.mock('../../../../shared/store/dataEvents', () => ({
  emitDataChange: h.emitDataChange,
}));

vi.mock('../../api/paymentsApi', () => ({
  paymentsApi: {
    list: vi.fn(async () => ({ data: h.transactions, total: h.transactions.length, page: 1, limit: 100 })),
    remove: h.remove,
    restore: h.restore,
  },
}));

vi.mock('../../api/ordersApi', () => ({
  ordersApi: {
    list: vi.fn(async () => ({ data: h.orders, total: h.orders.length, page: 1, limit: 100 })),
    restore: vi.fn(),
  },
}));

/**
 * One recorded sale, in the shape the server sends.
 *
 * The ids are chosen so the row's short reference (`#` + the last eight
 * characters, what the row shows and the confirmations name) is readable in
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

/**
 * Renders the archive and waits for its rows.
 *
 * The hook reads on mount, so the row is asserted into existence rather than
 * assumed: every later step — a tick, a confirm — acts on the row this saw.
 */
async function renderArchive(firstRef: string) {
  render(<ArchivedRecordsTable listView="archived" onListViewChange={vi.fn()} onRefresh={vi.fn()} />);
  await screen.findByText(firstRef);
}

const deleteSquare = () => screen.getByRole('button', { name: 'Delete selected receipts' });
const tick = (label: string) => fireEvent.click(screen.getByRole('checkbox', { name: label }));

describe('ArchivedRecordsTable — the delete square erases voided receipts only', () => {
  beforeEach(() => {
    h.transactions.length = 0;
    h.orders.length = 0;
    h.shelf.length = 0;
    h.pageItems.length = 0;
    h.remove.mockReset();
    h.restore.mockReset();
    h.emitDataChange.mockReset();
  });

  it('stays dead until a voided receipt is ticked — a completed receipt in the archive does not qualify', async () => {
    h.transactions.push(makeSale({ id: 'TRX-COMP0001', status: 'completed', date: '2026-10-20T10:00:00.000Z' }));
    h.transactions.push(makeSale({ id: 'TRX-VOID0001', status: 'voided' }));
    await renderArchive('#VOID0001');

    // Nothing ticked: dead, with the reason on the hover title.
    expect(deleteSquare()).toBeDisabled();
    expect(deleteSquare()).toHaveAttribute('title', 'Tick the voided sales you want to delete first.');

    // A completed receipt sitting in the archive is the live-sale delete this
    // app gave up on: erasing it would return stock that went out months ago
    // and drop the sale out of revenue. It is offered for restore only.
    tick('Select #COMP0001');
    expect(deleteSquare()).toBeDisabled();

    tick('Select #VOID0001');
    expect(screen.getByRole('button', { name: 'Delete 1 selected receipt' })).toBeEnabled();
  });

  it('confirms by reference and erases exactly the ticked voided receipts, restoring nothing', async () => {
    h.transactions.push(makeSale({ id: 'TRX-COMP0001', status: 'completed', date: '2026-10-20T10:00:00.000Z' }));
    h.transactions.push(makeSale({ id: 'TRX-VOID0001', status: 'voided' }));
    await renderArchive('#VOID0001');

    tick('Select #VOID0001');
    fireEvent.click(screen.getByRole('button', { name: 'Delete 1 selected receipt' }));

    // The dialog element itself, so the note can be read off it — `within()`
    // hands back bound queries, not the element.
    const dialogElement = screen.getByRole('dialog');
    const dialog = within(dialogElement);
    expect(dialog.getByText('Confirm Delete')).toBeTruthy();
    expect(dialog.getByText('#VOID0001')).toBeTruthy();
    expect(dialogElement.textContent).toContain('can no longer be reprinted');

    fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(h.remove).toHaveBeenCalledWith('TRX-VOID0001'));
    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(h.restore).not.toHaveBeenCalled();
    // The archive re-reads so the erased row leaves this screen — the same
    // re-read the restore performs — but unlike a restore, an erased receipt
    // lands on no live list, so nothing is announced.
    const { paymentsApi } = await import('../../api/paymentsApi');
    expect(vi.mocked(paymentsApi.list).mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(h.emitDataChange).not.toHaveBeenCalled();
  });

  it('never offers an archived custom order for erasure, even with every row ticked', async () => {
    h.orders.push(makeOrder({ id: 'ORD-0001', customer: 'Ana Cruz' }));
    h.transactions.push(makeSale({ id: 'TRX-COMP0001', status: 'completed' }));
    await renderArchive('ORD-0001');

    // Select-all ticks the whole archive — the job included — and the erase
    // square stays dead: a job is not a receipt, and it has its own delete in
    // the custom orders table.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all archived records on this page' }));
    expect(deleteSquare()).toBeDisabled();

    // The job's own row on its own changes nothing either.
    tick('Select ORD-0001');
    expect(deleteSquare()).toBeDisabled();
  });

  it('narrows a mixed selection to the voided receipts and names only those', async () => {
    h.transactions.push(makeSale({ id: 'TRX-COMP0001', status: 'completed', date: '2026-10-20T10:00:00.000Z' }));
    h.transactions.push(makeSale({ id: 'TRX-VOID0001', status: 'voided' }));
    h.transactions.push(makeSale({ id: 'TRX-VOID0002', status: 'voided', date: '2026-10-20T08:00:00.000Z' }));
    await renderArchive('#VOID0001');

    tick('Select #COMP0001');
    tick('Select #VOID0001');
    tick('Select #VOID0002');
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2 selected receipts' }));

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('#VOID0001')).toBeTruthy();
    expect(dialog.getByText('#VOID0002')).toBeTruthy();
    expect(dialog.queryByText('#COMP0001')).toBeNull();

    fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(h.remove).toHaveBeenCalledTimes(2));
    expect(h.remove).toHaveBeenCalledWith('TRX-VOID0001');
    expect(h.remove).toHaveBeenCalledWith('TRX-VOID0002');
  });

  it('names the receipts that survived a failed erase, and the rest are still erased', async () => {
    h.transactions.push(makeSale({ id: 'TRX-VOID0001', status: 'voided', date: '2026-10-20T10:00:00.000Z' }));
    h.transactions.push(makeSale({ id: 'TRX-VOID0002', status: 'voided' }));
    // One row of the batch fails the way the API refuses it.
    h.remove.mockImplementation(async (id: string) => {
      if (id === 'TRX-VOID0002') throw new Error('The transaction could not be deleted.');
    });
    await renderArchive('#VOID0001');

    tick('Select #VOID0001');
    tick('Select #VOID0002');
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2 selected receipts' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm' }));

    // The batch is not abandoned on one failure — the good row is erased — and
    // the survivor is named by reference so the user can retry just it.
    await waitFor(() => expect(h.remove).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/We couldn't delete 1 of 2 receipts: #VOID0002\. It is still in the archive/)).toBeTruthy();
  });
});
