import { useState } from 'react';
import type { OrderCalendarEvent } from '@printsync/shared-types';
import { cn } from '../../../../shared/lib/cn';
import {
  WEEKDAY_LABELS,
  isSameMonth,
  monthGridDays,
  toDateKey,
} from '../../../../shared/lib/calendar';
import type { CalendarDragProps } from './drag';
import { DayWorkload } from './DayWorkload';
import { OrderEventChip } from './OrderEventChip';

interface MonthGridProps {
  /** Any day inside the month being drawn. */
  cursor: Date;
  events: OrderCalendarEvent[];
  /** Today, as `YYYY-MM-DD`. Passed in so every cell agrees on the same day. */
  todayKey: string;
  onOpen: (event: OrderCalendarEvent) => void;
  /** The "+N more" overflow was pressed for that day. */
  onShowDay: (dayKey: string) => void;
  /** Absent when the grid is plotted by order date — there is nothing to move. */
  drag?: CalendarDragProps;
}

/**
 * How many chips a cell shows before the rest move behind "+N more".
 *
 * A cell is 104px: a 20px day number plus padding leaves room for three 18px
 * chips and the overflow link. Any more and the cell either grows (moving every
 * row below it) or scrolls (hiding work in a place nobody thinks to look).
 */
const MONTH_CELL_VISIBLE_EVENTS = 3;

/**
 * Six weeks of days, Sunday first, with a chip per job.
 *
 * ### Why a real `<table>`
 *
 * A month is a table: seven columns of weekdays and a row per week. Using one
 * gives the column headers to a screen reader for free, and it costs nothing —
 * the cells are `<td>`s with a day number and a list of buttons.
 *
 * ### Why the leading and trailing days are shown
 *
 * Because a job due on 28 September is on October's screen whether or not the
 * grid admits it. Hiding those cells would mean either losing the job or moving
 * it to the wrong day; the grid shows them and dims the number instead.
 *
 * ### Why the grid is always six rows
 *
 * Sizing it to the month makes it jump between five and six rows as the user
 * pages, which moves everything underneath it — the same reason `DateField`'s
 * panel is fixed at 42 cells.
 */
export function MonthGrid({ cursor, events, todayKey, onOpen, onShowDay, drag }: MonthGridProps) {
  const days = monthGridDays(cursor);
  /** The cell under the pointer while a job is being carried. */
  const [overKey, setOverKey] = useState<string | null>(null);

  /*
   * Bucket by day key, straight from the wire: `dueDate` and `date` are already
   * `YYYY-MM-DD`, so no `Date` round-trip can move a job across midnight.
   */
  const byDay = new Map<string, OrderCalendarEvent[]>();
  for (const event of events) {
    const key = event.dueDate ?? event.date;
    const bucket = byDay.get(key);
    if (bucket) bucket.push(event);
    else byDay.set(key, [event]);
  }

  const weeks = Array.from({ length: 6 }, (_, week) => days.slice(week * 7, week * 7 + 7));

  return (
    <table className="w-full table-fixed border-collapse">
      <caption className="sr-only">Orders by due date</caption>
      <thead>
        <tr>
          {WEEKDAY_LABELS.map((label) => (
            <th
              key={label}
              scope="col"
              className="border-b px-2 py-1.5 text-left text-2xs font-regular uppercase tracking-wide text-ink-gray-6"
            >
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={toDateKey(week[0] as Date)}>
            {week.map((day) => {
              const key = toDateKey(day);
              const isToday = key === todayKey;
              const inMonth = isSameMonth(day, cursor);
              const dayEvents = byDay.get(key) ?? [];

              return (
                <td
                  key={key}
                  data-date={key}
                  /*
                   * The drop target. `preventDefault` on dragOver is what makes a
                   * cell droppable at all — without it the browser refuses the drop
                   * and the drag simply ends where it started, with nothing said.
                   */
                  onDragOver={
                    drag
                      ? (dragged) => {
                          dragged.preventDefault();
                          if (dragged.dataTransfer) dragged.dataTransfer.dropEffect = 'move';
                          setOverKey(key);
                        }
                      : undefined
                  }
                  onDragLeave={drag ? () => setOverKey((current) => (current === key ? null : current)) : undefined}
                  onDrop={
                    drag
                      ? (dropped) => {
                          dropped.preventDefault();
                          setOverKey(null);
                          drag.onDropDay(key, dropped.dataTransfer?.getData('text/plain') ?? null);
                        }
                      : undefined
                  }
                  /*
                   * Tapping a day opens its list — which is the touch path to
                   * rescheduling, because a finger cannot carry a chip and
                   * drag-and-drop never fires for one. The list's rows carry a
                   * Move action.
                   *
                   * A pointer convenience, not a control: the cell is not
                   * focusable and claims no role, so a 42-cell grid gains no tab
                   * stops. Every job in the cell is still reachable by keyboard
                   * through its own chip (Enter opens, M moves), which is the part
                   * a cell can never be.
                   *
                   * A click that started on a chip or the overflow link is left
                   * alone — those have their own jobs to do.
                   */
                  onClick={(clicked) => {
                    if (dayEvents.length === 0) return;
                    if ((clicked.target as HTMLElement).closest('button')) return;
                    onShowDay(key);
                  }}
                  className={cn(
                    'h-[104px] border-b border-r p-1 align-top last:border-r-0',
                    // The cell under the pointer, so the drop has a destination
                    // the eye can see before it happens.
                    overKey === key && 'bg-[var(--app-state-hover)]',
                    // Only a day with work opens anything, so the cursor is the
                    // promise the click keeps.
                    dayEvents.length > 0 && 'cursor-pointer',
                  )}
                >
                  {/*
                    The day's own line: what it holds on the left, the date on the
                    right. The workload takes the space the number never used, so
                    the cell gains a fact without gaining a row — which matters,
                    because a row would move every chip below it and the grid is
                    fixed at six of them.
                  */}
                  <div className="flex items-center justify-between gap-1">
                    <DayWorkload events={dayEvents} muted={!inMonth} />
                    {/*
                      Today is marked with an outline, never a border: a border
                      resizes the cell and shifts its whole row — the rule
                      `DateField` already follows.
                    */}
                    <span
                      className={cn(
                        'flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1 text-2xs tabular-nums',
                        inMonth ? 'text-ink-gray-7' : 'text-ink-gray-4',
                        isToday && 'font-medium text-ink-gray-9 outline outline-1 outline-ink-gray-7',
                      )}
                    >
                      {day.getDate()}
                    </span>
                  </div>
                  {/*
                    Three chips, then the overflow link. The rest of the day is
                    one click away rather than truncated: a month that hides work
                    is a month that lies about the workload, which is the one
                    thing this grid must not do.
                  */}
                  <div className="mt-0.5 flex flex-col gap-0.5">
                    {dayEvents.slice(0, MONTH_CELL_VISIBLE_EVENTS).map((event) => (
                      <OrderEventChip
                        key={event.id}
                        event={event}
                        todayKey={todayKey}
                        onOpen={onOpen}
                        {...(drag
                          ? {
                              drag: {
                                isDragging: drag.draggingId === event.id,
                                onDragStart: drag.onDragStart,
                                onDragEnd: drag.onDragEnd,
                                onMoveRequest: drag.onMoveRequest,
                              },
                            }
                          : {})}
                      />
                    ))}
                    {dayEvents.length > MONTH_CELL_VISIBLE_EVENTS && (
                      <button
                        type="button"
                        onClick={() => onShowDay(key)}
                        className="w-full rounded-[var(--radius-button)] px-1 py-0.5 text-left text-2xs text-ink-gray-6 hover:bg-[var(--app-state-hover)] hover:text-ink-gray-8"
                        aria-label={`Show all ${dayEvents.length} orders on ${key}`}
                      >
                        +{dayEvents.length - MONTH_CELL_VISIBLE_EVENTS} more
                      </button>
                    )}
                  </div>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
