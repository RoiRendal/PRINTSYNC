import { useMemo, useState } from 'react';
import type { OrderCalendarAnchor, OrderCalendarEvent } from '@printsync/shared-types';
import { ChevronDown, ChevronLeft, ChevronRight } from '../../../../shared/components/ui/icons';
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
  monthGridDays,
  parseDateKey,
  toDateKey,
  today,
  visibleRange,
  weekDays,
  WEEKDAY_LABELS,
} from '../../../../shared/lib/calendar';
import { useOrderCalendar } from '../../hooks/useOrderCalendar';
import { useOrderReschedule } from '../../hooks/useOrderReschedule';
import type { OrderStatus } from '../../types';
import { OrderListSwitch, type OrderListView } from '../orders/OrderListSwitch';
import { ORDER_VIEW_SHAPES } from '../orders/ordersView';
import {
  SCHEDULE_FILTER_OPTIONS,
  STATUS_FILTER_OPTIONS,
  UNPAID_FILTER_OPTIONS,
  type ScheduleFilter,
} from '../orders/orderFilterOptions';
import { CalendarDayDialog } from './CalendarDayDialog';
import type { CalendarDragProps } from './drag';
import { OrderDueDateConfirmDialog } from './OrderDueDateConfirmDialog';
import { MonthGrid } from './MonthGrid';
import { CalendarDayNumber } from './CalendarDayNumber';
import { MonthJumpDialog } from './MonthJumpDialog';
import { PhaseLegend } from './PhaseLegend';
import { UndatedRail } from './UndatedRail';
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
  /** `'all'`, a branch id, or `undefined` for the caller's own branch. */
  branchScope?: string | undefined;
  /** The scheduling filter, shared with the list view. */
  scheduleFilter: ScheduleFilter;
  onScheduleFilterChange: (value: ScheduleFilter) => void;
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
  branchScope,
  scheduleFilter,
  onScheduleFilterChange,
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
    /*
     * The page's branch scope. A head-office reader who switched to "All branches"
     * and then to the calendar must not be shown one shop's month — the calendar is
     * a drawing of the same list, so it reads the same scope.
     */
    branch: branchScope,
    /*
     * One dropdown, three parameters — the same mapping the list uses. `due` and
     * `overdue` also carry "open only" server-side, so the calendar cannot show a
     * finished job under a heading that says "Overdue".
     */
    dueToday: scheduleFilter === 'due',
    overdue: scheduleFilter === 'overdue',
    openOnly: scheduleFilter === 'open',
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
            /*
             * The id is looked up in the window AND in the undated tail: a job
             * with no promise date is in no window, so it is the one kind of chip
             * that arrives from outside `events`. `dragging` is the last resort,
             * for a drag whose id resolved to neither list.
             */
            const carried =
              (orderId
                ? (events.find((candidate) => candidate.id === orderId) ??
                  undated.events.find((candidate) => candidate.id === orderId))
                : undefined) ?? dragging;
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
    const refusal = await reschedule(pendingMove.event, pendingMove.dueDate, branchScope === 'all' ? pendingMove.event.branchId : undefined);
    if (refusal) {
      // The dialog stays open with the server's own words: a lost race and a
      // refusal both name what to do next, and closing would lose it.
      setMoveError(refusal);
      return;
    }
    setPendingMove(null);
    /*
     * No `refresh()` here. `useOrderReschedule` writes through the store's
     * `updateOrder`, which emits `orders` on the data-change bus, and the calendar
     * now subscribes to that bus — so the window re-reads itself. Asking again
     * here as well would fetch the same month twice for one drop, and the second
     * answer could land after the first and paint a staler grid.
     */
  };

  /**
   * Whether the month picker behind the title is open.
   *
   * Only the open/closed flag lives here. The year the picker is browsing lives in
   * the dialog, which is unmounted while closed — so it always opens on the month
   * on screen and cannot remember a year the reader abandoned last time.
   */
  const [isJumpOpen, setIsJumpOpen] = useState(false);

  /** The day whose overflow was opened, or the undated list. */
  const [dayDialog, setDayDialog] = useState<{
    title: string;
    events: OrderCalendarEvent[];
    /** A line under the list, when the list is a page of a larger set. */
    note?: string;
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

  /*
   * The undated tail, as the rail AND its dialog must both read it.
   *
   * The server counts the tail under the status and payment filters, but it knows
   * nothing about the search box — that one narrows the loaded window in the
   * browser. So `undated.count` and the list on screen used to answer two different
   * questions: search for a customer, and the footnote said "12 orders have no due
   * date" while the dialog listed the 3 the search kept. A count that overstates
   * its own list is the same lie as a grid that hides rows.
   *
   * One set now feeds the rail, its heading and the dialog. `UNDATED_PREVIEW_LIMIT`
   * caps the carried rows at 100, so the dialog also has to admit when it is
   * showing a page of a longer tail.
   */
  const undatedShown = query ? undated.events.filter(matchesQuery(query)) : undated.events;
  const undatedTruncated = undated.count > undated.events.length;

  /** The rail's "Show all", which opens the tail as a list. */
  const openUndatedList = () =>
    setDayDialog({
      title: 'No due date',
      events: undatedShown,
      ...(undatedTruncated
        ? { note: `Showing the first ${undated.events.length} of ${undated.count}.` }
        : {}),
    });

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
          {/*
            The same scheduling filter the list carries. It has to be HERE as well
            as in the list: a calendar that quietly filtered on a parameter set in
            the other view — or quietly ignored one — would be the very thing this
            control exists to prevent.
          */}
          <Select
            aria-label="Filter by schedule"
            className="w-full sm:w-36"
            value={scheduleFilter}
            onChange={(event) => onScheduleFilterChange(event.target.value as ScheduleFilter)}
          >
            {SCHEDULE_FILTER_OPTIONS.map((option) => (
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
          <div className="flex min-w-0 items-center gap-1">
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
              The title is the picker's trigger, as ERPNext's is. It used to be a
              plain label, on the grounds that a jump-to-period picker had no
              caller — the caller is the reader who is in October and needs a job
              promised in March, which was five presses and a good memory.

              The visible text stays the period's name, so the button still
              answers "where am I?" as the label did; the chevron and the label's
              second half answer "what does pressing it do?".
            */}
            <button
              type="button"
              onClick={() => setIsJumpOpen(true)}
              aria-haspopup="dialog"
              aria-label={`${title} — jump to a month`}
              title="Jump to a month"
              className="flex min-w-0 items-center sm:min-w-40 justify-center gap-1 rounded-[var(--radius-button)] px-2 py-1 text-center text-sm font-medium text-ink-gray-8 hover:bg-[var(--app-state-hover)]"
            >
              {title}
              <ChevronDown className="h-3 w-3 shrink-0 text-ink-gray-6" aria-hidden="true" />
            </button>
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
          ) : (
            <>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7 md:hidden" aria-label="Orders per day">
                {(layout === 'month' ? monthGridDays(cursor) : weekDays(cursor)).map(day => {
                  const key = toDateKey(day);
                  const count = eventsForDay(key).length;
                  const isToday = key === todayKey;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => openDay(key)}
                      aria-current={isToday ? 'date' : undefined}
                      aria-label={formatDayTitle(day) + ', ' + count + (count === 1 ? ' order' : ' orders')}
                      className={cn(
                        'flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg border p-1 text-xs tabular-nums hover:bg-surface-gray-2',
                        layout === 'month' && !isSameMonth(day, cursor) && 'text-ink-gray-6',
                      )}
                    >
                      <span className="flex items-center gap-1">
                        {WEEKDAY_LABELS[day.getDay()]}
                        <CalendarDayNumber day={day.getDate()} isToday={isToday} />
                      </span>
                      <span className="text-ink-gray-6">{count} {count === 1 ? 'job' : 'jobs'}</span>
                    </button>
                  );
                })}
              </div>
              <div className="hidden md:block">
                {layout === 'month' ? (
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
                    onShowDay={openDay}
                    {...(drag ? { drag } : {})}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </CardContent>

      {/*
        The jobs a due-date calendar cannot place, shown as chips you can drag onto
        a day. It sits under the grid rather than in the foot band because it is a
        work surface, not a note: the footnote it replaced told the reader three
        jobs had no promise date and gave them no way to fix that from here.

        Only a due-date calendar has an undated tail — plotted by order date, every
        job has a day — so the rail is absent entirely in that view.
      */}
      {!isLoading && !error && anchor === 'due' && undated.count > 0 && (
        <UndatedRail
          events={undatedShown}
          total={undated.count}
          searchTerm={searchTerm}
          todayKey={todayKey}
          onOpen={onOpenEvent}
          onShowAll={openUndatedList}
          {...(drag ? { drag } : {})}
        />
      )}

      {/*
        The foot of the card, in one band rather than two.

        It carries what the grid cannot say by itself: what the chip colours mean,
        and whether an empty period is quiet or filtered. The grid itself always
        stays — its dates are the structure the reader is navigating, and replacing
        them with a message would take away the only thing on screen that says
        which week they are looking at.
      */}
      {!isLoading && !error && (
        <div className="space-y-1 border-t px-4 py-2 text-2xs text-ink-gray-6">
          <PhaseLegend />

          {visibleEvents.length === 0 && (
            <p>
              {query
                ? `No orders match “${searchTerm.trim()}” in this period.`
                : anchor === 'due'
                  ? 'No orders are due in this period.'
                  : 'No orders were taken in this period.'}
            </p>
          )}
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

      {/*
        Picking a month moves the cursor and closes, in that order — the same
        write path the arrows and Today already use, so the URL stays the one
        source of truth for which period is on screen and Back walks the jumps.

        Picking the month already on screen is not a move: it closes and writes
        nothing, the same courtesy a chip dropped on its own day gets. Without the
        guard the cursor would silently become the 1st and the URL would carry a
        `?cursor=` for a period the reader never left.
      */}
      {isJumpOpen && (
        <MonthJumpDialog
          isOpen
          onClose={() => setIsJumpOpen(false)}
          cursor={cursor}
          onPick={(date) => {
            setIsJumpOpen(false);
            if (!isSameMonth(date, cursor)) onCursorChange(date);
          }}
        />
      )}

      {/*
        The day's list is also the touch path into the same question the drag asks.
        `onMoveRequest` is the keyboard's entry too, so all three gestures — drag,
        `M`, and a tap on a row — land on one dialog and one write.

        `onMove` is only handed over where a move is honest (not on the order-date
        view), and the dialog re-checks `canReschedule` per row, because a second
        surface onto an action is exactly where its gate gets forgotten.
      */}
      {dayDialog && (
        <CalendarDayDialog
          isOpen
          onClose={() => setDayDialog(null)}
          title={dayDialog.title}
          events={dayDialog.events}
          todayKey={todayKey}
          onOpen={onOpenEvent}
          {...(dayDialog.note ? { note: dayDialog.note } : {})}
          {...(drag
            ? {
                onMove: (event: OrderCalendarEvent) => {
                  setDayDialog(null);
                  drag.onMoveRequest(event);
                },
              }
            : {})}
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
