import { useId, useMemo, useState, type ReactNode } from 'react';
import { Archive, Plus, RefreshCw, Trash2 } from '../../../../shared/components/ui/icons';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  DateField,
  SearchInput,
  Select,
  StatusLabel,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  TableRecordButton,
  TableSelectCell,
  TableSelectHead,
  ViewSelect,
  cellTitle,
} from '../../../../shared/components/ui';
import type { ViewShape } from '../../../../shared/components/ui';
import { ORDER_VIEW_SHAPES } from './ordersView';
import { phaseTone } from '../../utils/phaseTone';
import { formatSelectedCount } from '../../../../shared/lib/selectionLabels';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import type { RowSelection } from '../../../../shared/hooks/useRowSelection';
// The `#PS-…` reference rule now lives in shared/lib so the audit log names an
// order the same way this column does. It used to be written inline below.
import { formatOrderRef } from '../../../../shared/lib/orderRef';
import type { Order, OrderStatus } from '../../types';
import { isCustomOrder } from '../../utils/orderType';
import { OrderListSwitch, type OrderListView } from './OrderListSwitch';
import {
  SCHEDULE_FILTER_OPTIONS,
  STATUS_FILTER_OPTIONS,
  UNPAID_FILTER_OPTIONS,
  type ScheduleFilter,
} from './orderFilterOptions';

/**
 * The status and payment options live in `orderFilterOptions.ts`, because the
 * calendar renders the same two dropdowns: two drawings of one list must not
 * offer different choices.
 */

interface OrdersTableProps {
  orders: Order[];
  /**
   * Which of the page's three lists is on screen, and the way to change it.
   *
   * The URL is the source of truth for the value (see `useUrlFilter` in
   * `OrdersPage`); this table only renders the control for it, exactly as it
   * already does for the status and payment filters. The switch used to sit in
   * a row of its own above the card; the Boss asked for it in the table's
   * toolbar, so it now sits in a row of its own ABOVE the toolbar row — the
   * switch decides which table is showing, so it belongs to the table.
   */
  listView: OrderListView;
  onListViewChange: (view: OrderListView) => void;
  /**
   * How the board is drawn — `list` while this table is on screen, and the way
   * to ask for the other shape.
   *
   * The table renders the picker rather than the page, because the picker
   * decides what the table's own region contains: the same placement the till's
   * catalogue and the stock list give theirs. The calendar carries the same
   * control in its own toolbar, from the one `ORDER_VIEW_SHAPES` list, so the
   * two surfaces cannot offer different sets.
   */
  layout: ViewShape;
  onLayoutChange: (shape: ViewShape) => void;
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  /**
   * The status filter the page is applying, and the way to change it.
   *
   * The URL is the source of truth for the value (see `useUrlFilter` in
   * `OrdersPage`); this table only renders the control for it, exactly as it
   * already does for the search box. It used to be a row of pill buttons above
   * this card; the Boss asked for it as a dropdown in the toolbar instead, so
   * it now sits in the same region as the search box and Refresh.
   */
  statusFilter: OrderStatus | 'All';
  onStatusFilterChange: (value: OrderStatus | 'All') => void;
  /** Whether the list is narrowed to orders with a balance still due. */
  unpaidOnly: boolean;
  onUnpaidOnlyChange: (unpaidOnly: boolean) => void;
  /**
   * Which scheduling filter is on — `?due=today`, `?overdue=true`, `?open=true`.
   *
   * The Workspace's three tiles are links that carry one of those parameters, so
   * this control exists to show WHY the list is shorter than the board and to give
   * a way out. Without it, a reader who arrives from "Overdue 6" sees six rows, a
   * toolbar reading "All statuses / All payments", and no explanation — which
   * reads as a broken list rather than a filtered one.
   *
   * One dropdown for three parameters rather than three controls, because the
   * server refuses `due` and `overdue` together: they are mutually exclusive, and
   * a control that lets you pick both would only produce a 400.
   */
  scheduleFilter: ScheduleFilter;
  onScheduleFilterChange: (value: ScheduleFilter) => void;
  /**
   * The date range the page is applying, and the way to change it.
   *
   * Like the status and payment filters, the page owns the values (`dateFrom` /
   * `dateTo` state in `OrdersPage`) and this table only renders the controls —
   * the two fields used to sit in a row of their own above the card, and the
   * Boss asked for them beside the search box with the other narrowing
   * controls. They stay two single-date fields cross-bound through min/max,
   * not a range picker (see `DateField`).
   */
  dateFrom: string;
  onDateFromChange: (value: string) => void;
  dateTo: string;
  onDateToChange: (value: string) => void;
  onSelectOrder: (order: Order) => void;
  /** Opens the POS to ring up a new sale — the header's "+" control. */
  onNewOrder: () => void;
  /** Re-reads the current page of orders from the server. */
  onRefresh: () => void;
  /**
   * A refresh is in flight, so the rows are stale but still worth reading.
   *
   * The page dims them; the table only stops a second fetch landing on the
   * first. See `InventoryTable` for the full note.
   */
  isRefreshing?: boolean;
  readOnly?: boolean;
  /**
   * Deletes every ticked row. The table no longer deletes one row at a time: the
   * row's trash button was removed so a delete can only come from the header
   * control, which is the one place that can state how many rows it will take.
   */
  onDeleteSelected: () => void;
  /**
   * Archives every ticked row. Like the delete, it comes only from the header
   * control, which is the one place that can state how many rows it will take.
   *
   * Unlike the delete it moves nothing: the job leaves the list, no stock is
   * returned, and the row can be brought back from the Archived view. It is
   * the tool for a finished job the shop wants off the board — the delete is
   * the tool for a mistake. This is the affordance the Boss asked for when the
   * Retail Sales list stopped carrying jobs: archiving a job had nowhere left
   * to happen.
   */
  onArchiveSelected: () => void;
  /** Tick state, owned by the page. See `useRowSelection`. */
  selection: RowSelection;
  /** Rendered inside the card, below the table — the shared pagination control. */
  footer?: ReactNode;
  onClearFilters?: () => void;
}

export function OrdersTable({
  orders,
  listView,
  onListViewChange,
  layout,
  onLayoutChange,
  searchTerm,
  onSearchTermChange,
  statusFilter,
  onStatusFilterChange,
  unpaidOnly,
  onUnpaidOnlyChange,
  scheduleFilter,
  onScheduleFilterChange,
  dateFrom,
  onDateFromChange,
  dateTo,
  onDateToChange,
  onSelectOrder,
  onNewOrder,
  onRefresh,
  isRefreshing = false,
  readOnly = false,
  onDeleteSelected,
  onArchiveSelected,
  selection,
  footer,
  onClearFilters,
}: OrdersTableProps) {
  const { currencySymbol } = useBusinessBranding();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const orderedOrders = useMemo(
    () => [...orders].sort((left, right) => Number(left.status === 'Delivered') - Number(right.status === 'Delivered')),
    [orders],
  );
  const criteria = [
    statusFilter !== 'All' ? `Status: ${statusFilter}` : '',
    unpaidOnly ? 'Payment: unpaid' : '',
    scheduleFilter !== 'all' ? SCHEDULE_FILTER_OPTIONS.find(option => option.value === scheduleFilter)?.label : '',
    dateFrom ? `From: ${dateFrom}` : '',
    dateTo ? `To: ${dateTo}` : '',
    searchTerm ? `Search: ${searchTerm}` : '',
  ].filter(Boolean);
  const hasFilters = criteria.length > 0;
  const clearFilters = () => {
    if (onClearFilters) { onClearFilters(); return; }
    onStatusFilterChange('All'); onUnpaidOnlyChange(false); onScheduleFilterChange('all');
    onDateFromChange(''); onDateToChange(''); onSearchTermChange('');
  };
  return (
    <Card padding="none" className="orders-workspace overflow-hidden">
      <CardHeader className="mb-0 flex-col gap-3 border-b p-4">
        <OrderListSwitch value={listView} onChange={onListViewChange} />
        <div className="flex w-full flex-wrap items-center gap-2">
          <ViewSelect value={layout} onChange={onLayoutChange} shapes={ORDER_VIEW_SHAPES} ariaLabel="Orders view" className="shrink-0 max-sm:min-h-11 max-sm:h-11" />
          <SearchInput className="min-w-0 flex-1 basis-48 max-sm:h-11" value={searchTerm} onChange={(event) => onSearchTermChange(event.target.value)} aria-label="Search orders" />
          <Select
            aria-label="Filter by status"
            className="w-full sm:w-44 max-sm:h-11"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value as OrderStatus | 'All')}
          >
            {STATUS_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select>
          <Button className="max-sm:h-11" aria-expanded={filtersOpen} aria-controls={filtersId} onClick={() => setFiltersOpen(open => !open)}>
            More filters{hasFilters ? ` (${criteria.length})` : ''}
          </Button>
          <Button size="icon" className="max-sm:h-11 max-sm:w-11" onClick={onRefresh} aria-label="Refresh" title="Refresh orders" disabled={isRefreshing}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {!readOnly && <Button variant="primary" className="max-sm:h-11" onClick={onNewOrder} aria-label="New POS Order">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>}
          {!readOnly && <Button size="icon" className="max-sm:h-11 max-sm:w-11" onClick={onArchiveSelected} aria-label={`Archive ${selection.count} selected order${selection.count === 1 ? '' : 's'}`} title="Archive selected orders" disabled={selection.count === 0}>
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>}
          {!readOnly && <Button size="icon" className="max-sm:h-11 max-sm:w-11" onClick={onDeleteSelected} aria-label={`Delete ${selection.count} selected order${selection.count === 1 ? '' : 's'}`} title="Delete selected orders" disabled={selection.count === 0}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>}
        </div>
        <div id={filtersId} hidden={!filtersOpen} className="w-full">
          <div className="flex flex-wrap items-center gap-3 border-t pt-3">
          <label className="flex w-full flex-col gap-1 text-sm text-ink-gray-8 sm:w-36"><span>Payment</span><Select
            aria-label="Filter by payment"
            title="Payment status"
            className="w-full sm:w-36"
            value={unpaidOnly ? 'unpaid' : 'all'}
            onChange={(e) => onUnpaidOnlyChange(e.target.value === 'unpaid')}
          >
            {UNPAID_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select></label>
          <label className="flex w-full flex-col gap-1 text-sm text-ink-gray-8 sm:w-36"><span>Schedule</span><Select
            aria-label="Filter by schedule"
            className="w-full sm:w-36"
            value={scheduleFilter}
            onChange={(e) => onScheduleFilterChange(e.target.value as ScheduleFilter)}
          >
            {SCHEDULE_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select></label>
          <div className="grid w-full max-w-sm grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2">
            <label className="min-w-0 text-sm text-ink-gray-8"><span className="mb-1 block">Order date from</span><DateField
              value={dateFrom}
              onChange={onDateFromChange}
              max={dateTo || undefined}
              ariaLabel="Date from"
              placeholder="From"
              className="w-full min-w-0 text-sm"
            /></label>
            <span className="pb-2 text-sm text-ink-gray-6">to</span>
            <label className="min-w-0 text-sm text-ink-gray-8"><span className="mb-1 block">Order date to</span><DateField
              value={dateTo}
              onChange={onDateToChange}
              min={dateFrom || undefined}
              ariaLabel="Date to"
              placeholder="To"
              className="w-full min-w-0 text-sm"
            /></label>
            {(dateFrom || dateTo) && (
              <Button type="button" variant="ghost" className="col-span-3 justify-self-start" onClick={() => { onDateFromChange(''); onDateToChange(''); }}>
                Clear dates
              </Button>
            )}
          </div>
          </div>
        </div>
        {hasFilters && (
          <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-gray-6" aria-label="Active filters">
            {criteria.map(criterion => <span key={criterion}>{criterion}</span>)}
            <Button variant="ghost" onClick={clearFilters}>Clear all filters</Button>
          </div>
        )}
      </CardHeader>
      <CardContent>
        {/* A refresh dims the rows rather than deleting the card. */}
        <div aria-busy={isRefreshing} className={isRefreshing ? 'opacity-60' : undefined}>
          <TableContainer className="rounded-none border-0 bg-transparent">
            <Table compact>
              {/*
                Seven columns: the tick box, then six data columns. "Type" and
                "Paid" were cut — see the header comment below for why.
              */}
              <colgroup>
                <col style={{ width: '44px' }} />
                <col style={{ width: '150px' }} />
                <col style={{ width: '300px' }} />
                <col style={{ width: '170px' }} />
                <col style={{ width: '140px' }} />
                <col style={{ width: 'min(140px, 12.69%)' }} />
                <col style={{ width: 'min(140px, 12.69%)' }} />
              </colgroup>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableSelectHead>
                    <Checkbox
                      checked={selection.allSelected}
                      indeterminate={selection.isIndeterminate}
                      disabled={readOnly || orders.length === 0}
                      onChange={selection.toggleAll}
                      aria-label="Select all orders on this page"
                    />
                  </TableSelectHead>
                  {/*
                    When rows are ticked the whole header collapses to just the
                    "# items selected" message (ERPNext item-list behaviour) — every
                    column label disappears. The message spans all six data columns
                    so nothing reads as a stray header.

                    Two columns were cut. "Type" said only Custom or Retail, which
                    the row already carries: a retail sale's Value, Paid and
                    Balance cells all read "—", so its shape is the label. "Paid"
                    was a running total the staff never act on from this list —
                    the balance is the figure that decides whether to chase a
                    payment, and it stays. Six columns is also inside ERPNext's
                    own four-to-six band.
                  */}
                  {selection.count === 0 ? (
                    <>
                      <TableHead>Order ID</TableHead>
                      <TableHead>Project / Client</TableHead>
                      <TableHead>Work Phase</TableHead>
                      <TableHead className="text-right">Due Date</TableHead>
                      <TableHead className="text-right">Value</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                    </>
                  ) : (
                    <TableHead colSpan={6} className="!font-medium">
                      {formatSelectedCount(selection.count)}
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {orderedOrders.map((order) => {
                  const isCustom = isCustomOrder(order);
                  /*
                    The display strings are built once and handed to BOTH the cell
                    and its tooltip, so the two cannot drift apart — the tooltip
                    completes the text on screen rather than restating something
                    else. `undefined` where the cell shows the em dash, which
                    `cellTitle` turns into no tooltip at all.
                  */
                  const orderRef = formatOrderRef(order.id);
                  const balanceText = isCustom ? `${currencySymbol}${(order.balanceDue ?? 0).toFixed(2)}` : undefined;
                  return (
                    <TableRow key={order.id} className="cursor-pointer" onClick={() => onSelectOrder(order)}>
                      {/*
                        The tick has to stop here. The whole row opens the order, and
                        without this a click on the box would open the detail modal
                        on top of the tick the user was aiming for.
                      */}
                      <TableSelectCell onClick={(event) => event.stopPropagation()}>
                        <Checkbox
                          checked={selection.has(order.id)}
                          disabled={readOnly}
                          onChange={() => selection.toggle(order.id)}
                          aria-label={`Select order ${order.id}`}
                        />
                      </TableSelectCell>
                      <TableCell className="text-ink-gray-8" recordLabel="Order ID" title={cellTitle('Order ID', orderRef)}>
                        {orderRef}
                      </TableCell>
                      <TableCell recordLabel="Project / Client" recordPrimary title={cellTitle('Project / Client', order.customer)}>
                        <TableRecordButton className="text-ink-gray-8" onClick={() => onSelectOrder(order)}>{order.customer || orderRef}</TableRecordButton>
                      </TableCell>
                      <TableCell className="record-summary" recordLabel="Work Phase" title={cellTitle('Work Phase', order.status)}>
                        {/*
                          A pill, not coloured text — the manager's ask of
                          2026-10-24: "put the work phases in a pill the same way
                          it is seen in the order production detail". The same
                          `Badge` the dialog draws, so the row and the record it
                          opens show a phase the same way as well as in the same
                          colour.

                          `min-w-0` and `truncate` are the pill's part of the
                          cell's contract: a flex child refuses to shrink below
                          its content, so a long phase would widen the column
                          instead of being cut.

                          The colour comes from the one table that decides it
                          (`utils/phaseTone.ts`), which the calendar's chips read
                          too. Cancelled uses red; overdue dates use red text in
                          the Due Date cell as a separate warning cue.
                        */}
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Badge variant={phaseTone(order.status)} className="max-w-full truncate">
                            {order.status}
                          </Badge>
                        </div>
                      </TableCell>
                    <TableCell className="record-summary text-right tabular-nums" recordLabel="Due Date" title={cellTitle('Due Date', order.dueDate)}>
                      {order.dueDate ? (
                        new Date(order.dueDate) < new Date(new Date().toISOString().slice(0, 10)) && order.status !== 'Delivered' && order.status !== 'Cancelled' ? (
                          <span className="text-ink-red-8">{order.dueDate}</span>
                        ) : (
                          <span className="text-ink-gray-6">{order.dueDate}</span>
                        )
                      ) : (
                        <span className="text-ink-gray-6">—</span>
                      )}
                    </TableCell>
                    <TableCell
                      className="text-right tabular-nums text-ink-gray-8"
                      recordLabel="Value" title={cellTitle('Value', `${currencySymbol}${order.amount.toFixed(2)}`)}
                    >
                      {currencySymbol}{order.amount.toFixed(2)}
                    </TableCell>
                    <TableCell className="record-summary text-right tabular-nums" recordLabel="Balance" title={cellTitle('Balance', balanceText)}>
                      {isCustom && (order.balanceDue ?? 0) > 0 ? (
                        <StatusLabel tone="red" className="border-0 bg-transparent px-0 py-0">{balanceText}</StatusLabel>
                      ) : (
                        <span className="text-ink-gray-6">{isCustom ? balanceText : '—'}</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {orders.length === 0 && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={7} className="whitespace-normal py-12">
                    <div className="text-center text-sm text-ink-gray-6">No matching orders found.</div>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        </div>
      </CardContent>
      {footer ? <div className="border-t px-4 py-3">{footer}</div> : null}
    </Card>
  );
}
