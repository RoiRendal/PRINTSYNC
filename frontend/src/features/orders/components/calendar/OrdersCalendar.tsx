import { useMemo, useState } from 'react';
import type { OrderCalendarAnchor, OrderCalendarEvent } from '@printsync/shared-types';
import { ChevronLeft, ChevronRight } from '../../../../shared/components/ui/icons';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  DropdownMenu,
  SearchInput,
  Select,
  Skeleton,
  ViewSelect,
} from '../../../../shared/components/ui';
import type { DropdownOption, ViewShape } from '../../../../shared/components/ui';
import { ErrorState } from '../../../../shared/components/feedback/ErrorState';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../../shared/lib/toolbar';
import { cn } from '../../../../shared/lib/cn';
import { formatOrderRef } from '../../../../shared/lib/orderRef';
import {
  addDays,
  addMonths,
  formatDayTitle,
  formatMonthTitle,
  formatWeekTitle,
  isSameDay,
  isSameMonth,
  parseDateKey,
  toDateKey,
  today,
  visibleRange,
  weekDays,
} from '../../../../shared/lib/calendar';
import { useOrderCalendar } from '../../hooks/useOrderCalendar';
import { useOrderReschedule } from '../../hooks/useOrderReschedule';
import type { OrderStatus } from '../../types';
import { OrderListSwitch, type OrderListView } from '../orders/OrderListSwitch';
import { ORDER_VIEW_SHAPES } from '../orders/ordersView';
import { STATUS_FILTER_OPTIONS, UNPAID_FILTER_OPTIONS } from '../orders/orderFilterOptions';
import { CalendarDayDialog } from './CalendarDayDialog';
import type { CalendarDragProps } from './drag';
import { OrderDueDateConfirmDialog } from './OrderDueDateConfirmDialog';
import { MonthGrid } from './MonthGrid';
import { WeekGrid } from './WeekGrid';

/** Which date places a job on the grid. */
const ANCHOR_OPTIONS: readonly DropdownOption<OrderCalendarAnchor>[] = [
  { value: 'due', label: 'By due date' },
  { value: 'created', label: 'By order date' },
];

interface OrdersCalendarProps {
  layout: 'month' | 'week';
  onLayoutChange: (shape: ViewShape) => void;
  /** Which of the page's three lists is showing — the switch is kept here too. */
  listView: OrderListView;
  onListViewChange: (view: OrderListView) => void;
  /** Any day inside the period being drawn. */
  cursor: Date;
  onCursorChange: (date: Date) => void;
  anchor: OrderCalendarAnchor;
  onAnchorChange: (anchor: OrderCalendarAnchor) => void;
  /**
   * The same narrowing the table offers, and for the same reason: these are two
   * drawings of one list, so a filter set on one must still be visible — and
   * changeable — on the other. A filter that keeps filtering with no control on
   * screen is worse than no filter at all.
   */
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  statusFilter: OrderStatus | 'All';
  onStatusFilterChange: (value: OrderStatus | 'All') => void;
  unpaidOnly: boolean;
  onUnpaidOnlyChange: (unpaidOnly: boolean) => void;
  onOpenEvent: (event: OrderCalendarEvent) => void;
}

/**
 * The calendar, as a card that sits where the table sits.
 *
 * ### What it keeps from the table
 *
 * The list switch (Custom / Retail / Archived) in the same place, the view picker
 * at the head of the row below it, and the three ways of narrowing the list —
 * status, payment, search. They are not decoration: the calendar reads the same
 * records the table does, and a filter applied on one screen has to be both
 * visible and changeable on the other.
 *
 * ### What it does not keep, and why
 *
 * The bulk controls (tick, delete, archive) have nothing to act on: a grid has no
 * rows to tick. The From/To date fields are gone because this screen's navigation
 * IS the date filter — two competing date controls would be the confusion, not
 * the fix.
 *
 * ### Three rows of header, each with one job
 *
 * which list · how to narrow it · where in time. Folding the navigation into the
 * narrowing row would put nine controls on one line and wrap them into noise on
 * a laptop.
 */
export function OrdersCalendar({
  layout,
  onLayoutChange,
  listView,
  onListViewChange,
  cursor,
  onCursorChange,
  anchor,
  onAnchorChange,
  searchTerm,
  onSearchTermChange,
  statusFilter,
  onStatusFilterChange,
  unpaidOnly,
  onUnpaidOnlyChange,
  onOpenEvent,
}: OrdersCalendarProps) {
  const todayDate = today();
  const todayKey = toDateKey(todayDate);
  const { from, to } = visibleRange(layout, cursor);

  const { events, undated, isLoading, isRefreshing, error, refresh } = useOrderCalendar({
    from,
    to,
    anchor,
    status: statusFilter === 'All' ? undefined : statusFilter,
    unpaid: unpaidOnly,
  });

  /*
   * Rescheduling. The drag itself only ever *proposes* a move: `pendingMove` is
   * what the confirm dialog is asking about, and nothing is written until it is
   * answered. `refresh()` after a successful move is what re-reads the window,
   * because the calendar's rows come from its own read rather than the store.
   */
  const { reschedule, isSaving } = useOrderReschedule();
  const [dragging, setDragging] = useState<OrderCalendarEvent | null>(null);
  const [pendingMove, setPendingMove] = useState<{
    event: OrderCalendarEvent;
    dueDate: string;
  } | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);

  /*
   * Only a calendar plotted by PROMISE DATE can be rescheduled. Dropping a job on
   * a day in the order-date view would claim it was taken then, and the one field
   * a drop can honestly change is the due date — so the affordance is absent
   * rather than present-and-wrong.
   */
  const drag: CalendarDragProps | undefined =
    anchor === 'due'
      ? {
          draggingId: dragging?.id ?? null,
          onDragStart: (event) => setDragging(event),
          onDragEnd: () => setDragging(null),
          /*
           * The keyboard's entry into the same dialog. It starts from the date the
           * job already has, so the field opens on something true rather than
           * today — the reader is moving a promise, not setting one from scratch.
           */
          onMoveRequest: (event) => {
            setMoveError(null);
            setPendingMove({ event, dueDate: event.dueDate ?? todayKey });
          },
          onDropDay: (dayKey, orderId) => {
            const carried =
              (orderId ? events.find((candidate) => candidate.id === orderId) : undefined) ?? dragging;
            setDragging(null);
            if (!carried) return;
            // Dropped back where it came from — not a move, and not worth a question.
            if (carried.dueDate === dayKey) return;
            setMoveError(null);
            setPendingMove({ event: carried, dueDate: dayKey });
          },
        }
      : undefined;

  const confirmMove = async () => {
    if (!pendingMove) return;
    const refusal = await reschedule(pendingMove.event, pendingMove.dueDate);
    if (refusal) {
      // The dialog stays open with the server's own words: a lost race and a
      // refusal both name what to do next, and closing would lose it.
      setMoveError(refusal);
      return;
    }
    setPendingMove(null);
    refresh();
  };

  /** The day whose overflow was opened, or the undated list. */
  const [dayDialog, setDayDialog] = useState<{
    title: string;
    events: OrderCalendarEvent[];
  } | null>(null);

  /*
   * Search narrows what the window holds, not the whole board — the read is a
   * date range, so there is nothing else on screen to narrow. It matches the
   * customer and the reference, which is what a chip shows and what a person
   * reads back to a customer; the table also matches item names, which this
   * projection does not carry.
   */
  const query = searchTerm.trim().toLowerCase();
  const visibleEvents = useMemo(() => {
    if (!query) return events;
    return events.filter(
      (event) =>
        event.customer.toLowerCase().includes(query) ||
        event.id.toLowerCase().includes(query) ||
        formatOrderRef(event.id).toLowerCase().includes(query),
    );
  }, [events, query]);

  /** The events of one day, as the cell shows them — filtered, so "+N" cannot lie. */
  const eventsForDay = (dayKey: string) =>
    visibleEvents.filter((event) => (event.dueDate ?? event.date) === dayKey);

  const openDay = (dayKey: string) => {
    const date = parseDateKey(dayKey);
    setDayDialog({
      title: date ? formatDayTitle(date) : dayKey,
      events: eventsForDay(dayKey),
    });
  };

  const stepLabel = layout === 'month' ? 'month' : 'week';
  const title = layout === 'month' ? formatMonthTitle(cursor) : formatWeekTitle(cursor);
  const showingToday =
    layout === 'month'
      ? isSameMonth(cursor, todayDate)
      : weekDays(cursor).some((day) => isSameDay(day, todayDate));

  return (
    <Card padding="none" className="overflow-hidden">
      <CardHeader className="mb-0 flex-col gap-3 border-b p-4">
        <OrderListSwitch value={listView} onChange={onListViewChange} />

        <div className={TOOLBAR_ROW_CLASS}>
          <ViewSelect
            value={layout}
            onChange={onLayoutChange}
            shapes={ORDER_VIEW_SHAPES}
            ariaLabel="Orders view"
            className="shrink-0"
          />
          <Select
            aria-label="Filter by status"
            className="w-full sm:w-44"
            value={statusFilter}
            onChange={(event) => onStatusFilterChange(event.target.value as OrderStatus | 'All')}
          >
            {STATUS_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by payment"
            className="w-full sm:w-36"
            value={unpaidOnly ? 'unpaid' : 'all'}
            onChange={(event) => onUnpaidOnlyChange(event.target.value === 'unpaid')}
          >
            {UNPAID_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <SearchInput
            className={TOOLBAR_SEARCH_WIDTH_CLASS}
            value={searchTerm}
            onChange={(event) => onSearchTermChange(event.target.value)}
          />
        </div>

        <div className={TOOLBAR_ROW_CLASS}>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="secondary"
              size="icon"
              onClick={() =>
                onCursorChange(layout === 'month' ? addMonths(cursor, -1) : addDays(cursor, -7))
              }
              aria-label={`Previous ${stepLabel}`}
              title={`Previous ${stepLabel}`}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            {/*
              The title is a plain label, not a button: a jump-to-period picker is
              a control with no caller yet, and a trigger that opens nothing is
              worse than no trigger.
            */}
            <span className="min-w-40 text-center text-sm font-medium text-ink-gray-8">{title}</span>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              onClick={() =>
                onCursorChange(layout === 'month' ? addMonths(cursor, 1) : addDays(cursor, 7))
              }
              aria-label={`Next ${stepLabel}`}
              title={`Next ${stepLabel}`}
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          <div className="grow" />

          {/*
            Which date places a job. A dropdown, not a segmented control — the
            Boss's standing rule — and it sits in the navigation row because it
            answers the same question the arrows do: which jobs belong on this
            screen.
          */}
          <DropdownMenu
            value={anchor}
            options={ANCHOR_OPTIONS}
            onChange={onAnchorChange}
            ariaLabel="Place orders by"
            className="shrink-0"
          />

          {/*
            Disabled while the period on screen already holds today — the same
            courtesy ERPNext's own Today button extends. A control that would do
            nothing is better off saying so than moving the cursor invisibly.
          */}
          <Button
            type="button"
            variant="secondary"
            onClick={() => onCursorChange(todayDate)}
            disabled={showingToday}
            title={showingToday ? 'This period is already on screen.' : 'Go to today'}
          >
            Today
          </Button>
        </div>
      </CardHeader>

      <CardContent>
        <div aria-busy={isRefreshing} className={cn(isRefreshing && 'opacity-60')}>
          {isLoading ? (
            <CalendarSkeleton />
          ) : error ? (
            <ErrorState
              title="The calendar could not be loaded"
              message={error}
              onRetry={refresh}
              className="min-h-64"
            />
          ) : layout === 'month' ? (
            <MonthGrid
              cursor={cursor}
              events={visibleEvents}
              todayKey={todayKey}
              onOpen={onOpenEvent}
              onShowDay={openDay}
              {...(drag ? { drag } : {})}
            />
          ) : (
            <WeekGrid
              cursor={cursor}
              events={visibleEvents}
              todayKey={todayKey}
              onOpen={onOpenEvent}
              {...(drag ? { drag } : {})}
            />
          )}
        </div>
      </CardContent>

      {/*
        An empty grid and a quiet period look identical, and the difference
        matters — so the period says which one it is. The grid stays: its dates
        are the structure the reader is navigating, and replacing them with a
        message would take away the only thing on screen that says which week
        they are looking at.
      */}
      {!isLoading && !error && visibleEvents.length === 0 && (
        <div className="border-t px-4 py-2 text-2xs text-ink-gray-6">
          {query
            ? `No orders match “${searchTerm.trim()}” in this period.`
            : anchor === 'due'
              ? 'No orders are due in this period.'
              : 'No orders were taken in this period.'}
        </div>
      )}

      {/*
        The honest tail. A job with no promise date falls in no window, so without
        this line it would be missing from a screen that looks complete. Only a
        due-date calendar has one: plotted by order date, every job has a day.
      */}
      {anchor === 'due' && undated.count > 0 && (
        <div className="flex items-center gap-2 border-t px-4 py-2 text-2xs text-ink-gray-6">
          <span>
            {undated.count === 1
              ? '1 order has no due date and is not shown here.'
              : `${undated.count} orders have no due date and are not shown here.`}
          </span>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              setDayDialog({
                title: 'No due date',
                events: query ? undated.events.filter(matchesQuery(query)) : undated.events,
              })
            }
          >
            Show them
          </Button>
        </div>
      )}

      {/*
        Closed-is-unrendered, the same decision `OrderJobTicketDialog` makes with
        its order prop: there is no half-open dialog to keep in step, and the
        branding it reads is only asked for when there is something to show.
      */}
      {/*
        Asked before the write, like every other write on this board: a drag is the
        easiest gesture on a calendar to make by accident, and a promise date is a
        promise to a customer.
      */}
      <OrderDueDateConfirmDialog
        isOpen={pendingMove !== null}
        onClose={() => {
          setPendingMove(null);
          setMoveError(null);
        }}
        event={pendingMove?.event ?? null}
        nextDate={pendingMove?.dueDate ?? ''}
        onDateChange={(dueDate) =>
          setPendingMove((current) => (current ? { ...current, dueDate } : current))
        }
        isSaving={isSaving}
        error={moveError}
        onConfirm={confirmMove}
      />

      {dayDialog && (
        <CalendarDayDialog
          isOpen
          onClose={() => setDayDialog(null)}
          title={dayDialog.title}
          events={dayDialog.events}
          todayKey={todayKey}
          onOpen={onOpenEvent}
        />
      )}
    </Card>
  );
}

/**
 * The same predicate the grid uses, for the undated list.
 *
 * Kept as a factory rather than a closure over the component's `query` so the
 * undated filter cannot drift from the one the chips are filtered by: both call
 * this, so "Show them" lists exactly the jobs the search would have kept.
 */
function matchesQuery(query: string) {
  return (event: OrderCalendarEvent) =>
    event.customer.toLowerCase().includes(query) ||
    event.id.toLowerCase().includes(query) ||
    formatOrderRef(event.id).toLowerCase().includes(query);
}

/** The grid's silhouette, in the shape it will take — never a spinner over nothing. */
function CalendarSkeleton() {
  const weeks = Array.from({ length: 6 }, (_, week) => week);
  return (
    <div aria-hidden="true" className="space-y-1">
      <div className="grid grid-cols-7 gap-1 pb-1">
        {Array.from({ length: 7 }, (_, day) => (
          <Skeleton key={day} className="h-3" />
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week} className="grid grid-cols-7 gap-1">
          {Array.from({ length: 7 }, (_, day) => (
            <Skeleton key={day} className="h-[104px]" />
          ))}
        </div>
      ))}
    </div>
  );
}
