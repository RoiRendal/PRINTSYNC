import { useEffect, useState } from 'react';
import { RefreshCw, Trash2, Undo } from '../../../../shared/components/ui/icons';
import type { Order, Transaction } from '../../types';
import {
  Button, Card, CardContent, CardHeader, Checkbox, DeleteConfirmModal,
  Modal, Pagination, SearchInput, StatusLabel, Table, TableBody, TableCell, TableContainer,
  TableHead, TableHeader, TableRecordButton, TableRow, TableSelectCell, TableSelectHead, cellTitle,
} from '../../../../shared/components/ui';
import { EmptyState } from '../../../../shared/components/feedback/EmptyState';
import { InlineAlert } from '../../../../shared/components/feedback/InlineAlert';
import { showErrorToast } from '../../../../shared/lib/toast';
import { formatSelectedCount } from '../../../../shared/lib/selectionLabels';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../../shared/lib/toolbar';
import { useRowSelection } from '../../../../shared/hooks/useRowSelection';
import { DEFAULT_PAGE_SIZE } from '../../../../shared/store/createListStore';
import { useCatalog } from '../../../../app/stores/useCatalogStore';
import { usePOSHistory } from '../../hooks/usePOSHistory';
import { OrderListSwitch, type OrderListView } from './OrderListSwitch';
import { useArchivedRecords } from '../../hooks/useArchivedRecords';

const ARCHIVE_PAGE_SIZE = DEFAULT_PAGE_SIZE;

/**
 * The short reference a record is shown and named by.
 *
 * Same expression the history uses, for the same reason: a confirmation has to
 * name exactly the rows the user ticked, and a second copy that drifted would name
 * a record the user does not recognise.
 */
const saleRef = (sale: Transaction) => `#${sale.id.replace('TRX-', '').slice(-8)}`;

/** What the confirmation names a job by — the customer, plus its reference. */
const orderLabel = (order: Order) => {
  const ref = `#${order.id.replace('TRX-', '').slice(-8)}`;
  return order.customer ? `${order.customer} (${ref})` : ref;
};

/**
 * One row the restore square will put back.
 *
 * The two kinds go through different endpoints, so the batch carries which is
 * which rather than re-deriving it at restore time.
 */
interface ArchivedRecord {
  kind: 'receipt' | 'order';
  id: string;
  label: string;
  branchId?: string;
}

interface ArchivedRecordsTableProps {
  /**
   * Which of the page's three lists is on screen, and the way to change it.
   *
   * The URL is the source of truth (see `useUrlFilter` in `OrdersPage`); this
   * table only renders the control. It sits in a row of its own above the
   * toolbar row — the same position the other two tables give it — because a
   * screen holding archived records still needs the way out to the live ones.
   */
  listView: OrderListView;
  onListViewChange: (view: OrderListView) => void;
  /** Re-reads whatever the Orders page owns, after a restore lands. */
  onRefresh: () => void;
  isRefreshing?: boolean;
  branchScope?: string;
  readOnly?: boolean;
}

/**
 * The archive — receipts and jobs that have been taken off their lists.
 *
 * ### Why this is its own component rather than a mode of `RetailSalesTable`
 *
 * They look alike and they are not alike. `RetailSalesTable` reads the live stores,
 * can void, archive and reprint, and owns a detail dialog; this reads its own
 * window of archived rows and can do exactly one thing to them. Threading an
 * `archived` flag through that component would have meant a conditional in every
 * one of those places, in the screen the shop uses every day, to serve a screen
 * visited to find one record. The two share the pieces that must not drift —
 * `usePOSHistory` for the merge, search and paging, and `useRowSelection` for the
 * ticks — and keep their own markup, which is the part that legitimately differs.
 *
 * ### Every row can be restored, so every row is tickable
 *
 * There is nothing to withhold: a record is here because it was archived, and
 * archiving is the only thing that puts a record here. So the select-all box is
 * live whenever there is anything on screen, and the restore square acts on
 * whatever is ticked.
 *
 * ### A voided receipt can also be erased
 *
 * The second square exists for one kind of row only: an already-voided walk-in
 * receipt can be permanently deleted, here as on the live list, under the same
 * rule — the void already returned the stock and took the sale out of revenue,
 * so erasing the record moves neither. A completed receipt in the archive is
 * the case it is deliberately NOT offered for (that is the live-sale delete
 * this app gave up on), and a custom order has its own delete in the custom
 * orders table.
 */
export function ArchivedRecordsTable({ listView, onListViewChange, onRefresh, isRefreshing = false, branchScope, readOnly = false }: ArchivedRecordsTableProps) {
  /*
   * The whole shelf, never the Inventory table's page.
   *
   * An archived JOB's lines are mapped back onto their catalogue row here
   * (`usePOSHistory`'s order half), exactly as an archived RECEIPT's lines are
   * inside `useArchivedRecords`. Both reads used to be `useInventory().items`,
   * the table's one page, so an item on page two was "not found" and the row
   * carried the synthesised line instead of the shelf's. The catalogue store is
   * the whole-shelf read the live lists use, and it is primed at sign-in.
   */
  const { items: inventory } = useCatalog();
  const archive = useArchivedRecords();
  const refreshArchive = archive.refresh;
  useEffect(() => { void refreshArchive(); }, [branchScope, refreshArchive]);
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<{ transaction: Transaction; reference: string } | null>(null);
  const [recordsToRestore, setRecordsToRestore] = useState<ArchivedRecord[]>([]);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const [receiptsToDelete, setReceiptsToDelete] = useState<Transaction[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);
  /** Which of a batch could not be erased, and are therefore still here. */
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const history = usePOSHistory({
    transactions: archive.transactions,
    orders: archive.orders,
    inventory,
    page,
    pageSize: ARCHIVE_PAGE_SIZE,
  });
  const selection = useRowSelection(history.selectableRows.map((row) => row.trx?.id ?? row.order!.id));

  /** Every ticked row, tagged with the endpoint that will put it back. */
  const selected: ArchivedRecord[] = history.filteredRows
    .filter((row) => selection.selectedIds.has(row.source === 'trx' ? row.trx!.id : row.order!.id))
    .map((row) =>
      row.source === 'trx'
        ? { kind: 'receipt' as const, id: row.trx!.id, label: saleRef(row.trx!), branchId: row.trx!.branchId }
        : { kind: 'order' as const, id: row.order!.id, label: orderLabel(row.order!), branchId: row.order!.branchId },
    );

  /**
   * The ticked voided receipts — the only rows the delete square will take.
   *
   * The live list's rule, restated for the archive: a walk-in receipt
   * (`source === 'trx'`, so a job is never offered for erasure — it has its
   * own delete in the custom orders table) that is already `voided`, because
   * that is the state where erasing the record moves nothing further: the
   * stock went back and the sale left revenue at the moment of the void. A
   * completed receipt sitting in the archive is the live-sale delete this app
   * gave up on — returning stock that went out months ago and dropping the
   * sale out of revenue — so it stays offered for restore only, and a mixed
   * selection leaves it for the square that owns it.
   */
  const selectedVoidedReceipts = history.filteredRows
    .filter((row) => row.source === 'trx' && row.status === 'voided' && selection.selectedIds.has(row.trx!.id))
    .map((row) => row.trx!);

  const openRestoreConfirm = () => {
    if (selected.length === 0) return;
    setRecordsToRestore(selected);
  };

  /**
   * Puts every record named in the confirmation back, one at a time.
   *
   * `restoreRecord` rejects per row rather than reporting through a store, so the
   * records that did not come back are known here rather than inferred — which is
   * what lets the message name them.
   */
  const confirmRestoreSelected = async () => {
    if (recordsToRestore.length === 0 || isRestoring) return;
    const targets = recordsToRestore;
    setRestoreError(null);
    setIsRestoring(true);
    const failed: string[] = [];
    try {
      for (const record of targets) {
        try {
          await archive.restoreRecord(record, branchScope === 'all' ? record.branchId : undefined);
        } catch {
          failed.push(record.label);
        }
      }
    } finally {
      // A throw before the close below would otherwise leave Confirm spinning on a
      // dialog that never goes away.
      setIsRestoring(false);
    }
    setRecordsToRestore([]);
    selection.clear();
    // The record has left the archive, so the page it was on may no longer exist.
    setPage(1);
    // The lists this page does not own — the board, the history — have to pick the
    // restored record up.
    onRefresh();

    if (failed.length > 0) {
      const verb = failed.length === 1 ? 'is' : 'are';
      showErrorToast(`${failed.length} of ${targets.length} records could not be restored. See the page message for affected records.`);
      setRestoreError(
        `We couldn't restore ${failed.length} of ${targets.length} records: ${failed.join(', ')}. ${failed.length === 1 ? 'It' : 'They'} ${verb} still in the archive — please try again. If it keeps happening, contact your administrator.`,
      );
    }
  };

  /**
   * Captures the ticked voided receipts and opens the erase confirmation.
   *
   * Snapshotted for the same reason the restore batch is: the archive can
   * reload underneath an open dialog, and the dialog has to name the receipts
   * that were actually ticked.
   */
  const openDeleteConfirm = () => {
    if (selectedVoidedReceipts.length === 0) return;
    setReceiptsToDelete(selectedVoidedReceipts);
  };

  /**
   * Erases every receipt named in the confirmation, one at a time.
   *
   * `deleteReceipt` rejects per row and reloads on its own success, so the
   * receipts that survived are known here rather than inferred from a re-read
   * — the same shape `confirmRestoreSelected` uses, and what lets the message
   * name them.
   *
   * Nothing is announced on the way out: a restore has to tell the live
   * stores to pick the record up, while an erased receipt lands on no list at
   * all — the hook re-reads this one instead.
   */
  const confirmDeleteSelected = async () => {
    if (receiptsToDelete.length === 0 || isDeleting) return;
    const targets = receiptsToDelete;
    setDeleteError(null);
    setIsDeleting(true);
    const failed: string[] = [];
    try {
      for (const sale of targets) {
        try {
          await archive.deleteReceipt(sale.id, branchScope === 'all' ? sale.branchId : undefined);
        } catch {
          // Named the way the dialog named it, so the user can find the row
          // that is still there.
          failed.push(saleRef(sale));
        }
      }
    } finally {
      // A throw before the close below would otherwise leave Confirm spinning
      // on a dialog that never goes away.
      setIsDeleting(false);
    }
    setReceiptsToDelete([]);
    selection.clear();
    // The erased rows have left the archive, so the page they were on may no
    // longer exist.
    setPage(1);

    if (failed.length > 0) {
      const verb = failed.length === 1 ? 'is' : 'are';
      showErrorToast(`${failed.length} of ${targets.length} receipts could not be deleted. See the page message for affected receipts.`);
      setDeleteError(
        `We couldn't delete ${failed.length} of ${targets.length} receipts: ${failed.join(', ')}. ${failed.length === 1 ? 'It' : 'They'} ${verb} still in the archive — please try again. If it keeps happening, contact your administrator.`,
      );
    }
  };

  const isBusy = isRefreshing || archive.isLoading;

  return (
    <>
      {archive.error && <InlineAlert message={archive.error} className="text-2xs" />}
      {restoreError && <InlineAlert message={restoreError} onDismiss={() => setRestoreError(null)} className="text-2xs" />}
      {deleteError && <InlineAlert message={deleteError} onDismiss={() => setDeleteError(null)} className="text-2xs" />}

      <Card padding="none" className="overflow-hidden">
        {/*
          The header is the switch plus the toolbar, in two stacked rows — the
          same class list the retail card uses, verified identical in the
          browser rather than assumed.

          The toolbar row is full-width inside it, so `justify-end` has nothing
          to push and the controls read from the left; that is how the retail
          card behaves too, and matching it is the point. The switch sits in a
          row of its own above that row: it used to be on the page, and the Boss
          asked for it here.

          The header briefly carried a sentence explaining the archive and what
          restoring does. Removed on request: the tabs beside this one say what
          they hold, the Restore square says what it does, and the confirmation
          says what changes.
        */}
        <CardHeader className="mb-0 flex-col gap-3 border-b p-4">
          <OrderListSwitch value={listView} onChange={onListViewChange} />
          <div className={TOOLBAR_ROW_CLASS}>
            <SearchInput className={TOOLBAR_SEARCH_WIDTH_CLASS} aria-label="Filter the archive" value={history.historySearchTerm} onChange={(e) => history.setHistorySearchTerm(e.target.value)} />
            <Button
              type="button"
              variant="secondary"
              size="icon"
              onClick={() => { archive.refresh(); onRefresh(); }}
              aria-label="Refresh"
              title="Refresh"
              disabled={isBusy}
              className="shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            {/*
              The restore control — the reversible half of this screen's two
              actions. Disabled until something is ticked; the hover title is
              the only place the user sees *why*, so the affordance is
              discoverable rather than appearing from nowhere on the first
              tick.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={readOnly || selected.length === 0}
              onClick={openRestoreConfirm}
              aria-label={selected.length > 0 ? `Restore ${selected.length} selected record${selected.length === 1 ? '' : 's'}` : 'Restore selected records'}
              title={selected.length === 0 ? 'Tick the records you want to restore first.' : `Restore ${selected.length} record${selected.length === 1 ? '' : 's'}`}
              className="shrink-0"
            >
              <Undo className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            {/*
              The erase control, and the irreversible half. It lights up only
              when a VOIDED walk-in receipt is ticked — the same rule the live
              list's delete square follows, for the same reason: the void
              already returned the stock and took the sale out of revenue, so
              erasing the record moves nothing further. A completed receipt
              and a custom order never light it.

              It sits to the RIGHT of restore, so the reversible action is
              reached first and the one that cannot be undone comes last.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={readOnly || selectedVoidedReceipts.length === 0}
              onClick={openDeleteConfirm}
              aria-label={selectedVoidedReceipts.length > 0 ? `Delete ${selectedVoidedReceipts.length} selected receipt${selectedVoidedReceipts.length === 1 ? '' : 's'}` : 'Delete selected receipts'}
              title={selectedVoidedReceipts.length === 0 ? 'Tick the voided sales you want to delete first.' : `Delete ${selectedVoidedReceipts.length} receipt${selectedVoidedReceipts.length === 1 ? '' : 's'}`}
              className="shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </CardHeader>

        <CardContent>
          <div aria-busy={isBusy} className={isBusy ? 'opacity-60' : undefined}>
            <TableContainer className="rounded-none border-0 bg-transparent">
              <Table compact>
                <colgroup>
                  <col style={{ width: '44px' }} />
                  <col style={{ width: '190px' }} />
                  {/* The customer column, sized and placed exactly as the live
                      list's is — these are the same records, so a column that sat
                      somewhere else would read as a different one. */}
                  <col style={{ width: '160px' }} />
                  <col style={{ width: '140px' }} />
                  <col style={{ width: '150px' }} />
                  <col style={{ width: 'min(140px, 14.5%)' }} />
                  <col style={{ width: '130px' }} />
                </colgroup>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableSelectHead>
                      <Checkbox
                        checked={selection.allSelected}
                        indeterminate={selection.isIndeterminate}
                        disabled={readOnly || history.selectableRows.length === 0}
                        onChange={selection.toggleAll}
                        aria-label="Select all archived records on this page"
                      />
                    </TableSelectHead>
                    {selection.count === 0 ? (
                      <>
                        <TableHead>Ref ID</TableHead>
                        <TableHead>Customer</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Items</TableHead>
                        <TableHead>Method</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                      </>
                    ) : (
                      <TableHead colSpan={6} className="!font-medium">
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
                     * A receipt can be voided as well as archived, and that still
                     * matters here: restoring a voided receipt puts a reversed sale
                     * back in the history, which is not the same thing as putting a
                     * live one back. A job has no such state.
                     */
                    const isVoided = row.source === 'trx' && row.status === 'voided';
                    const units = trx.items.reduce((acc, curr) => acc + curr.qty, 0);
                    const itemsText = `${units} Units`;
                    const methodText = row.source === 'trx' ? row.trx!.paymentMethod : 'Order';
                    const totalText = `₱${trx.total.toFixed(2)}`;
                    /*
                      The live list's rule, kept identical here on purpose: a blank
                      customer is a walk-in, not a missing value, and it wears the
                      word the receipt prints. These are the same records, so a row
                      that read differently once it was archived would look like it
                      had changed.
                    */
                    const customerName = trx.customer.trim();
                    const customerText = customerName || 'Walk-in';
                    return (
                      <TableRow key={key} className="hover:bg-transparent">
                        <TableSelectCell>
                          <Checkbox
                            checked={selection.has(key)}
                            disabled={readOnly}
                            onChange={() => selection.toggle(key)}
                            aria-label={`Select ${refDisplay}`}
                          />
                        </TableSelectCell>
                        <TableCell className="text-ink-gray-6" recordLabel="Ref ID" title={cellTitle('Ref ID', refDisplay)}>
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="truncate">{refDisplay}</span>
                            {isVoided && (
                              <StatusLabel tone="gray" className="shrink-0">
                                Voided
                              </StatusLabel>
                            )}
                          </span>
                        </TableCell>
                        {/* Muted for a walk-in, ink for a named customer — the
                            live list's treatment, so an archived row reads the
                            same way it did before it was archived. */}
                        <TableCell
                          className={customerName ? 'text-ink-gray-8' : 'text-ink-gray-6'}
                          recordLabel="Customer" recordPrimary title={cellTitle('Customer', customerText)}
                        >
                          <TableRecordButton onClick={() => setViewing({ transaction: trx, reference: refDisplay })}>{customerText}</TableRecordButton>
                        </TableCell>
                        <TableCell className="text-ink-gray-6" recordLabel="Date" title={cellTitle('Date', trx.date)}>{trx.date}</TableCell>
                        <TableCell recordLabel="Items" title={cellTitle('Items', itemsText)}>
                          <span className="tabular-nums text-ink-gray-8">{itemsText}</span>
                        </TableCell>
                        <TableCell recordLabel="Method" title={cellTitle('Method', methodText)}><StatusLabel tone="accent">{methodText}</StatusLabel></TableCell>
                        <TableCell className="text-right tabular-nums text-ink-gray-8" recordLabel="Total" title={cellTitle('Total', totalText)}>{totalText}</TableCell>
                      </TableRow>
                    );
                  })}
                  {history.filteredRows.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={7} className="whitespace-normal py-12">
                        <EmptyState
                          title={
                            archive.isLoading
                              ? 'Loading the archive…'
                              : history.historySearchTerm
                                ? 'No archived entries match filters'
                                : 'Nothing archived'
                          }
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </div>
        </CardContent>

        {/* Only when there is more than one page — `totalPages` is the honest count. */}
        {history.totalPages > 1 && (
          <div className="border-t px-4 py-3">
            <Pagination page={page} limit={ARCHIVE_PAGE_SIZE} total={history.totalRows} onPageChange={setPage} />
          </div>
        )}
      </Card>

      {/*
        Restoring is not archiving in reverse, and the dialog says what it does
        rather than leaning on a word. "This action cannot be undone" would be
        wrong here twice over: it can be undone (archive it again), and nothing is
        being destroyed in the first place.
      */}
      <Modal isOpen={viewing !== null} onClose={() => setViewing(null)} title="Archived record details">
        {viewing && (
          <div className="space-y-3 wrap-anywhere text-sm">
            <p className="font-medium">{viewing.reference} · {viewing.transaction.customer.trim() || "Walk-in"}</p>
            <p>{viewing.transaction.date} · ₱{viewing.transaction.total.toFixed(2)}</p>
            <ul className="divide-y">
              {viewing.transaction.items.map((item, index) => (
                <li key={index} className="py-2">{item.qty} × {item.name}</li>
              ))}
            </ul>
          </div>
        )}
      </Modal>

      <DeleteConfirmModal
        isOpen={recordsToRestore.length > 0}
        itemLabels={recordsToRestore.map((record) => record.label)}
        isBusy={isRestoring}
        onClose={() => setRecordsToRestore([])}
        onConfirm={confirmRestoreSelected}
        title="Confirm Restore"
        verb="restore"
        note="These go back on the list they came from. Their stock and sales figures are not changed — restoring only clears the archive flag."
      />

      {/*
        The erase confirmation. It shares the live list's wording on purpose:
        a voided receipt is a voided receipt wherever it sits, so the one
        thing genuinely given up — the slip can no longer be reprinted — must
        be said in both places. The figures are named too, because restore is
        the action beside it and this moves neither of them.
      */}
      <DeleteConfirmModal
        isOpen={receiptsToDelete.length > 0}
        itemLabels={receiptsToDelete.map(saleRef)}
        isBusy={isDeleting}
        onClose={() => setReceiptsToDelete([])}
        onConfirm={confirmDeleteSelected}
        title="Confirm Delete"
        verb="delete"
        note="This permanently erases the receipt and cannot be undone — the receipt can no longer be reprinted afterwards. The stock and the sales figures are not changed: the void already returned them."
      />
    </>
  );
}
