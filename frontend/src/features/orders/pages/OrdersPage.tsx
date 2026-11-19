import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { showErrorToast, showSuccessToast } from '../../../shared/lib/toast';
import { DeleteConfirmModal, Pagination } from '../../../shared/components/ui';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { OrderDetailModal } from '../components/orders/OrderDetailModal';
import { OrdersTable } from '../components/orders/OrdersTable';
import { OrdersCalendar } from '../components/calendar/OrdersCalendar';
import { ORDER_VIEW_SHAPES } from '../components/orders/ordersView';
import { ArchivedRecordsTable } from '../components/orders/ArchivedRecordsTable';
import { RetailSalesTable } from '../components/orders/RetailSalesTable';
import { formatOrderRef } from '../../../shared/lib/orderRef';
import { ordersApi } from '../api/ordersApi';
import { useTableSearch } from '../../../shared/hooks/useTableSearch';
import { TableSearchStatus } from '../../../shared/components/feedback/TableSearchStatus';
import { useOrders } from '../../../app/stores/useOrderStore';
import { useUrlFilter } from '../../../shared/hooks/useUrlFilter';
import { usePersistentView } from '../../../shared/hooks/usePersistentView';
import { parseDateKey, toDateKey, today } from '../../../shared/lib/calendar';
import type { Order, OrderStatus } from '../types';
import type { ScheduleFilter } from '../components/orders/orderFilterOptions';
import { useAuth } from '../../../app/stores/useAuthStore';
import { useBranches } from '../../../shared/hooks/useBranches';
import { BranchScopeBar } from '../../../shared/components/BranchScopeBar';
import { withBranchScope } from '../../../shared/lib/branchScope';
import type { OrderCalendarAnchor, OrderCalendarEvent } from '@printsync/shared-types';

export default function Orders() {
  const { orders, total, page, limit, isLoading, error, refresh, goToPage, deleteOrder, archiveOrder, setFilters } = useOrders();
  const navigate = useNavigate();
  const location = useLocation();
  const [, setSearchParams] = useSearchParams();
  const [searchTerm, setSearchTerm] = useState('');
  const [listView, setListView] = useUrlFilter('view', 'custom');
  const [layout, setLayout] = usePersistentView('layout', 'orders-layout', 'list', ORDER_VIEW_SHAPES);
  // The URL is the one source of truth for the status filter. The param is read
  // here and written by the filter dropdown in the table's toolbar; "All statuses"
  // deletes the param so the URL stays clean (`/orders`, not `/orders?status=All`).
  const [statusParam, setStatusParam] = useUrlFilter('status', 'All');
  const statusFilter = (statusParam ?? 'All') as OrderStatus | 'All';
  /*
   * The unpaid filter, like the status filter, lives in the URL: the Workspace's
   * "Unpaid orders" card deep-links here with `?unpaid=true`, and the URL is the
   * one source of truth for what the list is narrowed to. The dropdown toggles
   * between 'true' and '' (empty deletes the param), so the URL stays clean when
   * the filter is off.
   */
  const [unpaidParam, setUnpaidParam] = useUrlFilter('unpaid', '');
  const isUnpaidFilter = unpaidParam === 'true';
  /*
   * The three scheduling filters the Workspace's tiles link through
   * (`?due=today`, `?overdue=true`, `?open=true`). Three params rather than one,
   * because that is the shape the server reads — the toolbar's single dropdown is
   * a view onto them, not a fourth vocabulary, and picking an option clears the
   * other two so the URL never carries a combination the server refuses.
   *
   * Without this, a tile would open a list that silently ignored the filter and
   * showed every order — the exact lie the tile's count was meant to end.
   */
  const [dueParam, setDueParam] = useUrlFilter('due', '');
  const [overdueParam, setOverdueParam] = useUrlFilter('overdue', '');
  const [openParam, setOpenParam] = useUrlFilter('open', '');
  /*
   * The branch scope. It arrives from the Workspace's tiles (`?branch=all`) and is
   * changeable here for an account that may cross branches, because a list that is
   * longer than the reader expects and says nothing about why reads as a broken
   * list. Absent means "the caller's own branch", which is what the server assumes.
   */
  const [branchParam, setBranchParam] = useUrlFilter('branch', '');
  const branchScope = branchParam || undefined;
  const { currentUser } = useAuth();
  const isHeadOffice = currentUser?.canViewAllBranches === true;
  const readOnlyScope = branchScope === 'all' && !isHeadOffice;
  const { branches } = useBranches();
  const scheduleFilter: ScheduleFilter =
    dueParam === 'today' ? 'due' : overdueParam === 'true' ? 'overdue' : openParam === 'true' ? 'open' : 'all';
  const setScheduleFilter = (next: ScheduleFilter) => {
    setDueParam(next === 'due' ? 'today' : '');
    setOverdueParam(next === 'overdue' ? 'true' : '');
    setOpenParam(next === 'open' ? 'true' : '');
  };
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [ordersToDelete, setOrdersToDelete] = useState<Order[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);
  const [ordersToArchive, setOrdersToArchive] = useState<Order[]>([]);
  const [isArchiving, setIsArchiving] = useState(false);

  /*
   * A phase is no longer moved from this screen. The Orders table's dialog is a
   * read-only glance since the Boss asked for its arrows to go, so the move —
   * with its version token, in-flight guard and conflict sentence — lives in
   * `useOrderPhaseAdvance` on the order's own page alone. Nothing here may write
   * a status; the screen that did carries no dead half of it any more.
   */

  /*
   * Keep the server-side filter in step with the URL. Keyed on `statusParam`
   * (the URL value), so it fires once on arrival and once per real URL change —
   * never on every render. `setFilters` has no equality guard, so calling it from
   * a render loop would refetch the list in a storm; this does not.
   */
  const orderFilters = useMemo(() => ({
    status: statusParam ? (statusParam as OrderStatus) : undefined,
    unpaid: unpaidParam === 'true' ? true : undefined,
    dueToday: dueParam === 'today' ? true : undefined,
    overdue: overdueParam === 'true' ? true : undefined,
    openOnly: openParam === 'true' ? true : undefined,
    branch: branchScope,
  }), [statusParam, unpaidParam, dueParam, overdueParam, openParam, branchScope]);
  useEffect(() => {
    void setFilters(orderFilters);
  }, [orderFilters, setFilters]);

  const loadSearchPage = useCallback(
    (query: { page: number; limit: number }) => ordersApi.list({ ...orderFilters, ...query }),
    [orderFilters],
  );
  const matches = useCallback((order: Order, query: string) => {
    const orderDate = order.date.slice(0, 10);
    return (statusFilter === 'All' || order.status === statusFilter) &&
      (!dateFrom || orderDate >= dateFrom) &&
      (!dateTo || orderDate <= dateTo) &&
      (!query || [order.customer, order.id, formatOrderRef(order.id), order.item].some((value) => value.toLowerCase().includes(query)));
  }, [statusFilter, dateFrom, dateTo]);
  const pageOrders = useMemo(() => orders.filter((order) => matches(order, '')), [orders, matches]);
  const isCustomTable = listView !== 'retail' && listView !== 'archived' && layout === 'list';
  const searchResults = useTableSearch({
    query: isCustomTable ? searchTerm : '',
    rows: orders, total, page, limit, goToPage, load: loadSearchPage, matches,
  });
  const filteredOrders = searchTerm.trim() ? searchResults.rows : pageOrders;

  /*
   * Tick state lives on the page, not in the store: the store is a module-level
   * singleton shared with the POS screen, and a selection is a property of this
   * screen, not of the order data. The rows on offer are the filtered ones, so a
   * row hidden by the search box or the status filter cannot be deleted by
   * accident — see `useRowSelection` for why that intersection is the point.
   */
  const selection = useRowSelection(useMemo(() => filteredOrders.map((order) => order.id), [filteredOrders]));

  /**
   * Captures the ticked orders and opens the confirmation.
   *
   * The rows are snapshotted here rather than read back off `selection` when the
   * user confirms: the list can refresh underneath an open dialog, and the dialog
   * has to name the rows that were actually ticked, not whatever happens to be
   * selected by the time Confirm gets clicked.
   */
  const openDeleteConfirm = () => {
    const ids = [...selection.selectedIds];
    if (ids.length === 0) return;
    setOrdersToDelete(filteredOrders.filter((order) => ids.includes(order.id)));
  };

  /**
   * Deletes every order named in the confirmation.
   *
   * One row at a time on purpose: `deleteOrder` is a single-row endpoint, and
   * adding a bulk route to the API would be a backend change this screen does not
   * need. The loop reports *which* rows survived rather than just how many, so a
   * partial failure leaves the user able to retry — the rows that did delete are
   * gone from the list, so their ticks go with them.
   */
  const confirmDeleteSelected = async () => {
    if (ordersToDelete.length === 0 || isDeleting) return;
    const targets = ordersToDelete;
    setStatusError(null);
    setIsDeleting(true);
    const failed: string[] = [];
    try {
      for (const order of targets) {
        try {
          await deleteOrder(order.id, branchScope === 'all' ? order.branchId : undefined);
          if (selectedOrder?.id === order.id) setSelectedOrder(null);
        } catch {
          // Named by customer rather than by id: the id means nothing to the
          // person reading this, and they need to know which job to retry.
          failed.push(order.customer);
        }
      }
    } finally {
      // A throw before the close below would otherwise leave Confirm spinning
      // on a dialog that never goes away.
      setIsDeleting(false);
    }
    setOrdersToDelete([]);
    selection.clear();

    if (failed.length > 0) {
      if (targets.length > failed.length) showSuccessToast(`${targets.length - failed.length} orders deleted`);
      showErrorToast(`${failed.length} of ${targets.length} orders could not be deleted. See the page message for affected orders.`);
      setStatusError(
        `${failed.length} of ${targets.length} orders could not be deleted: ${failed.join(', ')}. The rest were removed.`,
      );
    } else {
      showSuccessToast(targets.length === 1 ? 'Order deleted' : `${targets.length} orders deleted`);
    }
  };

  /**
   * Captures the ticked orders and opens the archive confirmation.
   *
   * The delete flow's shape exactly — snapshot the ticked rows, because the
   * list can refresh underneath an open dialog and the dialog has to name the
   * orders that were actually ticked.
   */
  const openArchiveConfirm = () => {
    const ids = [...selection.selectedIds];
    if (ids.length === 0) return;
    setOrdersToArchive(filteredOrders.filter((order) => ids.includes(order.id)));
  };

  /**
   * Archives every order named in the confirmation.
   *
   * The delete loop's shape, on purpose: one row at a time, per-row failures
   * named, the same snapshot. What it deliberately does NOT do is move stock.
   * Deleting returns a job's stock, which is right for a mistake and wrong for
   * a delivered job whose goods went out with the customer — returning it
   * would overstate the shelf. Archiving only clears the flag, so a finished
   * job can be taken off the board without pretending anything is back in
   * stock, and the row can be brought back from the Archived view.
   */
  const confirmArchiveSelected = async () => {
    if (ordersToArchive.length === 0 || isArchiving) return;
    const targets = ordersToArchive;
    setStatusError(null);
    setIsArchiving(true);
    const failed: string[] = [];
    try {
      for (const order of targets) {
        try {
          await archiveOrder(order.id, branchScope === 'all' ? order.branchId : undefined);
          if (selectedOrder?.id === order.id) setSelectedOrder(null);
        } catch {
          // Named by customer rather than by id, the way the dialog named
          // them — the person reading this needs to know which job to retry.
          failed.push(order.customer);
        }
      }
    } finally {
      // A throw before the close below would otherwise leave Confirm spinning
      // on a dialog that never goes away.
      setIsArchiving(false);
    }
    setOrdersToArchive([]);
    selection.clear();

    if (failed.length > 0) {
      if (targets.length > failed.length) showSuccessToast(`${targets.length - failed.length} orders archived`);
      showErrorToast(`${failed.length} of ${targets.length} orders could not be archived. See the page message for affected orders.`);
      setStatusError(
        `${failed.length} of ${targets.length} orders could not be archived: ${failed.join(', ')}. The rest were taken off the list.`,
      );
    } else {
      showSuccessToast(targets.length === 1 ? 'Order archived' : `${targets.length} orders archived`);
    }
  };

  /**
   * The whole record, on its own page.
   *
   * The list's own URL travels with the navigation — filters included — so the
   * page's "Back to Orders" lands on the list the reader was working in rather
   * than on a bare `/orders`.
   *
   * It replaces both of the hand-offs this page used to make: the till's edit
   * flow starts on the order's own page now (where the whole record is), so this
   * screen no longer sends anything to the till and no longer has an order sent
   * back to it.
   */
  const handleSeeFull = (order: Order) => {
    navigate(withBranchScope(`/orders/${order.id}`, branchScope), {
      state: { from: `${location.pathname}${location.search}` },
    });
  };

  /**
   * Opening a job from the calendar — a chip, or a row inside a busy day's list.
   *
   * It goes to the order's own page, exactly as "See Full Details" does, and for
   * the same reason: the page IS the record. The calendar used to fetch the order
   * first and open the quick-look dialog over the grid, which meant a second way
   * in that stopped where the page starts, a network round trip the grid had no
   * business making, and its own failure line ("That order could not be opened")
   * on a screen whose job is to show days.
   *
   * The calendar's own URL travels with it — cursor, layout, filters and all — so
   * the order page's "Back to Orders" lands on the grid the reader was reading
   * rather than on a bare list.
   */
  const handleOpenCalendarEvent = (event: OrderCalendarEvent) => {
    navigate(withBranchScope(`/orders/${event.id}`, branchScope), {
      state: { from: `${location.pathname}${location.search}` },
    });
  };

  /*
   * Which list this page is showing.
   *
   * The same control the Boss asked for by name — a SegmentedControl — kept in
   * the URL rather than in component state, matching the status filter directly
   * below it: the browser's back button then walks back through the tabs, and a
   * link to "the retail sales" is a link that works.
   *
   * The control now lives in each table's toolbar, in a row of its own above
   * the search / refresh / delete / add row. It used to sit on the page above
   * the three tables; it moved because the switch decides which table is on
   * screen, so it belongs to the table — and all three carry it, so there is
   * never a screen with no way to the other two lists.
   */
  const isRetail = listView === 'retail';
  /*
   * The archive is a third list rather than a mode of either one, because it holds
   * BOTH kinds: a receipt and a job are archived for the same reason and restored
   * the same way, so splitting them across the two tabs would mean clearing out
   * old records in two places. Passing `activeView` to all three tables below is
   * what keeps this honest — the switch reports whichever of the three is
   * actually on screen, in every one of their toolbars.
   */
  const isArchived = listView === 'archived';
  /*
   * How the Custom Orders list is DRAWN, which is a different question from which
   * list is showing. `view` was already spent on the latter, so this axis gets its
   * own param rather than overloading one: `/orders?view=custom&layout=month`.
   *
   * `parseViewShape` is given the set this page can actually draw, so a stale
   * bookmark carrying `?layout=image` falls back to the table instead of handing
   * the page a shape it has no renderer for.
   */
  const isCalendar = layout === 'month' || layout === 'week';
  /*
   * Which date places a job on the grid. `due` is the default and is therefore
   * absent from the URL — a plain link means "the promise date", which is what a
   * production calendar is for. `created` is the other reading: what was taken
   * that day, rather than what is owed that day.
   */
  const [anchorParam, setAnchor] = useUrlFilter('anchor', 'due');
  const anchor: OrderCalendarAnchor = anchorParam === 'created' ? 'created' : 'due';
  /*
   * Which period the calendar is drawing, as a day inside it. The param is
   * deleted when it points at today, so a plain `/orders?layout=month` always
   * means "this month" and a shared link only carries a cursor when the reader
   * actually moved.
   */
  const todayKey = toDateKey(today());
  const [cursorParam, setCursorParam] = useUrlFilter('cursor', todayKey);
  const cursor = parseDateKey(cursorParam ?? '') ?? today();
  const handleCursorChange = (date: Date) => setCursorParam(toDateKey(date));
  /*
   * What the switch should report. Derived rather than passing `listView` straight
   * through, because that is `string | null` — the URL can carry no `view` at all,
   * or one this page does not know — and a switch whose value matches no option
   * renders with nothing selected. This collapses every unrecognised value onto
   * `custom`, which is also what the page renders in that case.
   */
  const activeView = isArchived ? 'archived' : isRetail ? 'retail' : 'custom';

  /*
   * One line for the page's own sentences — a bulk action that could not
   * finish, and nothing else. The phase move's conflicts used to arrive here
   * too; that write happens on the order's page now, and its sentence is shown
   * beside the card it belongs to.
   */
  const statusMessage = statusError;
  const dismissStatusMessage = () => setStatusError(null);

  return (
    <div className="space-y-5">
      {isHeadOffice && (
        <BranchScopeBar
          value={branchScope}
          onChange={(next) => setBranchParam(next ?? '')}
          branches={branches}
          ownBranchId={currentUser?.branchId ?? null}
        />
      )}
      {/*
        Every way of narrowing and of choosing a list now lives in the table's
        own toolbar: the list switch in a row of its own above the toolbar row,
        the status and payment filters as its two dropdowns, the date range its
        two date fields (page state rendered by the table beside the search
        box), and the search box itself. None of it sits up here any more — the
        page's only own controls are the dialogs.
      */}
      {/*
        Retail sales need none of this page's own state — the status filter, the
        date range, the search box and the summary cards are all properties of
        the CUSTOM-ORDERS list, and showing them over a table of till receipts
        would be four controls that do nothing. So the two lists are siblings,
        not a shared frame with a table swapped inside it.
      */}
      {isArchived ? (
        /*
         * The archive needs none of this page's state either — no status filter, no
         * date range, no summary cards. `onRefresh` is passed so a restore, which
         * puts a record back on one of the OTHER two lists, can tell this page to
         * re-read them.
         */
        <ArchivedRecordsTable
          listView={activeView}
          onListViewChange={setListView}
          onRefresh={refresh}
          isRefreshing={isLoading}
          branchScope={branchScope}
          readOnly={readOnlyScope}
        />
      ) : isRetail ? (
        // No mode to ask for here: Retail is what the till opens as.
        <RetailSalesTable
          listView={activeView}
          onListViewChange={setListView}
          onNewOrder={() => navigate(withBranchScope('/pos', branchScope === 'all' ? currentUser?.branchId ?? undefined : branchScope))}
          layout={layout === 'month' || layout === 'week' ? layout : 'list'}
          onLayoutChange={setLayout}
          cursor={cursor}
          onCursorChange={handleCursorChange}
          branchScope={branchScope}
          readOnly={readOnlyScope}
        />
      ) : (
        <>
          {!isCalendar && error && orders.length > 0 && (
            <InlineAlert message={`${error} Showing the last loaded orders.`} />
          )}
          {statusMessage && <InlineAlert message={statusMessage} onDismiss={dismissStatusMessage} />}

          {/*
            The calendar is a second way to draw the SAME list, so it sits in the
            same place and keeps the same switch. It owns its own read (a date
            window, not a page) and therefore its own loading and error states —
            the store's `orders` below belong to the table and are not consulted
            here.
          */}
          {isCalendar ? (
            <OrdersCalendar
              layout={layout === 'week' ? 'week' : 'month'}
              onLayoutChange={setLayout}
              listView={activeView}
              onListViewChange={setListView}
              cursor={cursor}
              onCursorChange={handleCursorChange}
              anchor={anchor}
              onAnchorChange={setAnchor}
              // The narrowing controls the table already had. The calendar reads
              // the same records, so a filter set on one screen is visible and
              // changeable on the other rather than applying invisibly.
              searchTerm={searchTerm}
              onSearchTermChange={setSearchTerm}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusParam}
              unpaidOnly={isUnpaidFilter}
              onUnpaidOnlyChange={(unpaidOnly) => setUnpaidParam(unpaidOnly ? 'true' : '')}
              branchScope={branchScope}
              // The calendar reads the same filters as the list, from the same URL
              // parameters. A view that ignored one of them would show a different
              // board under the same controls.
              scheduleFilter={scheduleFilter}
              onScheduleFilterChange={setScheduleFilter}
              onOpenEvent={handleOpenCalendarEvent}
            />
          ) : /* 6 data columns — Order ID through Balance — plus the select column. */
          /*
            The skeleton is for the first paint only. `isLoading` is also what
            `refresh()` sets, so this used to blank the status chips, the date
            range and the order-detail dialog along with the rows on every
            refresh. With rows already on screen the list dims instead.
          */
          isLoading && orders.length === 0 ? (
            <TableSkeleton columns={6} className="min-h-64" />
          ) : error && orders.length === 0 ? (
            <ErrorState message={error} onRetry={refresh} className="min-h-64" />
          ) : (
            <>
              <TableSearchStatus {...searchResults} />
              {/*
                Every way of narrowing this list now lives in the table's
                toolbar: the status and payment filters are its two dropdowns,
                the date range its two date fields (page state rendered by the
                table beside the search box), and the search box itself. None of
                it sits up here any more — the page's only own controls are the
                dialogs.
              */}
              <OrdersTable
                readOnly={readOnlyScope}
                onClearFilters={() => {
                  setSearchTerm(''); setDateFrom(''); setDateTo('');
                  setSearchParams(params => {
                    const next = new URLSearchParams(params);
                    for (const key of ['status', 'unpaid', 'due', 'overdue', 'open', 'branch']) next.delete(key);
                    return next;
                  });
                }}
                orders={filteredOrders}
                listView={activeView}
                onListViewChange={setListView}
                layout={layout}
                onLayoutChange={setLayout}
                searchTerm={searchTerm}
                onSearchTermChange={setSearchTerm}
                statusFilter={statusFilter}
                onStatusFilterChange={setStatusParam}
                unpaidOnly={isUnpaidFilter}
                onUnpaidOnlyChange={(unpaidOnly) => setUnpaidParam(unpaidOnly ? 'true' : '')}
                // The three scheduling parameters the Workspace's tiles carry,
                // shown as one dropdown so the reason a list is short is visible
                // and clearable.
                scheduleFilter={scheduleFilter}
                onScheduleFilterChange={setScheduleFilter}
                dateFrom={dateFrom}
                onDateFromChange={setDateFrom}
                dateTo={dateTo}
                onDateToChange={setDateTo}
                onSelectOrder={setSelectedOrder}
                // The custom-orders "+" opens the till already switched to Custom,
                // so a job ticket does not begin with a mode change.
                onNewOrder={() => navigate(withBranchScope('/pos', branchScope === 'all' ? currentUser?.branchId ?? undefined : branchScope), { state: { posMode: 'custom' } })}
                onRefresh={refresh}
                isRefreshing={isLoading || searchResults.isSearching}
                onDeleteSelected={openDeleteConfirm}
                onArchiveSelected={openArchiveConfirm}
                selection={selection}
                // Handed over only when there is more than one page: the band
                // belongs to the pager, so passing an empty one would leave a
                // stray strip under the last row.
                footer={searchResults.total > limit ? <Pagination page={searchResults.page} limit={limit} total={searchResults.total} onPageChange={searchResults.goToPage} /> : undefined}
              />

              <OrderDetailModal
                order={selectedOrder}
                onClose={() => setSelectedOrder(null)}
                onSeeFull={handleSeeFull}
              />

              <DeleteConfirmModal
                isOpen={ordersToDelete.length > 0}
                itemLabels={ordersToDelete.map((order) => order.customer)}
                isBusy={isDeleting}
                onClose={() => setOrdersToDelete([])}
                onConfirm={confirmDeleteSelected}
              />

              {/*
                The archive confirmation, and it says "archive" everywhere for
                the same reason the delete one overrides the shared dialog's
                wording: this is not a deletion. The note is the part that
                makes the control trustworthy — it states outright that no
                stock is returned and nothing is destroyed, because a user who
                has just watched the delete square warn about permanence is
                entitled to know the difference between the two squares.
              */}
              <DeleteConfirmModal
                isOpen={ordersToArchive.length > 0}
                itemLabels={ordersToArchive.map((order) => order.customer)}
                isBusy={isArchiving}
                onClose={() => setOrdersToArchive([])}
                onConfirm={confirmArchiveSelected}
                title="Confirm Archive"
                verb="archive"
                note="These leave the list. Nothing is deleted and no stock is returned — you can put them back from the Archived view."
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
