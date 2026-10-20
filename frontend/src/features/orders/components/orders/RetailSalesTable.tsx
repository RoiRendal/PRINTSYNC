import { useEffect, useMemo, useState } from 'react';
import { Archive, Ban, Plus, RefreshCw, Trash2 } from '../../../../shared/components/ui/icons';
import type { Order, Transaction } from '../../types';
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
import { OrderListSwitch, type OrderListView } from './OrderListSwitch';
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

/**
 * What the confirmation names a custom order by.
 *
 * The customer, because that is how a job is thought about, plus the short
 * reference so it ties back to the row on screen — the Customer column shows
 * the name alone, so the reference is what tells two of the same customer's
 * jobs apart when a batch names several at once.
 */
const orderLabel = (order: Order) => {
  const ref = `#${order.id.replace('TRX-', '').slice(-8)}`;
  return order.customer ? `${order.customer} (${ref})` : ref;
};

/**
 * One row the archive square will take off the list.
 *
 * The two kinds go through different endpoints — a receipt through
 * `POST /payments/transactions/:id/archive`, a custom order through
 * `POST /orders/:id/archive` — so the batch carries which is which rather than the
 * table re-deriving it from the id at archive time.
 */
interface ArchivableRecord {
  kind: 'receipt' | 'order';
  id: string;
  /** What the confirmation names it by. */
  label: string;
}

interface RetailSalesTableProps {
  /**
   * Which of the page's three lists is on screen, and the way to change it.
   *
   * The URL is the source of truth (see `useUrlFilter` in `OrdersPage`); this
   * table only renders the control. The switch used to sit on the page above
   * the card — the Boss asked for it in the table's toolbar, in a row of its
   * own above the search / refresh / void / delete / archive / add row, because it
   * decides which table is showing.
   */
  listView: OrderListView;
  onListViewChange: (view: OrderListView) => void;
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
 * ### Three actions, and every row has one
 *
 * The toolbar carries a square for each thing that can be done to a record in
 * this list:
 *
 *  - **Void** reverses a sale — the stock goes back and the record stays, marked
 *    voided, so the slip in the customer's hand still has something to be checked
 *    against. Offered for a `completed` sale only; there is nothing left to
 *    reverse on one that has already been voided. This is the "that was a
 *    mistake" action.
 *  - **Delete** erases a voided receipt for good. Offered for an
 *    already-voided walk-in receipt ONLY — never a live sale, never a custom
 *    order. This is the "that receipt has no use any more" action, the one the
 *    Boss asked for on top of voiding.
 *  - **Archive** takes the record off the list. Offered for **everything** — a
 *    receipt or a custom order, live or voided. It moves nothing: no stock is
 *    returned and no sale stops counting as revenue. This is the "clear out
 *    piled-up receipts" action, and it is the one the shop asked for.
 *
 * So every row is tickable, and the archive square acts on whatever is ticked.
 * The void and delete squares each narrow to their own half of the selection,
 * so a mixed batch cannot make either act on a row it would refuse.
 *
 * A delete is back in this toolbar, and it is only safe because of what void
 * already did. The delete this table used to carry ran on LIVE sales: it
 * reversed the sale first, which returned stock that had physically left the
 * shop months earlier, and then dropped the row out of revenue — so clearing a
 * list quietly rewrote the books, and archiving replaced it for that reason.
 * Erasing a receipt that is ALREADY voided does none of that: the stock went
 * back and the sale left revenue at the moment it was voided, so the delete
 * moves nothing and only removes the record. That is the only version on offer
 * here — the square stays dead unless a voided receipt is ticked, so this
 * screen cannot reach the live-sale path.
 */
export function RetailSalesTable({ listView, onListViewChange, onNewOrder, onRefresh, isRefreshing = false }: RetailSalesTableProps) {
  const { items: inventory } = useInventory();
  const { orders, archiveOrder } = useOrders();
  const { transactions, error: transactionError, voidTransaction, deleteTransaction, archiveTransaction } = usePOSTransactions({ inventory });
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

  const [recordsToArchive, setRecordsToArchive] = useState<ArchivableRecord[]>([]);
  const [isArchiving, setIsArchiving] = useState(false);
  /** Which of a batch could not be archived, and are therefore still in the list. */
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const [receiptsToDelete, setReceiptsToDelete] = useState<Transaction[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);
  /** Which of a batch could not be erased, and are therefore still in the list. */
  const [deleteError, setDeleteError] = useState<string | null>(null);

  /**
   * The ticked rows, split by what can be done to each.
   *
   * Read off `filteredRows` rather than the whole store list, and intersected
   * with the ticks, so an action can only ever name rows that are both on screen
   * and ticked — the guarantee `useRowSelection` gives, restated per action
   * because the void square takes only its own half of the selection while the
   * delete square takes all of it.
   */
  const selectedCompleted = history.filteredRows
    .filter((row) => row.source === 'trx' && row.status === 'completed' && selection.selectedIds.has(row.trx!.id))
    .map((row) => row.trx!);

  /** Every ticked row, tagged with the endpoint that will archive it. */
  const selectedArchivable: ArchivableRecord[] = history.filteredRows
    .filter((row) => selection.selectedIds.has(row.source === 'trx' ? row.trx!.id : row.order!.id))
    .map((row) =>
      row.source === 'trx'
        ? { kind: 'receipt' as const, id: row.trx!.id, label: saleRef(row.trx!) }
        : { kind: 'order' as const, id: row.order!.id, label: orderLabel(row.order!) },
    );

  /**
   * The ticked voided receipts — the only rows the delete square will take.
   *
   * Narrowed two ways, the same way `selectedCompleted` is: to walk-in
   * receipts (`source === 'trx'`, so a custom order in this list is never
   * offered for erasure — it has its own delete in the custom orders table)
   * and to `voided` rows only, because a live sale must be reversed before it
   * can be erased and this square deliberately refuses to be the thing that
   * reverses it. A mixed selection therefore deletes its voided receipts and
   * leaves the rest for the square that owns them.
   */
  const selectedVoidedReceipts = history.filteredRows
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
   * Captures the ticked records and opens the archive confirmation.
   *
   * Snapshotted for the same reason the void batch is: the list can refresh
   * underneath an open dialog, and the dialog has to name the records that were
   * actually ticked.
   */
  const openArchiveConfirm = () => {
    if (selectedArchivable.length === 0) return;
    setRecordsToArchive(selectedArchivable);
  };

  /**
   * Takes every record named in the confirmation off the list, one at a time.
   *
   * Each endpoint is single-row and a bulk route would be a backend change this
   * screen does not need, so the loop dispatches by kind.
   *
   * This loop can see its own failures, unlike the void one: both actions reject
   * per row rather than reporting through a store, so the records that survived
   * are known here rather than inferred from a re-read. That is what lets the
   * message name them, and a partial failure leave the user able to retry just
   * the ones still on screen.
   */
  const confirmArchiveSelected = async () => {
    if (recordsToArchive.length === 0 || isArchiving) return;
    const targets = recordsToArchive;
    setArchiveError(null);
    setIsArchiving(true);
    const failed: string[] = [];
    try {
      for (const record of targets) {
        try {
          if (record.kind === 'receipt') await archiveTransaction(record.id);
          else await archiveOrder(record.id);
        } catch {
          // Named the way the dialog named it, so the user can find the row that
          // is still there.
          failed.push(record.label);
        }
      }
    } finally {
      // A throw before the close below would otherwise leave Confirm spinning on
      // a dialog that never goes away.
      setIsArchiving(false);
    }
    setRecordsToArchive([]);
    selection.clear();

    if (failed.length > 0) {
      const verb = failed.length === 1 ? 'is' : 'are';
      setArchiveError(
        `We couldn't archive ${failed.length} of ${targets.length} records: ${failed.join(', ')}. ${failed.length === 1 ? 'It' : 'They'} ${verb} still in the list — please try again. If it keeps happening, contact your administrator.`,
      );
    }
  };

  /**
   * Captures the ticked voided receipts and opens the erase confirmation.
   *
   * Snapshotted for the same reason the other two batches are: the list can
   * refresh underneath an open dialog, and the dialog has to name the receipts
   * that were actually ticked.
   */
  const openDeleteConfirm = () => {
    if (selectedVoidedReceipts.length === 0) return;
    setReceiptsToDelete(selectedVoidedReceipts);
  };

  /**
   * Erases every receipt named in the confirmation, one at a time.
   *
   * The loop is the archive one's, not the void one's: `deleteTransaction`
   * rejects per row rather than reporting through the store, so a failure is
   * observed here and the receipts that survived can be named.
   *
   * Nothing is reversed on the way out. The sale is already voided — the only
   * state this square is offered for — so the stock went back and the sale left
   * revenue at the moment it was voided, and this loop only removes the record.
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
          await deleteTransaction(sale.id);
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

    if (failed.length > 0) {
      const verb = failed.length === 1 ? 'is' : 'are';
      setDeleteError(
        `We couldn't delete ${failed.length} of ${targets.length} receipts: ${failed.join(', ')}. ${failed.length === 1 ? 'It' : 'They'} ${verb} still in the list — please try again. If it keeps happening, contact your administrator.`,
      );
    }
  };

  return (
    <>
      {transactionError && <InlineAlert message={transactionError} className="text-2xs" />}
      {voidError && <InlineAlert message={voidError} onDismiss={() => setVoidError(null)} className="text-2xs" />}
      {archiveError && <InlineAlert message={archiveError} onDismiss={() => setArchiveError(null)} className="text-2xs" />}
      {deleteError && <InlineAlert message={deleteError} onDismiss={() => setDeleteError(null)} className="text-2xs" />}

      <Card padding="none" className="overflow-hidden">
        {/*
          Two stacked rows — the list switch in a row of its own above the
          toolbar row — so the header is a column at every breakpoint. The
          `md:flex-row` it used to carry would sit the switch BESIDE the
          toolbar row instead of above it.
        */}
        <CardHeader className="mb-0 flex-col gap-3 border-b p-4">
          {/*
            The switch used to sit on the page above this card. It moved into
            the toolbar because it decides which of the three tables is
            showing, and the other two tables carry the same control — so the
            user is never on a screen with no way back to the others.
          */}
          <OrderListSwitch value={listView} onChange={onListViewChange} />
          <div className={TOOLBAR_ROW_CLASS}>
            <SearchInput className={TOOLBAR_SEARCH_WIDTH_CLASS} aria-label="Filter transaction history" value={history.historySearchTerm} onChange={(e) => history.setHistorySearchTerm(e.target.value)} />
            {/*
              Re-reads the sales history. To the LEFT of the action squares —
              the rule for every table that has one — so the toolbar reads
              search, refresh, void, delete, archive, add.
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

              The glyph is a crossed circle, not the bin it used to be. Three
              removal controls now sit side by side and the bin is the one that
              ERASES — the delete square carries it — so leaving it on the
              reversible action would have made the pair impossible to tell
              apart, and "which of these destroys the record" is the one
              question this toolbar has to answer at a glance.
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
              The erase control, and the bin the void square deliberately is
              not. It lights up only when a VOIDED walk-in receipt is ticked —
              the rows whose reversal has already happened, so erasing one
              moves no stock and changes no revenue; it only removes the record.
              A live sale never lights it, because the live-sale delete this
              table once had was given up on purpose (see the note on the
              component below), and a custom order is not a receipt at all.

              Disabled until something qualifies, like the other two squares:
              the hover title is the only place the user sees *why*, so the
              affordance is discoverable rather than appearing from nowhere.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={selectedVoidedReceipts.length === 0}
              onClick={openDeleteConfirm}
              aria-label={selectedVoidedReceipts.length > 0 ? `Delete ${selectedVoidedReceipts.length} selected receipt${selectedVoidedReceipts.length === 1 ? '' : 's'}` : 'Delete selected receipts'}
              title={selectedVoidedReceipts.length === 0 ? 'Tick the voided sales you want to delete first.' : `Delete ${selectedVoidedReceipts.length} receipt${selectedVoidedReceipts.length === 1 ? '' : 's'}`}
              className="shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            {/*
              The archive control, and the table's way of clearing out piled-up
              records. It lights up for ANY ticked row — a receipt or a custom
              order, live or voided — because archiving works the same for every
              kind: the row leaves the list and nothing else moves.

              It deliberately does NOT reverse a sale or release an order's stock.
              Deleting did, and that is wrong for the record this control exists
              for: an old receipt whose goods went out months ago. Returning that
              stock would overstate what is on the shelf, and removing the sale
              outright would drop it out of revenue.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={selectedArchivable.length === 0}
              onClick={openArchiveConfirm}
              aria-label={selectedArchivable.length > 0 ? `Archive ${selectedArchivable.length} selected record${selectedArchivable.length === 1 ? '' : 's'}` : 'Archive selected records'}
              title={selectedArchivable.length === 0 ? 'Tick the records you want to archive first.' : `Archive ${selectedArchivable.length} record${selectedArchivable.length === 1 ? '' : 's'}`}
              className="shrink-0"
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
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
                  {/* A customer name clips rather than wraps, like every other
                      cell; the column is sized to a comfortable name and the
                      tooltip carries anything longer. */}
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
                        aria-label="Select all sales on this page"
                      />
                    </TableSelectHead>
                    {/*
                      When rows are ticked the whole header collapses to just the
                      "# items selected" message (ERPNext item-list behaviour) — every
                      column label disappears. The span covers every data column, so
                      the message reads as the row's own heading rather than as a
                      label for whichever column it happens to sit under.
                    */}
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
                     * Every row is tickable, because everything here can be
                     * deleted — a receipt, a job, whatever state it is in. The
                     * status only decides two things the row itself shows: whether
                     * it is marked "Voided", and (through `selectedCompleted`)
                     * whether a tick can ALSO be used for a reversal.
                     */
                    const isVoided = row.source === 'trx' && row.status === 'voided';
                    /*
                      Built once each and handed to both the cell and its tooltip,
                      so what the tooltip completes is exactly what the row shows.
                    */
                    const units = trx.items.reduce((acc, curr) => acc + curr.qty, 0);
                    const itemsText = `${units} Units`;
                    const methodText = row.source === 'trx' ? row.trx!.paymentMethod : 'Order';
                    const totalText = `₱${trx.total.toFixed(2)}`;
                    /*
                      A blank customer is a walk-in, not a missing value: the
                      column is `not null default ''`, and the receipt prints the
                      same word for it (see `PrintableDocumentView`), so the list
                      and the paper agree about an anonymous sale. Split so the
                      cell can ink a real name and mute the placeholder.
                    */
                    const customerName = trx.customer.trim();
                    const customerText = customerName || 'Walk-in';
                    return (
                      <TableRow key={key} className="cursor-pointer" onClick={() => history.selectTransaction(trx)}>
                        {/*
                          The tick has to stop here. The whole row opens the detail
                          modal, and without this a click on the box would open the
                          modal on top of the tick the user was aiming for.
                        */}
                        <TableSelectCell onClick={(event) => event.stopPropagation()}>
                          <Checkbox
                            checked={selection.has(key)}
                            onChange={() => selection.toggle(key)}
                            aria-label={`Select ${refDisplay}`}
                          />
                        </TableSelectCell>
                        <TableCell className="text-ink-gray-6" title={cellTitle('Ref ID', refDisplay)}>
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
                        {/*
                          Muted for a walk-in, ink for a named customer: a name is
                          information, the placeholder is the absence of it — the
                          same distinction the orders table draws for its own
                          customer column.
                        */}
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
                <p className="text-3xs font-regular text-ink-gray-6">Reference ID</p>
                <p className="tabular-nums text-2xs font-regular">#{history.selectedTransaction.id}</p>
              </div>
              <div className="space-y-0.5 text-right">
                <p className="text-3xs font-regular text-ink-gray-6">Date &amp; Time</p>
                <p className="text-2xs font-medium">{history.selectedTransaction.date}</p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-3xs font-regular text-ink-gray-6">Items Purchased</p>
              <div className="max-h-36 space-y-1 overflow-y-auto pr-1 scrollbar-hide">
                {history.selectedTransaction.items.map((item, idx) => (
                  <div key={`${item.id}-${idx}`} className="flex items-center justify-between rounded-xl border p-2 text-2xs">
                    <div className="min-w-0 flex-1 pr-2">
                      <p className="truncate font-regular text-ink-gray-8">{item.name}</p>
                      <p className="text-3xs text-ink-gray-6">{item.qty} × ₱{item.price.toFixed(2)}</p>
                    </div>
                    <p className="shrink-0 tabular-nums font-medium">₱{(item.price * item.qty).toFixed(2)}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1 border-t pt-3 text-2xs text-ink-gray-6">
              <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">₱{history.selectedTransaction.subtotal.toFixed(2)}</span></div>
              {(history.selectedTransaction.discount ?? 0) > 0 && <div className="flex justify-between"><span>Discount</span><span className="tabular-nums">−₱{(history.selectedTransaction.discount ?? 0).toFixed(2)}</span></div>}
              {/*
                A custom-order row carries the printing charge it was rung up
                with. Shown here so the panel's figures add up — the row's
                subtotal is the items value, and this is what sits between it
                and the total.
              */}
              {(history.selectedTransaction.printingCost ?? 0) > 0 && (
                <div className="flex justify-between"><span>Printing cost</span><span className="tabular-nums">+₱{(history.selectedTransaction.printingCost ?? 0).toFixed(2)}</span></div>
              )}
              <div className="flex justify-between"><span>VAT ({history.selectedTransaction.vatRatePercent ?? 12}%)</span><span className="tabular-nums">₱{history.selectedTransaction.tax.toFixed(2)}</span></div>
              <div className="mt-2 flex items-center justify-between border-t pt-2">
                <span className="text-2xs font-regular text-ink-gray-8">Total Amount</span>
                <span className="tabular-nums text-sm font-medium text-ink-gray-8">₱{history.selectedTransaction.total.toFixed(2)}</span>
              </div>
              <div className="mt-2 flex items-center justify-between rounded-xl bg-[var(--color-surface-gray-2)] p-2 dark:bg-[var(--app-tint-gray)]">
                <span className="text-3xs font-regular text-ink-gray-8">Payment</span>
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
        The void confirmation, and it has to say "void" everywhere.

        It routes through the shared delete dialog, which is titled "Confirm
        Deletion" and asks "Are you sure you want to delete?" by default. A void is
        not a delete — the record stays and the stock comes back — so those words
        told the user the row was about to be destroyed, which is the opposite of
        what happens and the reason a cashier would refuse to use the control. The
        title, the verb and the closing sentence are all overridden, and the
        closing sentence says what actually happens rather than "this cannot be
        undone", which is true of a void but reads as a warning about destruction.
      */}
      <DeleteConfirmModal
        isOpen={salesToVoid.length > 0}
        itemLabels={salesToVoid.map(saleRef)}
        isBusy={isVoiding}
        onClose={() => setSalesToVoid([])}
        onConfirm={confirmVoidSelected}
        title="Confirm Void"
        verb="void"
        note="The sale is voided and the stock it used is returned to inventory. The record stays in the history, marked voided — and a void cannot be reversed."
      />

      {/*
        The archive confirmation, and it says "archive" everywhere for the same
        reason the void one says "void".

        The closing sentence is what makes this control trustworthy: it states
        outright that stock and sales figures do not move. Both of the destructive
        paths used to move them — deleting returned a sale's stock and dropped it
        out of revenue — so a user clearing out old receipts had no way to know
        that tidying a list was quietly rewriting their books. Archiving does not,
        and the dialog says so.

        It can now name where they go, because the Archived view exists: the promise
        "you can bring these back" points at a real control. Before that view
        shipped, this sentence deliberately stopped short of it rather than pointing
        at a button that did not exist.
      */}
      <DeleteConfirmModal
        isOpen={recordsToArchive.length > 0}
        itemLabels={recordsToArchive.map((record) => record.label)}
        isBusy={isArchiving}
        onClose={() => setRecordsToArchive([])}
        onConfirm={confirmArchiveSelected}
        title="Confirm Archive"
        verb="archive"
        note="These leave the list. Their stock and sales figures are not changed, and nothing is deleted — you can put them back from the Archived view."
      />

      {/*
        The delete confirmation — the one of the three for which the shared
        dialog's default wording ("this cannot be undone") is the whole truth,
        which is why it is scoped to voided receipts: the reversal has already
        happened, so what is destroyed is only the record. The note says so in
        the same breath, because a user who just watched the void square
        promise "the stock it used is returned" is entitled to know that
        erasing the receipt moves nothing further — and that the slip can no
        longer be reprinted, which is the one thing genuinely given up.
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
