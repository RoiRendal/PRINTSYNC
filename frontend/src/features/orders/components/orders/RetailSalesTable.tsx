import { useEffect, useMemo, useState } from 'react';
import { Archive, Ban, Plus, RefreshCw, Trash2, ChevronLeft, ChevronRight } from '../../../../shared/components/ui/icons';
import type { Transaction } from '../../types';
import {
  Badge, Button, Card, CardContent, CardHeader, Checkbox, DeleteConfirmModal, Modal,
  Pagination, SearchInput, StatusLabel, Table, TableBody, TableCell, TableContainer, ViewSelect,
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
import { usePaymentStore } from '../../../../app/stores/usePaymentStore';
import { usePOSHistory } from '../../hooks/usePOSHistory';
import { usePOSTransactions } from '../../hooks/usePOSTransactions';
import { printDocument, usePOSReceipts } from '../../hooks/usePOSReceipts';
import { OrderListSwitch, type OrderListView } from './OrderListSwitch';
import { ReceiptModal } from '../pos/ReceiptModal';
import type { ViewShape } from '../../../../shared/components/ui';
import { addDays, addMonths, formatDayTitle, formatMonthTitle, formatWeekTitle, isSameMonth, monthGridDays, toDateKey, today, weekDays, WEEKDAY_LABELS } from '../../../../shared/lib/calendar';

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
  layout: 'list' | 'month' | 'week';
  onLayoutChange: (layout: ViewShape) => void;
  cursor: Date;
  onCursorChange: (date: Date) => void;
  branchScope?: string;
  readOnly?: boolean;
}

/**
 * The retail-sales list, transplanted from the POS terminal.
 *
 * It used to be `POSHistoryView`, rendered as the second half of a
 * Terminal/History toggle on `/pos`. The toggle is the thing the Boss liked; the
 * POS was the wrong place for it. Sales are a RECORD, and a record belongs with
 * the other records on the Orders page — not behind a switch on the screen you
 * ring the next sale up on.
 *
 * ### Receipts only — custom orders live in their own table
 *
 * This list once carried custom orders alongside the receipts, merged into one
 * timeline. The Boss had them removed: a job already appears in the Custom
 * Orders table, and a record showing up in two lists on one page reads as a
 * duplication — the panel's first question, and a fair one. So this reads the
 * till's transactions and nothing else. `usePOSHistory` still merges the two
 * kinds, because the Archived view legitimately shows both kinds of archived
 * record; here it is handed no orders at all, and the row-shaping conditionals
 * that used to serve jobs are gone rather than left as dead branches.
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
 * The toolbar carries a square for each thing that can be done to a receipt in
 * this list:
 *
 *  - **Void** reverses a sale — the stock goes back and the record stays, marked
 *    voided, so the slip in the customer's hand still has something to be checked
 *    against. Offered for a `completed` sale only; there is nothing left to
 *    reverse on one that has already been voided. This is the "that was a
 *    mistake" action.
 *  - **Delete** erases a voided receipt for good. Offered for an
 *    already-voided walk-in receipt ONLY — never a live sale. This is the "that
 *    receipt has no use any more" action, the one the Boss asked for on top of
 *    voiding.
 *  - **Archive** takes the receipt off the list. Offered for every row, live or
 *    voided. It moves nothing: no stock is returned and no sale stops counting
 *    as revenue. This is the "clear out piled-up receipts" action, and it is the
 *    one the shop asked for.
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
export function RetailSalesTable({ listView, onListViewChange, onNewOrder, onRefresh, isRefreshing = false, layout, onLayoutChange, cursor, onCursorChange, branchScope, readOnly = false }: RetailSalesTableProps) {
  /*
   * The whole shelf, never the Inventory table's page.
   *
   * Every receipt line is looked up here to put the catalogue's figures back on
   * a line the record only names. Reading `useInventory().items` made that
   * lookup see one page: a receipt for an item sitting on page two was treated
   * as "the catalogue no longer carries it" — its line fell back to the recorded
   * unit price, a synthesised sku and no image or category — so the SAME
   * receipt showed different money depending on where the Inventory table
   * happened to be paged. The catalogue store is the same whole-shelf read the
   * till sells against, and it is primed at sign-in, so it needs no loading
   * form of its own here.
   */
  const { items: inventory, refresh: refreshInventory } = useCatalog();
  const { transactions, error: transactionError, voidTransaction, deleteTransaction, archiveTransaction } = usePOSTransactions({ inventory, branchScope });
  /** Every piece of paper this list can reopen, frozen at the moment of sale. */
  const receipts = usePOSReceipts();
  useEffect(() => { void refreshInventory(); }, [branchScope, refreshInventory]);

  const [historyPage, setHistoryPage] = useState(1);
  const history = usePOSHistory({
    transactions,
    /*
      No orders, deliberately. `usePOSHistory` still merges both kinds because
      the Archived view legitimately shows them together, but a custom order
      has its own table on this very page — the Boss had it taken out of this
      list so a job never appears in two places at once. The rows that come
      back are therefore all `source: 'trx'`, and every row-shaping branch
      below reads that as a fact rather than defending against the other kind.
    */
    orders: [],
    inventory,
    page: historyPage,
    pageSize: layout === 'list' ? HISTORY_PAGE_SIZE : Math.max(1, transactions.length),
  });

  const calendarDays = layout === 'month' ? monthGridDays(cursor) : weekDays(cursor);
  const calendarSales = useMemo(() => {
    const query = history.historySearchTerm.trim().toLowerCase();
    const byDate = new Map<string, Transaction[]>();
    for (const row of history.rows) {
      if (row.source !== 'trx') continue;
      const sale = row.trx!;
      if (query && !sale.id.toLowerCase().includes(query) && !sale.customer.toLowerCase().includes(query) && !sale.items.some((item) => item.name.toLowerCase().includes(query))) continue;
      const bucket = byDate.get(sale.date) ?? [];
      bucket.push(sale);
      byDate.set(sale.date, bucket);
    }
    return byDate;
  }, [history.rows, history.historySearchTerm]);
  const [daySalesDialog, setDaySalesDialog] = useState<{ date: Date; sales: Transaction[] } | null>(null);

  const selection = useRowSelection(
    useMemo(
      () => history.selectableRows.map((row) => row.trx!.id),
      [history.selectableRows],
    ),
  );

  const [salesToVoid, setSalesToVoid] = useState<Transaction[]>([]);
  const [isVoiding, setIsVoiding] = useState(false);
  /** Which of a batch could not be reversed. Distinct from the store's own
   *  `transactionError`, which reports a load/void failure generically. */
  const [voidError, setVoidError] = useState<string | null>(null);

  const [receiptsToArchive, setReceiptsToArchive] = useState<Transaction[]>([]);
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
    .filter((row) => row.status === 'completed' && selection.selectedIds.has(row.trx!.id))
    .map((row) => row.trx!);

  /** Every ticked receipt — the archive square acts on all of them. */
  const selectedArchivable: Transaction[] = history.filteredRows
    .filter((row) => selection.selectedIds.has(row.trx!.id))
    .map((row) => row.trx!);

  /**
   * The ticked voided receipts — the only rows the delete square will take.
   *
   * `voided` only, because a live sale must be reversed before it can be
   * erased and this square deliberately refuses to be the thing that reverses
   * it. A mixed selection therefore deletes its voided receipts and leaves the
   * rest for the square that owns them. (Every row here is a walk-in receipt —
   * custom orders live in their own table — so there is no kind to narrow by.)
   */
  const selectedVoidedReceipts = history.filteredRows
    .filter((row) => row.status === 'voided' && selection.selectedIds.has(row.trx!.id))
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
        await voidTransaction(sale.id, branchScope === 'all' ? sale.branchId : undefined);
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
      showErrorToast(`${failed.length} of ${targets.length} sales could not be voided. See the page message for affected sales.`);
      setVoidError(
        `${failed.length} of ${targets.length} sales could not be voided: ${names}. ${failed.length === 1 ? 'It is' : 'They are'} still completed — try again.`,
      );
      return;
    }
    setVoidError(null);
  };

  /**
   * Captures the ticked receipts and opens the archive confirmation.
   *
   * Snapshotted for the same reason the void batch is: the list can refresh
   * underneath an open dialog, and the dialog has to name the receipts that were
   * actually ticked.
   */
  const openArchiveConfirm = () => {
    if (selectedArchivable.length === 0) return;
    setReceiptsToArchive(selectedArchivable);
  };

  /**
   * Takes every receipt named in the confirmation off the list, one at a time.
   *
   * The endpoint is single-row and a bulk route would be a backend change this
   * screen does not need.
   *
   * This loop can see its own failures, unlike the void one: archiving rejects
   * per row rather than reporting through a store, so the receipts that survived
   * are known here rather than inferred from a re-read. That is what lets the
   * message name them, and a partial failure leave the user able to retry just
   * the ones still on screen.
   */
  const confirmArchiveSelected = async () => {
    if (receiptsToArchive.length === 0 || isArchiving) return;
    const targets = receiptsToArchive;
    setArchiveError(null);
    setIsArchiving(true);
    const failed: string[] = [];
    try {
      for (const sale of targets) {
        try {
          await archiveTransaction(sale.id, branchScope === 'all' ? sale.branchId : undefined);
        } catch {
          // Named the way the dialog named it, so the user can find the row that
          // is still there.
          failed.push(saleRef(sale));
        }
      }
    } finally {
      // A throw before the close below would otherwise leave Confirm spinning on
      // a dialog that never goes away.
      setIsArchiving(false);
    }
    setReceiptsToArchive([]);
    selection.clear();

    if (failed.length > 0) {
      const verb = failed.length === 1 ? 'is' : 'are';
      showErrorToast(`${failed.length} of ${targets.length} sales could not be archived. See the page message for affected sales.`);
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
          await deleteTransaction(sale.id, branchScope === 'all' ? sale.branchId : undefined);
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
      showErrorToast(`${failed.length} of ${targets.length} receipts could not be deleted. See the page message for affected receipts.`);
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
            <ViewSelect value={layout} onChange={onLayoutChange} ariaLabel="Retail sales view" shapes={['list', 'month', 'week']} className="shrink-0" />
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
              disabled={readOnly || selectedCompleted.length === 0}
              onClick={openVoidConfirm}
              aria-label={selectedCompleted.length > 0 ? `Void ${selectedCompleted.length} selected sale${selectedCompleted.length === 1 ? '' : 's'}` : 'Void selected sales'}
              title={selectedCompleted.length === 0 ? 'Tick the completed sales you want to void first.' : `Void ${selectedCompleted.length} sale${selectedCompleted.length === 1 ? '' : 's'}`}
              className={layout === 'list' ? 'shrink-0' : 'hidden'}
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
              disabled={readOnly || selectedVoidedReceipts.length === 0}
              onClick={openDeleteConfirm}
              aria-label={selectedVoidedReceipts.length > 0 ? `Delete ${selectedVoidedReceipts.length} selected receipt${selectedVoidedReceipts.length === 1 ? '' : 's'}` : 'Delete selected receipts'}
              title={selectedVoidedReceipts.length === 0 ? 'Tick the voided sales you want to delete first.' : `Delete ${selectedVoidedReceipts.length} receipt${selectedVoidedReceipts.length === 1 ? '' : 's'}`}
              className={layout === 'list' ? 'shrink-0' : 'hidden'}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            {/*
              The archive control, and the table's way of clearing out piled-up
              receipts. It lights up for ANY ticked row — live or voided —
              because archiving works the same for every receipt: the row leaves
              the list and nothing else moves.

              It deliberately does NOT reverse a sale. Deleting did, and that is
              wrong for the record this control exists for: an old receipt whose
              goods went out months ago. Returning that stock would overstate
              what is on the shelf, and removing the sale outright would drop it
              out of revenue.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={readOnly || selectedArchivable.length === 0}
              onClick={openArchiveConfirm}
              aria-label={selectedArchivable.length > 0 ? `Archive ${selectedArchivable.length} selected record${selectedArchivable.length === 1 ? '' : 's'}` : 'Archive selected records'}
              title={selectedArchivable.length === 0 ? 'Tick the records you want to archive first.' : `Archive ${selectedArchivable.length} record${selectedArchivable.length === 1 ? '' : 's'}`}
              className={layout === 'list' ? 'shrink-0' : 'hidden'}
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
              disabled={readOnly}
              onClick={onNewOrder}
              aria-label="New POS Order"
              title="New POS Order"
              className="shrink-0"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
          {layout !== 'list' && (() => {
            const current = today();
            const showingToday = layout === 'month'
              ? cursor.getFullYear() === current.getFullYear() && cursor.getMonth() === current.getMonth()
              : weekDays(cursor).some((day) => toDateKey(day) === toDateKey(current));
            const period = layout === 'month' ? 'month' : 'week';
            return <div className={`${TOOLBAR_ROW_CLASS} border-t pt-3`}>
              <div className="flex min-w-0 items-center gap-1">
                <Button type="button" variant="secondary" size="icon" aria-label={`Previous ${period}`} title={`Previous ${period}`} onClick={() => onCursorChange(layout === 'month' ? addMonths(cursor, -1) : addDays(cursor, -7))}><ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" /></Button>
                <span aria-live="polite" className="min-w-36 px-2 text-center text-sm font-medium text-ink-gray-8">{layout === 'month' ? formatMonthTitle(cursor) : formatWeekTitle(cursor)}</span>
                <Button type="button" variant="secondary" size="icon" aria-label={`Next ${period}`} title={`Next ${period}`} onClick={() => onCursorChange(layout === 'month' ? addMonths(cursor, 1) : addDays(cursor, 7))}><ChevronRight className="h-3.5 w-3.5" aria-hidden="true" /></Button>
              </div>
              <div className="grow" />
              <Button type="button" variant="secondary" onClick={() => onCursorChange(current)} disabled={showingToday} title={showingToday ? 'This period is already on screen.' : 'Go to today'}>Today</Button>
            </div>;
          })()}
        </CardHeader>
        {layout === 'list' ? <CardContent>
          {/* A refresh dims the rows rather than deleting the card. */}
          <div aria-busy={isRefreshing} className={isRefreshing ? 'opacity-60' : undefined}>
            <TableContainer className="rounded-none border-0 bg-transparent">
              <Table compact>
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
                    const trx = row.trx!;
                    const key = row.trx!.id;
                    const refDisplay = saleRef(row.trx!);
                    /*
                     * Every row is tickable, because every receipt here can be
                     * archived, whatever state it is in. The status only decides
                     * two things the row itself shows: whether it is marked
                     * "Voided", and (through `selectedCompleted`) whether a tick
                     * can ALSO be used for a reversal.
                     */
                    const isVoided = row.status === 'voided';
                    /*
                      Built once each and handed to both the cell and its tooltip,
                      so what the tooltip completes is exactly what the row shows.
                    */
                    const units = trx.items.reduce((acc, curr) => acc + curr.qty, 0);
                    const itemsText = `${units} Units`;
                    const methodText = row.trx!.paymentMethod;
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
                            disabled={readOnly}
                            onChange={() => selection.toggle(key)}
                            aria-label={`Select ${refDisplay}`}
                          />
                        </TableSelectCell>
                        <TableCell className="text-ink-gray-6" recordLabel="Ref ID" title={cellTitle('Ref ID', refDisplay)}>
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
                          recordLabel="Customer" recordPrimary title={cellTitle('Customer', customerText)}
                        >
                          <TableRecordButton onClick={() => history.selectTransaction(trx)}>{customerText}</TableRecordButton>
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
                        <EmptyState title={history.historySearchTerm ? 'No entries match filters' : 'No retail sales yet'} />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </div>
        </CardContent> : <CardContent>
          <div className="grid grid-cols-4 gap-1.5 md:hidden" role="group" aria-label={`Retail sales by ${layout === 'month' ? 'month' : 'week'}`}>
            {calendarDays.map((day) => {
              const key = toDateKey(day);
              const sales = calendarSales.get(key) ?? [];
              const dateText = `${WEEKDAY_LABELS[day.getDay()]} ${day.getDate()}`;
              return <button key={key} type="button" data-date={key} onClick={() => setDaySalesDialog({ date: day, sales })} aria-current={key === toDateKey(today()) ? 'date' : undefined} aria-label={`${formatDayTitle(day)}, ${sales.length} ${sales.length === 1 ? 'sale' : 'sales'}`} className={`flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg border p-1 text-xs tabular-nums text-ink-gray-8 hover:bg-app-state-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink-gray-7 ${layout === 'month' && !isSameMonth(day, cursor) ? 'text-ink-gray-5' : ''} ${key === toDateKey(today()) ? 'border-ink-gray-7' : 'border-app-line'}`}>
                <span className="truncate">{dateText}</span>
                <span className="text-ink-gray-6">{sales.length} {sales.length === 1 ? 'sale' : 'sales'}</span>
              </button>;
            })}
          </div>
          <div className="hidden md:block">
          <div className="mb-2 grid grid-cols-7" aria-hidden="true">{WEEKDAY_LABELS.map((label) => <div key={label} className="px-2 pb-1 text-2xs font-medium uppercase tracking-wide text-ink-gray-6">{label}</div>)}</div>
          <div className="grid grid-cols-7 border-l border-t border-app-line" role="group" aria-label={`Retail sales by ${layout === 'month' ? 'month' : 'week'}`}>
            {calendarDays.map((day) => {
              const key = toDateKey(day);
              const sales = calendarSales.get(key) ?? [];
              const currentMonth = layout !== 'month' || isSameMonth(day, cursor);
              const isToday = key === toDateKey(today());
              return <div key={key} data-date={key} className={`min-h-24 min-w-0 rounded-md border border-app-line p-2 md:min-h-24 md:rounded-none md:border-0 md:border-b md:border-r md:p-1 ${layout === 'week' ? 'md:min-h-72' : ''} ${!currentMonth ? 'text-ink-gray-5 md:bg-surface-gray-1' : ''}`}>
                <div className="mb-1 flex items-center justify-between gap-1 text-xs text-ink-gray-6">
                  <span className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1 tabular-nums ${isToday ? 'font-medium text-ink-gray-9 outline outline-1 outline-ink-gray-7' : ''}`}>{day.getDate()}</span>
                  <span className="ml-auto text-2xs">{sales.length || ''}</span>
                </div>
                <div className={`space-y-1 ${layout === 'week' ? 'md:max-h-64 md:overflow-y-auto' : ''}`}>
                  {sales.slice(0, layout === 'month' ? 9 : undefined).map((sale) => <button key={sale.id} type="button" onClick={() => history.selectTransaction(sale)} aria-label={`${saleRef(sale)}, ${sale.customer.trim() || 'Walk-in'}, ${sale.total.toFixed(2)}`} className="block min-h-8 w-full truncate rounded px-1.5 py-1 text-left text-2xs text-ink-gray-8 hover:bg-app-state-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink-gray-7 md:min-h-0 md:bg-app-surface-raised">{saleRef(sale)} · ₱{sale.total.toFixed(2)}</button>)}
                  {layout === 'month' && sales.length > 9 && <button type="button" onClick={() => setDaySalesDialog({ date: day, sales })} aria-label={`Show all ${sales.length} sales on ${key}`} className="min-h-8 rounded px-1.5 text-left text-2xs text-ink-gray-6 hover:bg-app-state-hover hover:text-ink-gray-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink-gray-7 md:min-h-0">+{sales.length - 9} more</button>}
                </div>
              </div>;
            })}
          </div>
          </div>
          <Modal isOpen={daySalesDialog !== null} onClose={() => setDaySalesDialog(null)} title={daySalesDialog ? formatDayTitle(daySalesDialog.date) : 'Sales for the day'} maxWidth="max-w-sm">
            <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1 scrollbar-hide">
              {daySalesDialog?.sales.length ? daySalesDialog.sales.map((sale) => <button key={sale.id} type="button" onClick={() => { setDaySalesDialog(null); history.selectTransaction(sale); }} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-app-line px-3 py-2 text-left hover:bg-app-state-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink-gray-7">
                <span className="min-w-0"><span className="block truncate text-sm font-medium text-ink-gray-8">{saleRef(sale)}</span><span className="block truncate text-xs text-ink-gray-6">{sale.customer.trim() || 'Walk-in'}</span></span>
                <span className="shrink-0 text-sm tabular-nums text-ink-gray-8">₱{sale.total.toFixed(2)}</span>
              </button>) : <EmptyState title={history.historySearchTerm ? 'No sales match filters' : 'No retail sales'} />}
            </div>
          </Modal>
        </CardContent>}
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
                View Receipt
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
        isOpen={receiptsToArchive.length > 0}
        itemLabels={receiptsToArchive.map(saleRef)}
        isBusy={isArchiving}
        onClose={() => setReceiptsToArchive([])}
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
