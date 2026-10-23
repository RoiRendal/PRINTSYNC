import type { OrderCalendarAnchor, OrderCalendarEvent } from '@printsync/shared-types';
import { ChevronLeft, ChevronRight } from '../../../../shared/components/ui/icons';
import { Button, Card, CardContent, CardHeader, Skeleton, ViewSelect } from '../../../../shared/components/ui';
import type { ViewShape } from '../../../../shared/components/ui';
import { ErrorState } from '../../../../shared/components/feedback/ErrorState';
import { TOOLBAR_ROW_CLASS } from '../../../../shared/lib/toolbar';
import { cn } from '../../../../shared/lib/cn';
import {
  addMonths,
  formatMonthTitle,
  isSameMonth,
  monthGridDays,
  toDateKey,
  today,
} from '../../../../shared/lib/calendar';
import { useOrderCalendar } from '../../hooks/useOrderCalendar';
import type { OrderStatus } from '../../types';
import { OrderListSwitch, type OrderListView } from '../orders/OrderListSwitch';
import { ORDER_VIEW_SHAPES } from '../orders/ordersView';
import { MonthGrid } from './MonthGrid';

interface OrdersCalendarProps {
  layout: 'month';
  onLayoutChange: (shape: ViewShape) => void;
  /** Which of the page's three lists is showing — the switch is kept here too. */
  listView: OrderListView;
  onListViewChange: (view: OrderListView) => void;
  /** Any day inside the period being drawn. */
  cursor: Date;
  onCursorChange: (date: Date) => void;
  anchor: OrderCalendarAnchor;
  /** `undefined` means every phase. */
  status?: OrderStatus;
  unpaid: boolean;
  onOpenEvent: (event: OrderCalendarEvent) => void;
}

/**
 * The calendar, as a card that sits where the table sits.
 *
 * ### What it keeps from the table
 *
 * The list switch (Custom / Retail / Archived) is in the same place, in the same
 * component — a reader who was on the table finds it where they left it. The view
 * picker is at the head of the row below it, which is where the table puts it.
 *
 * ### What it does not keep, and why
 *
 * The bulk controls (tick, delete, archive) have nothing to act on: a grid has no
 * rows to tick. The From/To date fields are gone because this screen's navigation
 * IS the date filter — two competing date controls would be the confusion, not
 * the fix. Search, status and payment stay, because a filter that silently stops
 * filtering is worse than one that is absent.
 */
export function OrdersCalendar({
  layout,
  onLayoutChange,
  listView,
  onListViewChange,
  cursor,
  onCursorChange,
  anchor,
  status,
  unpaid,
  onOpenEvent,
}: OrdersCalendarProps) {
  const todayKey = toDateKey(today());
  const grid = monthGridDays(cursor);
  const from = toDateKey(grid[0] as Date);
  const to = toDateKey(grid[grid.length - 1] as Date);

  const { events, undated, isLoading, isRefreshing, error, refresh } = useOrderCalendar({
    from,
    to,
    anchor,
    status,
    unpaid,
  });

  const showingToday = isSameMonth(cursor, today());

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

          {/*
            The navigation sits to the right of the picker: the picker says HOW
            the board is drawn, the arrows say WHICH month. Reading left to right,
            that is the order a person changes them in.
          */}
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="secondary"
              size="icon"
              onClick={() => onCursorChange(addMonths(cursor, -1))}
              aria-label="Previous month"
              title="Previous month"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            {/*
              The title is a plain label, not a button: a jump-to-month picker is
              a control with no caller yet, and a trigger that opens nothing is
              worse than no trigger.
            */}
            <span className="min-w-32 text-center text-sm font-medium text-ink-gray-8">
              {formatMonthTitle(cursor)}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              onClick={() => onCursorChange(addMonths(cursor, 1))}
              aria-label="Next month"
              title="Next month"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          <div className="grow" />

          {/*
            Disabled while the month on screen already holds today — the same
            courtesy ERPNext's own Today button extends. A control that would do
            nothing is better off saying so than moving the cursor invisibly.
          */}
          <Button
            type="button"
            variant="secondary"
            onClick={() => onCursorChange(today())}
            disabled={showingToday}
            title={showingToday ? 'This month is already on screen.' : 'Go to this month'}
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
            <MonthGrid cursor={cursor} events={events} todayKey={todayKey} onOpen={onOpenEvent} />
          )}
        </div>
      </CardContent>

      {/*
        The honest tail. A job with no promise date falls in no window, so without
        this line it would be missing from a screen that looks complete. The
        "show them" list follows with the day dialog.
      */}
      {undated.count > 0 && (
        <div className="border-t px-4 py-2 text-2xs text-ink-gray-6">
          {undated.count === 1
            ? '1 order has no due date and is not shown here.'
            : `${undated.count} orders have no due date and are not shown here.`}
        </div>
      )}
    </Card>
  );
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
