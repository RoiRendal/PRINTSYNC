import { useEffect, useMemo, useState } from 'react';
import { Ban, Plus, RefreshCw, Trash2 } from '../../../../shared/components/ui/icons';
import type { Transaction } from '../../types';
import {
  Badge, Button, Card, CardContent, CardHeader, Checkbox, DeleteConfirmModal, Modal,
  Pagination, SearchInput, StatusLabel, Table, TableBody, TableCell, TableContainer,
  TableHead, TableHeader, TableRow, TableSelectCell, TableSelectHead, cellTitle,
} from '../../../../shared/components/ui';
import { EmptyState } from '../../../../shared/components/feedback/EmptyState';
import { InlineAlert } from '../../../../shared/components/feedback/InlineAlert';
import { formatSelectedCount } from '../../../../shared/lib/selectionLabels';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../../shared/lib/toolbar';
import { useRowSelection } from '../../../../shared/hooks/useRowSelection';
import { DEFAULT_PAGE_SIZE } from '../../../../shared/store/createListStore';
import { useInventory } from '../../../../app/stores/useInventoryStore';
import { useOrders } from '../../../../app/stores/useOrderStore';
import { usePaymentStore } from '../../../../app/stores/usePaymentStore';
import { usePOSHistory } from '../../hooks/usePOSHistory';
import { usePOSTransactions } from '../../hooks/usePOSTransactions';
import { printDocument, usePOSReceipts } from '../../hooks/usePOSReceipts';
import { ReceiptModal } from '../pos/ReceiptModal';

const HISTORY_PAGE_SIZE = DEFAULT_PAGE_SIZE;

/**
 * The short reference a sale is shown and named by.
 *
 * One function rather than the same expression written out wherever a reference
 * appears: a confirmation has to name exactly the rows the user ticked, and a
 * second copy that drifted would name a receipt the user does not recognise.
 */
const saleRef = (sale: Transaction) => `#${sale.id.replace('TRX-', '').slice(-8)}`;

interface RetailSalesTableProps {
  /**
   * Opens the POS to ring up a new sale — the header's "+" control.
   *
   * Nothing else is asked of the page: Retail is the till's resting mode, so
   * this only has to navigate and the POS opens in Retail by itself.
   */
  onNewOrder: () => void;
  /** Re-reads the sales history from the server. */
  onRefresh: () => void;
  /**
   * A refresh is in flight.
   *
   * This list is composed entirely in the browser out of the inventory, orders
   * and transaction stores, so a refresh re-reads those three rather than one
   * page. The flag only dims the rows and holds the button — see
   * `InventoryTable` for the full note.
   */
  isRefreshing?: boolean;
}

/**
 * The retail-sales list, transplanted from the POS terminal.
 *
 * It used to be `POSHistoryView`, rendered as the second half of a
 * Terminal/History toggle on `/pos`. The toggle is the thing the Boss liked; the
 * POS was the wrong place for it. Sales are a RECORD, and a record belongs with
 * the other records on the Orders page — next to the custom orders it shares a
 * customer, a date and a till with — not behind a switch on the screen you ring
 * the next sale up on.
 *
 * Self-contained rather than props-driven, which is the one place it departs
 * from how `POSHistoryView` was written. That component took fourteen props from
 * the page, including the tick set and the page number, because the page also
 * needed them. Nothing else on `/orders` needs any of it, so hoisting the state
 * into `OrdersPage` would put a screenful of retail-sales plumbing into a file
 * about orders. `OrderSummaryCards` on the same page is self-contained for the
 * same reason.
 *
 * The invariant the old comment cared about is preserved and strengthened: the
 * rows and the tick set are still owned together — now by one component instead
 * of by a page that had to be trusted to keep them in step. `usePOSHistory` cuts
 * the rows to a page and `useRowSelection` is scoped to exactly those rows, so a
 * sale hidden by the search box or sitting on another page cannot be voided by
 * accident.
 *
 * ### Two actions, two halves of the list
 *
 * A sale has two terminal states and each has exactly one thing left to do to it:
 * a `completed` sale is **voided** — reversed, its stock returned, the record
 * kept so the slip in the customer's hand still has something to be checked
 * against — and a `voided` one is **deleted**, erased from the history outright.
 *
 * So both states are tickable, and the toolbar carries one square for each, each
 * acting only on its own half of the selection. Before this a voided receipt had
 * no checkbox at all, which meant that once a sale had been reversed there was no
 * way to take the record out of the list: the row was inert, and it stayed there
 * forever. That is the gap this closes.
 */
export function RetailSalesTable({ onNewOrder, onRefresh, isRefreshing = false }: RetailSalesTableProps) {
  const { items: inventory } = useInventory();
  const { orders } = useOrders();
  const { transactions, error: transactionError, voidTransaction, deleteTransaction } = usePOSTransactions({ inventory });
  /** Every piece of paper this list can reopen, frozen at the moment of sale. */
  const receipts = usePOSReceipts();

  const [historyPage, setHistoryPage] = useState(1);
  const history = usePOSHistory({
    transactions,
    orders,
    inventory,
    page: historyPage,
    pageSize: HISTORY_PAGE_SIZE,
  });

  const selection = useRowSelection(
    useMemo(
      () => history.selectableRows.map((row) => (row.source === 'trx' ? row.trx!.id : row.order!.id)),
      [history.selectableRows],
    ),
  );

  const [salesToVoid, setSalesToVoid] = useState<Transaction[]>([]);
  const [isVoiding, setIsVoiding] = useState(false);
  /** Which of a batch could not be reversed. Distinct from the store's own
   *  `transactionError`, which reports a load/void failure generically. */
  const [voidError, setVoidError] = useState<string | null>(null);

  const [salesToDelete, setSalesToDelete] = useState<Transaction[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);
  /** Which of a batch could not be erased, and are therefore still in the list. */
  const [deleteError, setDeleteError] = useState<string | null>(null);

  /**
   * The ticked rows, split by what can be done to each.
   *
   * Read off `filteredRows` rather than the whole store list, and intersected
   * with the ticks, so an action can only ever name rows that are both on screen
   * and ticked — the guarantee `useRowSelection` gives, restated per status
   * because the two actions take different halves of the selection.
   */
  const selectedCompleted = history.filteredRows
    .filter((row) => row.source === 'trx' && row.status === 'completed' && selection.selectedIds.has(row.trx!.id))
    .map((row) => row.trx!);
  const selectedVoided = history.filteredRows
    .filter((row) => row.source === 'trx' && row.status === 'voided' && selection.selectedIds.has(row.trx!.id))
    .map((row) => row.trx!);

  // A new search term is a new result set, so go back to its first page. The
  // hook clamps anyway; this is what *returns* the user to page 1 rather than
  // leaving them on a page number that happens to still exist.
  useEffect(() => {
    setHistoryPage(1);
  }, [history.historySearchTerm]);

  /**
   * Captures the ticked completed sales and opens the reversal confirmation.
   *
   * Snapshotted here rather than read back off `selection` on confirm: the list
   * can refresh underneath an open dialog, and the dialog has to name the sales
   * that were actually ticked, not whatever happens to be selected by then.
   */
  const openVoidConfirm = () => {
    if (selectedCompleted.length === 0) return;
    setSalesToVoid(selectedCompleted);
  };

  /**
   * Reverses every sale named in the confirmation, one at a time.
   *
   * `voidTransaction` is a single-row endpoint and adding a bulk route would be
   * a backend change this screen does not need. Void is not a delete — the sale
   * and the stock it moved stay on the record, marked reversed — which is why
   * the dialog's wording is changed and why a partial failure is reported by
   * reference rather than by customer.
   *
   * `voidTransaction` swallows its own error and reports through the store, so
   * the failure branch here cannot observe it. It re-reads the list instead: a
   * sale still `completed` after the attempt did not reverse, and naming it is
   * what lets the user retry the one that failed rather than all of them.
   */
  const confirmVoidSelected = async () => {
    if (salesToVoid.length === 0 || isVoiding) return;
    const targets = salesToVoid;
    setIsVoiding(true);
    try {
      for (const sale of targets) {
        await voidTransaction(sale.id);
      }
    } finally {
      // A throw before the close below would otherwise leave Confirm spinning on
      // a dialog that never goes away.
      setIsVoiding(false);
    }
    setSalesToVoid([]);
    selection.clear();

    const stillCompleted = new Set(
      usePaymentStore.getState().items.filter((item) => item.status === 'completed').map((item) => item.id),
    );
    const failed = targets.filter((sale) => stillCompleted.has(sale.id));
    if (failed.length > 0) {
      const names = failed.map(saleRef).join(', ');
      setVoidError(
        `${failed.length} of ${targets.length} sales could not be voided: ${names}. ${failed.length === 1 ? 'It is' : 'They are'} still completed — try again.`,
      );
      return;
    }
    setVoidError(null);
  };

  /**
   * Captures the ticked voided receipts and opens the delete confirmation.
   *
   * Snapshotted for the same reason the void batch is: the list can refresh
   * underneath an open dialog, and the dialog has to name the receipts that were
   * actually ticked.
   */
  const openDeleteConfirm = () => {
    if (selectedVoided.length === 0) return;
    setSalesToDelete(selectedVoided);
  };

  /**
   * Erases every voided receipt named in the confirmation, one at a time.
   *
   * `deleteTransaction` is a single-row endpoint and a bulk route would be a
   * backend change this screen does not need.
   *
   * This loop can see its own failures, unlike the void one: `deleteTransaction`
   * rejects per row rather than reporting through the store, so the rows that
   * survived are known here rather than inferred from a re-read. That is what
   * lets the message name them, and a partial failure leave the user able to
   * retry just the ones still on screen.
   */
  const confirmDeleteSelected = async () => {
    if (salesToDelete.length === 0 || isDeleting) return;
    const targets = salesToDelete;
    setDeleteError(null);
    setIsDeleting(true);
    const failed: string[] = [];
    try {
      for (const sale of targets) {
        try {
          await deleteTransaction(sale.id);
        } catch {
          // Named by reference rather than by total: the reference is what the
          // slip in the customer's hand carries, and what the row shows.
          failed.push(saleRef(sale));
        }
      }
    } finally {
      // A throw before the close below would otherwise leave Confirm spinning on
      // a dialog that never goes away.
      setIsDeleting(false);
    }
    setSalesToDelete([]);
    selection.clear();

    if (failed.length > 0) {
      const verb = failed.length === 1 ? 'is' : 'are';
      setDeleteError(
        `We couldn't delete ${failed.length} of ${targets.length} receipts: ${failed.join(', ')}. ${failed.length === 1 ? 'It' : 'They'} ${verb} still in the history — please try again. If it keeps happening, contact your administrator.`,
      );
    }
  };

  return (
    <>
      {transactionError && <InlineAlert message={transactionError} className="text-2xs" />}
      {voidError && <InlineAlert message={voidError} onDismiss={() => setVoidError(null)} className="text-2xs" />}
      {deleteError && <InlineAlert message={deleteError} onDismiss={() => setDeleteError(null)} className="text-2xs" />}

      <Card padding="none" className="overflow-hidden">
        <CardHeader className="mb-0 flex-col gap-3 border-b p-4 md:flex-row md:items-center md:justify-end">
          <div className={TOOLBAR_ROW_CLASS}>
            <SearchInput className={TOOLBAR_SEARCH_WIDTH_CLASS} aria-label="Filter transaction history" value={history.historySearchTerm} onChange={(e) => history.setHistorySearchTerm(e.target.value)} />
            {/*
              Re-reads the sales history. To the LEFT of the two action squares —
              the rule for every table that has one — so the toolbar reads search,
              refresh, void, delete, add.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              onClick={onRefresh}
              aria-label="Refresh"
              title="Refresh"
              disabled={isRefreshing}
              className="shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            {/*
              The reversal control: the same icon-only gray square the other list
              tables use for their one destructive action. Disabled until a
              completed sale is ticked; the hover title is the only place the user
              sees *why*, so the affordance is discoverable rather than appearing
              from nowhere on the first tick.

              The glyph is a crossed circle, not the bin it used to be. Two
              removal controls now sit side by side and a bin is the one that
              ERASES, so leaving it on the reversible action would have made the
              pair impossible to tell apart — and "which of these destroys the
              record" is the one question this toolbar has to answer at a glance.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={selectedCompleted.length === 0}
              onClick={openVoidConfirm}
              aria-label={selectedCompleted.length > 0 ? `Void ${selectedCompleted.length} selected sale${selectedCompleted.length === 1 ? '' : 's'}` : 'Void selected sales'}
              title={selectedCompleted.length === 0 ? 'Tick the completed sales you want to void first.' : `Void ${selectedCompleted.length} sale${selectedCompleted.length === 1 ? '' : 's'}`}
              className="shrink-0"
            >
              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            {/*
              The delete control, and the table's only way to take a receipt out
              of the history for good. It lights up for voided receipts only,
              because only a reversed sale is safe to erase: the stock has already
              gone back and the audit log says who reversed it. A completed sale
              has to be voided first, which is why ticking one leaves this square
              disabled rather than offering a delete that would be refused.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={selectedVoided.length === 0}
              onClick={openDeleteConfirm}
              aria-label={selectedVoided.length > 0 ? `Delete ${selectedVoided.length} selected receipt${selectedVoided.length === 1 ? '' : 's'}` : 'Delete selected receipts'}
              title={selectedVoided.length === 0 ? 'Tick the voided receipts you want to delete first.' : `Delete ${selectedVoided.length} receipt${selectedVoided.length === 1 ? '' : 's'}`}
              className="shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            {/*
              The same "+" the other list tables carry, to the right of the action
              squares. It asks the page only to navigate — Retail is already the
              till's resting mode, so there is no mode to set on the way over.
            */}
            <Button
              type="button"
              variant="primary"
              size="icon"
              onClick={onNewOrder}
              aria-label="New POS Order"
              title="New POS Order"
              className="shrink-0"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {/* A refresh dims the rows rather than deleting the card. */}
          <div aria-busy={isRefreshing} className={isRefreshing ? 'opacity-60' : undefined}>
            <TableContainer className="rounded-none border-0 bg-transparent">
              <Table>
                <colgroup>
                  <col style={{ width: '44px' }} />
                  {/* Wide enough for the reference and the "Voided" marker
                      together, which is the widest this cell ever gets. */}
                  <col style={{ width: '190px' }} />
                  <col style={{ width: '140px' }} />
                  <col style={{ width: '150px' }} />
                  <col style={{ width: '140px' }} />
                  <col style={{ width: '130px' }} />
                </colgroup>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableSelectHead>
                      <Checkbox
                        checked={selection.allSelected}
                        indeterminate={selection.isIndeterminate}
                        disabled={history.selectableRows.length === 0}
                        onChange={selection.toggleAll}
                        aria-label="Select all sales on this page"
                      />
                    </TableSelectHead>
                    {/*
                      When rows are ticked the whole header collapses to just the
                      "# items selected" message (ERPNext item-list behaviour) — every
                      column label disappears. colSpan 5 = all five data columns, the
                      Action column having been folded into the header control.
                    */}
                    {selection.count === 0 ? (
                      <>
                        <TableHead>Ref ID</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Items</TableHead>
                        <TableHead>Method</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                      </>
                    ) : (
                      <TableHead colSpan={5} className="!font-medium">
                        {formatSelectedCount(selection.count)}
                      </TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.filteredRows.map((row) => {
                    const trx = row.source === 'trx' ? row.trx! : history.orderToHistoryTransaction(row.order!);
                    const key = row.source === 'trx' ? row.trx!.id : row.order!.id;
                    const refDisplay = row.source === 'trx' ? saleRef(row.trx!) : row.order!.id;
                    /*
                     * A sale is tickable in either terminal state, and which one it
                     * is decides what the tick can be used for: a completed sale is
                     * voided, a voided one deleted. A custom order is neither — it is
                     * a production job, not a sale — so it gets no box at all, and
                     * "select all" never claims it.
                     */
                    const isCompleted = row.source === 'trx' && row.status === 'completed';
                    const isVoided = row.source === 'trx' && row.status === 'voided';
                    /*
                      Built once each and handed to both the cell and its tooltip,
                      so what the tooltip completes is exactly what the row shows.
                    */
                    const units = trx.items.reduce((acc, curr) => acc + curr.qty, 0);
                    const itemsText = `${units} Units`;
                    const methodText = row.source === 'trx' ? row.trx!.paymentMethod : 'Order';
                    const totalText = `₱${trx.total.toFixed(2)}`;
                    return (
                      <TableRow key={key} className="cursor-pointer" onClick={() => history.selectTransaction(trx)}>
                        {/*
                          The tick has to stop here. The whole row opens the detail
                          modal, and without this a click on the box would open the
                          modal on top of the tick the user was aiming for.
                        */}
                        <TableSelectCell onClick={(event) => event.stopPropagation()}>
                          {isCompleted || isVoided ? (
                            <Checkbox
                              checked={selection.has(key)}
                              onChange={() => selection.toggle(key)}
                              aria-label={`Select sale ${refDisplay}`}
                            />
                          ) : (
                            // No box at all rather than a disabled one: a grayed box
                            // reads as "you may not", which invites the user to work
                            // out why. The column stays even so the rows line up.
                            <span aria-hidden="true" className="block h-4 w-4" />
                          )}
                        </TableSelectCell>
                        <TableCell className="text-app-text-muted dark:text-zinc-500" title={cellTitle('Ref ID', refDisplay)}>
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="truncate">{refDisplay}</span>
                            {/*
                              The row's state, said out loud.

                              Without it a voided receipt is indistinguishable from
                              a live one — same columns, same figures — and the only
                              clue is which toolbar square lights up when it is
                              ticked, which is the wrong way to find out. Muted
                              rather than coloured: the sale is already reversed, so
                              the row should read as inactive, not as an alert.
                            */}
                            {isVoided && (
                              <StatusLabel tone="gray" className="shrink-0">
                                Voided
                              </StatusLabel>
                            )}
                          </span>
                        </TableCell>
                        <TableCell className="text-app-text-muted dark:text-zinc-400" title={cellTitle('Date', trx.date)}>{trx.date}</TableCell>
                        <TableCell title={cellTitle('Items', itemsText)}>
                          <span className="tabular-nums text-app-ink dark:text-zinc-100">{itemsText}</span>
                        </TableCell>
                        <TableCell title={cellTitle('Method', methodText)}><StatusLabel tone="accent">{methodText}</StatusLabel></TableCell>
                        <TableCell className="text-right tabular-nums text-app-ink dark:text-zinc-100" title={cellTitle('Total', totalText)}>{totalText}</TableCell>
                      </TableRow>
                    );
                  })}
                  {history.filteredRows.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={6} className="whitespace-normal py-12">
                        <EmptyState title={history.historySearchTerm ? 'No entries match filters' : 'No retail sales yet'} />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </div>
        </CardContent>
        {/*
          Only when there is more than one page — the band frames the pager, so an
          empty pager would leave a stray strip under the last row.

          `limit` is the PAGE SIZE, not the number of rows on screen. This list is
          paged in the browser, so on a part-full last page `filteredRows.length`
          understates the page size and the pager would invent pages that do not
          exist ("Page 2 of 5" when there are 2). The hook's `totalPages` is the
          honest count, and it is what the condition below tests.
        */}
        {history.totalPages > 1 && (
          <div className="border-t px-4 py-3">
            <Pagination page={historyPage} limit={HISTORY_PAGE_SIZE} total={history.totalRows} onPageChange={setHistoryPage} />
          </div>
        )}
      </Card>

      <Modal isOpen={!!history.selectedTransaction} onClose={() => history.selectTransaction(null)} title="Transaction Details" maxWidth="max-w-sm">
        {history.selectedTransaction && (
          <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1 scrollbar-hide">
            <div className="flex items-start justify-between border-b pb-3">
              <div className="space-y-0.5">
                <p className="text-3xs font-regular text-app-text-muted">Reference ID</p>
                <p className="tabular-nums text-2xs font-regular">#{history.selectedTransaction.id}</p>
              </div>
              <div className="space-y-0.5 text-right">
                <p className="text-3xs font-regular text-app-text-muted">Date &amp; Time</p>
                <p className="text-2xs font-medium">{history.selectedTransaction.date}</p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-3xs font-regular text-app-text-muted">Items Purchased</p>
              <div className="max-h-36 space-y-1 overflow-y-auto pr-1 scrollbar-hide">
                {history.selectedTransaction.items.map((item, idx) => (
                  <div key={`${item.id}-${idx}`} className="flex items-center justify-between rounded-xl border p-2 text-2xs">
                    <div className="min-w-0 flex-1 pr-2">
                      <p className="truncate font-regular text-app-ink dark:text-zinc-100">{item.name}</p>
                      <p className="text-3xs text-app-text-muted">{item.qty} × ₱{item.price.toFixed(2)}</p>
                    </div>
                    <p className="shrink-0 tabular-nums font-medium">₱{(item.price * item.qty).toFixed(2)}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1 border-t pt-3 text-2xs text-app-text-muted">
              <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">₱{history.selectedTransaction.subtotal.toFixed(2)}</span></div>
              {(history.selectedTransaction.discount ?? 0) > 0 && <div className="flex justify-between"><span>Discount</span><span className="tabular-nums">−₱{(history.selectedTransaction.discount ?? 0).toFixed(2)}</span></div>}
              <div className="flex justify-between"><span>VAT ({history.selectedTransaction.vatRatePercent ?? 12}%)</span><span className="tabular-nums">₱{history.selectedTransaction.tax.toFixed(2)}</span></div>
              <div className="mt-2 flex items-center justify-between border-t pt-2">
                <span className="text-2xs font-regular text-app-ink dark:text-zinc-100">Total Amount</span>
                <span className="tabular-nums text-sm font-medium text-app-ink dark:text-zinc-100">₱{history.selectedTransaction.total.toFixed(2)}</span>
              </div>
              <div className="mt-2 flex items-center justify-between rounded-xl bg-[var(--app-state-hover)] p-2 dark:bg-[var(--app-tint-gray)]">
                <span className="text-3xs font-regular text-app-ink dark:text-zinc-100">Payment</span>
                <Badge variant="accent">{history.selectedTransaction.paymentMethod}</Badge>
              </div>
            </div>

            <div className="flex gap-2">
              {/*
                The record is already saved, so reopening its paperwork is a
                read — nothing here re-creates the sale. Available for a voided
                transaction too: the customer is still holding the slip, and a
                reprint is how the counter proves which sale was reversed.
              */}
              <Button
                type="button"
                variant="secondary"
                fullWidth
                onClick={() => {
                  receipts.openHistoricalReceipt(history.selectedTransaction!);
                  history.selectTransaction(null);
                }}
              >
                {history.selectedTransaction.paymentMethod === 'Custom Order' ? 'View Order Summary' : 'View Receipt'}
              </Button>
              <Button type="button" fullWidth onClick={() => history.selectTransaction(null)}>Done</Button>
            </div>
          </div>
        )}
      </Modal>

      {/*
        Reversing a sale is not a delete: the record stays, marked voided, and
        the stock it consumed goes back on the shelf. The shared dialog says
        "This action cannot be undone", which is true of a void but reads at
        first glance like the row is about to be destroyed — and a cashier who
        believes that will not use the control when they should. The extra line
        says what actually happens, and the reference ids are named rather than
        the totals, because the id is what the slip in the customer's hand
        carries.
      */}
      <DeleteConfirmModal
        isOpen={salesToVoid.length > 0}
        itemLabels={salesToVoid.map(saleRef)}
        isBusy={isVoiding}
        onClose={() => setSalesToVoid([])}
        onConfirm={confirmVoidSelected}
      >
        <p className="text-sm text-app-ink dark:text-zinc-100">
          The sale is voided and the stock it used is returned to inventory. The record itself stays in the history, marked voided.
        </p>
      </DeleteConfirmModal>

      {/*
        The plain delete dialog, with no qualifying line — and that is the point.

        The void confirmation above has to talk the user out of reading it as a
        delete, because it is not one. This one is: the receipt and its lines go
        for good. "This action cannot be undone" is the shared dialog's own
        sentence and here it is literally true, so there is nothing to add to it.
        Only voided receipts can reach this, so what is being erased is a sale
        whose stock was already returned.
      */}
      <DeleteConfirmModal
        isOpen={salesToDelete.length > 0}
        itemLabels={salesToDelete.map(saleRef)}
        isBusy={isDeleting}
        onClose={() => setSalesToDelete([])}
        onConfirm={confirmDeleteSelected}
      />

      {/*
        Reads the frozen document, never live state — a historical record has no
        live state to read at all. `onPrint` renames the tab first so the saved
        PDF is called after the receipt rather than after the application. No
        `onNewOrder`: this list only ever reprints a sale that already happened,
        so "New Order" would describe an action the user did not ask for.
      */}
      <ReceiptModal
        isOpen={receipts.isReceiptModalOpen}
        onClose={receipts.closeReceiptModal}
        document={receipts.receipt}
        onPrint={() => receipts.receipt && printDocument(receipts.receipt)}
      />
    </>
  );
}
