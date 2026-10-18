import { useState } from 'react';
import { RefreshCw, Undo } from '../../../../shared/components/ui/icons';
import type { Order, Transaction } from '../../types';
import {
  Button, Card, CardContent, CardHeader, Checkbox, DeleteConfirmModal,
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
 */
export function ArchivedRecordsTable({ listView, onListViewChange, onRefresh, isRefreshing = false }: ArchivedRecordsTableProps) {
  const { items: inventory } = useInventory();
  const archive = useArchivedRecords();
  const [page, setPage] = useState(1);
  const [recordsToRestore, setRecordsToRestore] = useState<ArchivedRecord[]>([]);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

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
        ? { kind: 'receipt' as const, id: row.trx!.id, label: saleRef(row.trx!) }
        : { kind: 'order' as const, id: row.order!.id, label: orderLabel(row.order!) },
    );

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
          await archive.restoreRecord(record);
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
      setRestoreError(
        `We couldn't restore ${failed.length} of ${targets.length} records: ${failed.join(', ')}. ${failed.length === 1 ? 'It' : 'They'} ${verb} still in the archive — please try again. If it keeps happening, contact your administrator.`,
      );
    }
  };

  const isBusy = isRefreshing || archive.isLoading;

  return (
    <>
      {archive.error && <InlineAlert message={archive.error} className="text-2xs" />}
      {restoreError && <InlineAlert message={restoreError} onDismiss={() => setRestoreError(null)} className="text-2xs" />}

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
              The restore control — the only action this screen has. Disabled until
              something is ticked; the hover title is the only place the user sees
              *why*, so the affordance is discoverable rather than appearing from
              nowhere on the first tick.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={selected.length === 0}
              onClick={openRestoreConfirm}
              aria-label={selected.length > 0 ? `Restore ${selected.length} selected record${selected.length === 1 ? '' : 's'}` : 'Restore selected records'}
              title={selected.length === 0 ? 'Tick the records you want to restore first.' : `Restore ${selected.length} record${selected.length === 1 ? '' : 's'}`}
              className="shrink-0"
            >
              <Undo className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </CardHeader>

        <CardContent>
          <div aria-busy={isBusy} className={isBusy ? 'opacity-60' : undefined}>
            <TableContainer className="rounded-none border-0 bg-transparent">
              <Table>
                <colgroup>
                  <col style={{ width: '44px' }} />
                  <col style={{ width: '190px' }} />
                  {/* The customer column, sized and placed exactly as the live
                      list's is — these are the same records, so a column that sat
                      somewhere else would read as a different one. */}
                  <col style={{ width: '160px' }} />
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
                            onChange={() => selection.toggle(key)}
                            aria-label={`Select ${refDisplay}`}
                          />
                        </TableSelectCell>
                        <TableCell className="text-ink-gray-6" title={cellTitle('Ref ID', refDisplay)}>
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
                          title={cellTitle('Customer', customerText)}
                        >
                          {customerText}
                        </TableCell>
                        <TableCell className="text-ink-gray-6" title={cellTitle('Date', trx.date)}>{trx.date}</TableCell>
                        <TableCell title={cellTitle('Items', itemsText)}>
                          <span className="tabular-nums text-ink-gray-8">{itemsText}</span>
                        </TableCell>
                        <TableCell title={cellTitle('Method', methodText)}><StatusLabel tone="accent">{methodText}</StatusLabel></TableCell>
                        <TableCell className="text-right tabular-nums text-ink-gray-8" title={cellTitle('Total', totalText)}>{totalText}</TableCell>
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
    </>
  );
}
