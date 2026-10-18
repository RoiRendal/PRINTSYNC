import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { DeleteConfirmModal, Pagination } from '../../../shared/components/ui';
import { ApiError } from '../../../shared/api/errors';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { OrderDetailModal } from '../components/orders/OrderDetailModal';
import { OrdersTable } from '../components/orders/OrdersTable';
import { ArchivedRecordsTable } from '../components/orders/ArchivedRecordsTable';
import { RetailSalesTable } from '../components/orders/RetailSalesTable';
import { readOrderConflict } from '../api/ordersApi';
import { useOrderFilters } from '../hooks/useOrderFilters';
import { useOrders } from '../../../app/stores/useOrderStore';
import { useUrlFilter } from '../../../shared/hooks/useUrlFilter';
import type { Order, OrderStatus } from '../types';
import { workPhases } from '../components/orders/PhaseProgress';

export default function Orders() {
  const { orders, total, page, limit, isLoading, error, refresh, goToPage, updateOrder, deleteOrder, refreshOrder, setFilters } = useOrders();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchTerm, setSearchTerm] = useState('');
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
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [pendingOrderIds, setPendingOrderIds] = useState<ReadonlySet<string>>(() => new Set());
  const [ordersToDelete, setOrdersToDelete] = useState<Order[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);

  /*
   * Keep the server-side filter in step with the URL. Keyed on `statusParam`
   * (the URL value), so it fires once on arrival and once per real URL change —
   * never on every render. `setFilters` has no equality guard, so calling it from
   * a render loop would refetch the list in a storm; this does not.
   */
  useEffect(() => {
    setFilters({
      status: statusParam ? (statusParam as OrderStatus) : undefined,
      unpaid: unpaidParam === 'true' ? true : undefined,
    });
  }, [statusParam, unpaidParam, setFilters]);

  /** The order the till asked to have put back on screen, carried in the router state. */
  const reopenOrderId = (location.state as { openOrderId?: string } | null)?.openOrderId ?? null;

  /**
   * Puts the Order Production Detail dialog back on screen after a cancelled edit.
   *
   * Cancelling in the till navigates here carrying the order it was working on:
   * the dialog is where that detour began, so it is where the user lands. The
   * order list is a module-level store, so the row is normally still here and
   * the dialog opens without a round-trip; the fetch covers the case where a
   * background refresh moved the row out of the current filter.
   *
   * The request is honoured once and then cleared — the same discipline
   * `useOrderEditHydration` uses — so a later refresh cannot reopen a dialog the
   * user has already closed. The ref is what keeps that guarantee while the
   * clearing navigation is still in flight; it resets once the state is gone, so
   * cancelling the same order twice still works.
   */
  const honouredReopenId = useRef<string | null>(null);
  useEffect(() => {
    if (!reopenOrderId) {
      honouredReopenId.current = null;
      return;
    }
    if (honouredReopenId.current === reopenOrderId) return;
    honouredReopenId.current = reopenOrderId;

    // Drop the request without touching the query string: the status and view
    // filters live there and must survive the round trip.
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });

    const known = orders.find((order) => order.id === reopenOrderId);
    if (known) {
      setSelectedOrder(known);
      return;
    }
    refreshOrder(reopenOrderId)
      .then((order) => setSelectedOrder(order))
      .catch(() => setStatusError('That order could not be reopened. It may have been deleted.'));
  }, [reopenOrderId, orders, refreshOrder, navigate, location.pathname, location.search]);

  const filteredOrders = useOrderFilters(orders, {
    searchTerm,
    statusFilter,
    dateFrom,
    dateTo,
  });

  /*
   * Tick state lives on the page, not in the store: the store is a module-level
   * singleton shared with the POS screen, and a selection is a property of this
   * screen, not of the order data. The rows on offer are the filtered ones, so a
   * row hidden by the search box or the status filter cannot be deleted by
   * accident — see `useRowSelection` for why that intersection is the point.
   */
  const selection = useRowSelection(useMemo(() => filteredOrders.map((order) => order.id), [filteredOrders]));

  const markPending = (id: string, pending: boolean) =>
    setPendingOrderIds((previous) => {
      const next = new Set(previous);
      if (pending) next.add(id);
      else next.delete(id);
      return next;
    });

  const updateOrderStatusByStep = async (order: Order, direction: -1 | 1) => {
    const currentIndex = workPhases.indexOf(order.status);
    if (currentIndex < 0) return;
    const nextIndex = Math.max(0, Math.min(workPhases.length - 1, currentIndex + direction));
    if (nextIndex === currentIndex) return;
    const nextStatus = workPhases[nextIndex];
    if (!nextStatus) return;

    /*
     * The board applies this move the moment it is clicked, which makes a second
     * click on the same row much more tempting than it was when the row sat
     * unchanged until the server answered. A second click would send the same
     * `updatedAt` version twice, so the server would refuse the second write and
     * the board would report a conflict against the user's own first click.
     * Dropping the repeat while one is in flight is what prevents that.
     */
    if (pendingOrderIds.has(order.id)) return;
    markPending(order.id, true);

    try {
      // `order.updatedAt` is the version this board is showing. Sending it means
      // a phase change cannot land on top of an edit someone else made while
      // this row was on screen.
      await updateOrder(order.id, { status: nextStatus }, order.updatedAt);
      setStatusError(null);
      const refreshed = await refreshOrder(order.id);
      if (selectedOrder?.id === order.id) setSelectedOrder(refreshed);
    } catch (updateError) {
      // Worth saying out loud rather than only logging: the row the user clicked
      // was out of date, so their change was not applied — and now that the board
      // moves optimistically, the card visibly springs back, which needs the
      // reason attached to it.
      setStatusError(
        readOrderConflict(updateError)
          ? `Someone else changed ${order.customer}'s order first, so this move was not applied. The board has been refreshed — check the current phase and try again.`
          : updateError instanceof ApiError
            ? updateError.message
            : 'The order status could not be updated.',
      );
      // Show the other person's version rather than leaving stale phases on screen.
      await refresh();
    } finally {
      markPending(order.id, false);
    }
  };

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
          await deleteOrder(order.id);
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
      setStatusError(
        `${failed.length} of ${targets.length} orders could not be deleted: ${failed.join(', ')}. The rest were removed.`,
      );
    }
  };

  const handleEditOrder = (order: Order) => {
    /*
     * `returnTo` carries this list's own URL — filters included — so Cancel in
     * the till can come back to the same view instead of a bare `/orders`.
     */
    navigate('/pos', {
      state: { editOrderId: order.id, returnTo: `${location.pathname}${location.search}` },
    });
  };

  /**
   * Re-reads one order and keeps the open modal in step with it.
   *
   * `refreshOrder` from the store updates the LIST's row, but the detail modal
   * renders from `selectedOrder` — a separate copy taken when the row was
   * opened. Recording a payment refreshed the store and left the modal showing
   * the pre-payment figures, so the new balance only appeared after closing and
   * reopening it. Writing the fresh row back into `selectedOrder` is what makes
   * "Total Paid" and "Balance Due" move the moment the payment is recorded.
   *
   * Guarded on the id because the fetch is asynchronous: the user can close this
   * modal (or open a different order) while it is in flight, and the answer must
   * not land on whatever happens to be open by then.
   */
  const refreshSelectedOrder = async (id: string) => {
    const refreshed = await refreshOrder(id);
    setSelectedOrder((current) => (current?.id === id ? refreshed : current));
    return refreshed;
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
  const [listView, setListView] = useUrlFilter('view', 'custom');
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
   * What the switch should report. Derived rather than passing `listView` straight
   * through, because that is `string | null` — the URL can carry no `view` at all,
   * or one this page does not know — and a switch whose value matches no option
   * renders with nothing selected. This collapses every unrecognised value onto
   * `custom`, which is also what the page renders in that case.
   */
  const activeView = isArchived ? 'archived' : isRetail ? 'retail' : 'custom';

  return (
    <div className="space-y-5">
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
        />
      ) : isRetail ? (
        // No mode to ask for here: Retail is what the till opens as.
        <RetailSalesTable
          listView={activeView}
          onListViewChange={setListView}
          onNewOrder={() => navigate('/pos')}
          onRefresh={refresh}
          isRefreshing={isLoading}
        />
      ) : (
        <>
          {statusError && <InlineAlert message={statusError} onDismiss={() => setStatusError(null)} />}

          {/* 6 data columns — Order ID through Balance — plus the select column. */}
          {/*
            The skeleton is for the first paint only. `isLoading` is also what
            `refresh()` sets, so this used to blank the status chips, the date
            range and the order-detail dialog along with the rows on every
            refresh. With rows already on screen the list dims instead.
          */}
          {isLoading && orders.length === 0 ? (
            <TableSkeleton columns={6} className="min-h-64" />
          ) : error && orders.length === 0 ? (
            <ErrorState message={error} onRetry={refresh} className="min-h-64" />
          ) : (
            <>
              {/*
                Every way of narrowing this list now lives in the table's
                toolbar: the status and payment filters are its two dropdowns,
                the date range its two date fields (page state rendered by the
                table beside the search box), and the search box itself. None of
                it sits up here any more — the page's only own controls are the
                dialogs.
              */}
              <OrdersTable
                orders={filteredOrders}
                listView={activeView}
                onListViewChange={setListView}
                searchTerm={searchTerm}
                onSearchTermChange={setSearchTerm}
                statusFilter={statusFilter}
                onStatusFilterChange={setStatusParam}
                unpaidOnly={isUnpaidFilter}
                onUnpaidOnlyChange={(unpaidOnly) => setUnpaidParam(unpaidOnly ? 'true' : '')}
                // The date range's values stay on the page — they feed
                // `useOrderFilters` below alongside the search term — but the
                // controls now live in the table's toolbar, beside the search
                // box, with the status and payment dropdowns.
                dateFrom={dateFrom}
                onDateFromChange={setDateFrom}
                dateTo={dateTo}
                onDateToChange={setDateTo}
                onSelectOrder={setSelectedOrder}
                // The custom-orders "+" opens the till already switched to Custom,
                // so a job ticket does not begin with a mode change.
                onNewOrder={() => navigate('/pos', { state: { posMode: 'custom' } })}
                onRefresh={refresh}
                isRefreshing={isLoading}
                onDeleteSelected={openDeleteConfirm}
                selection={selection}
                pendingOrderIds={pendingOrderIds}
                // Handed over only when there is more than one page: the band
                // belongs to the pager, so passing an empty one would leave a
                // stray strip under the last row.
                footer={total > limit ? <Pagination page={page} limit={limit} total={total} onPageChange={goToPage} /> : undefined}
              />

              <OrderDetailModal
                order={selectedOrder}
                onClose={() => setSelectedOrder(null)}
                onEditOrder={handleEditOrder}
                onAdvancePhase={updateOrderStatusByStep}
                onRefreshOrder={refreshSelectedOrder}
              />

              <DeleteConfirmModal
                isOpen={ordersToDelete.length > 0}
                itemLabels={ordersToDelete.map((order) => order.customer)}
                isBusy={isDeleting}
                onClose={() => setOrdersToDelete([])}
                onConfirm={confirmDeleteSelected}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
