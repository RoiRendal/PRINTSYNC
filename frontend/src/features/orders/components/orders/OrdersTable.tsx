import type { ReactNode } from 'react';
import type { Branch } from '@printsync/shared-types';
import { ALL_BRANCHES } from '../../../../shared/components/BranchSelect';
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
  TableSelectCell,
  TableSelectHead,
  ViewSelect,
  cellTitle,
} from '../../../../shared/components/ui';
import type { ViewShape } from '../../../../shared/components/ui';
import { ORDER_VIEW_SHAPES } from './ordersView';
import { phaseTone } from '../../utils/phaseTone';
import { formatSelectedCount } from '../../../../shared/lib/selectionLabels';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../../shared/lib/toolbar';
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
   * The branch scope control, or `undefined` when this account may not cross
   * branches.
   *
   * The Workspace's tiles link here carrying `?branch=all`, so this list can open
   * on two shops' work. Without a visible control the reader would see a longer
   * list and no reason for it — the same argument the schedule dropdown makes, one
   * dimension wider. `undefined` is the staff case and the only difference between
   * the two renderings.
   */
  branchControl?: {
    value: string | undefined;
    onChange: (value: string | undefined) => void;
    branches: readonly Branch[];
    ownBranchId: string | null;
  } | undefined;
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
  branchControl,
  dateFrom,
  onDateFromChange,
  dateTo,
  onDateToChange,
  onSelectOrder,
  onNewOrder,
  onRefresh,
  isRefreshing = false,
  onDeleteSelected,
  onArchiveSelected,
  selection,
  footer,
}: OrdersTableProps) {
  const { currencySymbol } = useBusinessBranding();
  return (
    <Card padding="none" className="overflow-hidden">
      {/*
        No title or description: the toolbar sits flush against the top edge of
        the card so the table reads as a list, not a labelled section. The
        delete control is now an icon-only square, gray like Cancel, and the
        header cell to its right swaps to "# items selected" while rows are
        ticked — see the increment-2 reference (ERPNext item list).
      */}
      {/*
        Two stacked rows, so the header is a column at every breakpoint — the
        `md:flex-row` it used to carry would put the switch beside the toolbar
        row instead of above it.
      */}
      <CardHeader className="mb-0 flex-col gap-3 border-b p-4">
        {/*
          The list switch, in a row of its own above the toolbar row. It used
          to sit on the page above the card; the Boss asked for it in the
          table's toolbar, and it moved because the switch decides which of the
          three tables is showing — a control about the table belongs to the
          table.
        */}
        <OrderListSwitch value={listView} onChange={onListViewChange} />
        <div className={TOOLBAR_ROW_CLASS}>
          {/*
            The view picker LEADS the row, ahead of the narrowing controls, for
            the same reason the stock list and the till's catalogue put theirs
            there: it decides what this whole region is, so it comes before the
            controls that narrow it. Choosing the calendar replaces this card
            with the grid, and the grid carries the same picker back.
          */}
          <ViewSelect
            value={layout}
            onChange={onLayoutChange}
            shapes={ORDER_VIEW_SHAPES}
            ariaLabel="Orders view"
            className="shrink-0"
          />
          {/*
            The narrowing controls LEAD the toolbar row — left of the search box
            — so the documented order (search → refresh → trash → +) is untouched
            and the dark `+` stays rightmost. Below `sm` this row is a column, so
            each control takes its own line instead of squeezing the search box.

            The dropdowns are the Audit Log's control, moved here from the row of
            pills that used to sit above this card: one way of narrowing the
            list, in the same region as the search box and Refresh. They are
            unlabelled on screen — the selected option names the dimension
            ("All statuses") — and carry an `aria-label` for anyone who cannot
            see that.

            The date range is the same move one step further: it was a pair of
            fields in a row of its own above the card, and now it sits here with
            the other ways of narrowing the list, before the search box. Wrapped
            so the pair and its Clear control stay on one grouped line at every
            breakpoint rather than splitting apart on narrow screens.
          */}
          {/*
            The branch scope leads the narrowing controls, because it is the widest
            one: it decides which shops' rows exist before any other filter has an
            opinion. Rendered only for an account that may cross branches — the
            server refuses the rest regardless, so this is a convenience, never the
            guard.
          */}
          {branchControl && (
            <Select
              aria-label="Filter by branch"
              className="w-full sm:w-40"
              value={branchControl.value ?? ''}
              onChange={(event) =>
                branchControl.onChange(event.target.value === '' ? undefined : event.target.value)
              }
            >
              <option value="">My branch</option>
              <option value={ALL_BRANCHES}>All branches</option>
              {branchControl.branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.id === branchControl.ownBranchId ? `${branch.name} (mine)` : branch.name}
                </option>
              ))}
            </Select>
          )}
          <Select
            aria-label="Filter by status"
            className="w-full sm:w-44"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value as OrderStatus | 'All')}
          >
            {STATUS_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select>
          <Select
            aria-label="Filter by payment"
            className="w-full sm:w-36"
            value={unpaidOnly ? 'unpaid' : 'all'}
            onChange={(e) => onUnpaidOnlyChange(e.target.value === 'unpaid')}
          >
            {UNPAID_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select>
          {/*
            The scheduling filter, third in the row. It carries the three
            parameters the Workspace's tiles link through, so a reader who arrives
            from "Overdue 6" can see why the list is short and clear it here.
          */}
          <Select
            aria-label="Filter by schedule"
            className="w-full sm:w-36"
            value={scheduleFilter}
            onChange={(e) => onScheduleFilterChange(e.target.value as ScheduleFilter)}
          >
            {SCHEDULE_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select>
          <div className="flex flex-wrap items-center gap-2">
            {/*
              Two single-date fields, not one range picker. The pair is
              cross-bound through min/max instead: "to" cannot be set before
              "from", which is the only thing a range picker would have bought.
            */}
            <DateField
              value={dateFrom}
              onChange={onDateFromChange}
              max={dateTo || undefined}
              ariaLabel="Date from"
              placeholder="From"
              className="w-24 text-2xs"
            />
            <span className="text-2xs text-ink-gray-6">to</span>
            <DateField
              value={dateTo}
              onChange={onDateToChange}
              min={dateFrom || undefined}
              ariaLabel="Date to"
              placeholder="To"
              className="w-24 text-2xs"
            />
            {(dateFrom || dateTo) && (
              <Button type="button" variant="ghost" onClick={() => { onDateFromChange(''); onDateToChange(''); }}>
                Clear dates
              </Button>
            )}
          </div>
          <SearchInput
            className={TOOLBAR_SEARCH_WIDTH_CLASS}
            value={searchTerm}
            onChange={(e) => onSearchTermChange(e.target.value)}
          />
            {/*
              Re-reads the list. To the LEFT of the action squares — the rule
              for every table that has one — so the toolbar reads search,
              refresh, delete, archive, add.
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
            The table's only delete control. It is icon-only and gray (the same
            tone as Cancel) so it does not advertise itself as a destructive
            action at a glance — the confirmation modal does that work. The
            hover title is the only place the user sees *why* it is disabled.

            The square to its right is NOT a second delete: the bin is the one
            that destroys, and the box beside it moves nothing and can be
            undone — the pair is told apart by glyph, the way the Retail Sales
            toolbar tells void and delete apart.
          */}
          <Button
            type="button"
            variant="secondary"
            size="icon"
            disabled={selection.count === 0}
            onClick={onDeleteSelected}
            aria-label={selection.count > 0 ? `Delete ${selection.count} selected order${selection.count === 1 ? '' : 's'}` : 'Delete selected orders'}
            title={selection.count === 0 ? 'Tick the rows you want to delete first.' : `Delete ${selection.count} order${selection.count === 1 ? '' : 's'}`}
            className="shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {/*
            The archive control, to the right of delete. It lights up for ANY
            ticked row — every job here can be taken off the board, whatever
            its phase or balance — because archiving works the same for all of
            them: the row leaves the list and nothing else moves.

            It deliberately does NOT return stock. Deleting does, and that is
            right for a mistake and wrong for a delivered job whose goods went
            out with the customer: returning that stock would overstate the
            shelf. It is also reversible — the row comes back from the
            Archived view — which a delete never is.
          */}
          <Button
            type="button"
            variant="secondary"
            size="icon"
            disabled={selection.count === 0}
            onClick={onArchiveSelected}
            aria-label={selection.count > 0 ? `Archive ${selection.count} selected order${selection.count === 1 ? '' : 's'}` : 'Archive selected orders'}
            title={selection.count === 0 ? 'Tick the orders you want to archive first.' : `Archive ${selection.count} order${selection.count === 1 ? '' : 's'}`}
            className="shrink-0"
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {/*
            "New POS Order" as a bare plus, to the right of delete — the same pair
            the Inventory, Customers and Users tables show. The words live in the
            accessible name now; the primary fill stays, because ringing up a sale
            is still this screen's one dominant action (R23).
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
                <col style={{ width: '140px' }} />
                <col style={{ width: '140px' }} />
              </colgroup>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableSelectHead>
                    <Checkbox
                      checked={selection.allSelected}
                      indeterminate={selection.isIndeterminate}
                      disabled={orders.length === 0}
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
                {orders.map((order) => {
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
                          onChange={() => selection.toggle(order.id)}
                          aria-label={`Select order ${order.id}`}
                        />
                      </TableSelectCell>
                      <TableCell className="text-ink-gray-8" title={cellTitle('Order ID', orderRef)}>
                        {orderRef}
                      </TableCell>
                      <TableCell title={cellTitle('Project / Client', order.customer)}>
                        <span className="text-ink-gray-8">{order.customer}</span>
                      </TableCell>
                      <TableCell title={cellTitle('Work Phase', order.status)}>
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
                          too. Red is never one of those colours: it means "late"
                          on this board, and the Due Date cell in the next column
                          already spends it on exactly that.
                        */}
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Badge variant={phaseTone(order.status)} className="max-w-full truncate">
                            {order.status}
                          </Badge>
                        </div>
                      </TableCell>
                    <TableCell className="text-right tabular-nums" title={cellTitle('Due Date', order.dueDate)}>
                      {order.dueDate ? (
                        new Date(order.dueDate) < new Date(new Date().toISOString().slice(0, 10)) && order.status !== 'Completed' && order.status !== 'Delivered' ? (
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
                      title={cellTitle('Value', `${currencySymbol}${order.amount.toFixed(2)}`)}
                    >
                      {currencySymbol}{order.amount.toFixed(2)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums" title={cellTitle('Balance', balanceText)}>
                      {isCustom && (order.balanceDue ?? 0) > 0 ? (
                        <StatusLabel tone="red">{balanceText}</StatusLabel>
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
