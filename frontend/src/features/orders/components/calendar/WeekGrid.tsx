import { useState } from 'react';
import type { OrderCalendarEvent } from '@printsync/shared-types';
import { cn } from '../../../../shared/lib/cn';
import { WEEKDAY_LABELS, toDateKey, weekDays } from '../../../../shared/lib/calendar';
import type { CalendarDragProps } from './drag';
import { DayWorkload } from './DayWorkload';
import { OrderEventChip } from './OrderEventChip';

interface WeekGridProps {
  /** Any day inside the week being drawn. */
  cursor: Date;
  events: OrderCalendarEvent[];
  /** Today, as `YYYY-MM-DD`. */
  todayKey: string;
  onOpen: (event: OrderCalendarEvent) => void;
  /** The column was tapped — open its list, which carries the Move action. */
  onShowDay: (dayKey: string) => void;
  /** Absent when the grid is plotted by order date — there is nothing to move. */
  drag?: CalendarDragProps;
}

/**
 * Seven columns, one per day, with the day's jobs stacked under its header.
 *
 * ### Why a week and not a time grid
 *
 * ERPNext's calendar offers a `timeGridWeek` with hours down the side. Nothing in
 * PrintSync has a time — a job is promised for a *day* — so an hour grid would be
 * twenty-four empty rows with everything in a heap at the top. This is a week of
 * days, which is the unit the shop actually plans in.
 *
 * ### Why the header carries the date, not just the weekday
 *
 * A week strip that says "Mon Tue Wed" and nothing else cannot answer "which
 * Monday is this?", and the title above it only names the range once. The number
 * under each name is the cheapest way to make the column unambiguous.
 */
export function WeekGrid({ cursor, events, todayKey, onOpen, onShowDay, drag }: WeekGridProps) {
  const days = weekDays(cursor);
  /** The column under the pointer while a job is being carried. */
  const [overKey, setOverKey] = useState<string | null>(null);

  /*
   * Bucketed straight from the wire — `dueDate` and `date` are already day keys,
   * so no `Date` round-trip can move a job across midnight.
   */
  const byDay = new Map<string, OrderCalendarEvent[]>();
  for (const event of events) {
    const key = event.dueDate ?? event.date;
    const bucket = byDay.get(key);
    if (bucket) bucket.push(event);
    else byDay.set(key, [event]);
  }

  return (
    <table className="w-full table-fixed border-collapse">
      <caption className="sr-only">Orders by due date, one column per day</caption>
      <thead>
        <tr>
          {days.map((day) => {
            const key = toDateKey(day);
            const isToday = key === todayKey;
            return (
              <th
                key={key}
                scope="col"
                className="border-b px-2 py-1.5 text-left align-bottom font-regular"
              >
                <span className="block text-2xs uppercase tracking-wide text-ink-gray-6">
                  {WEEKDAY_LABELS[day.getDay()]}
                </span>
                {/*
                  The date and the day's workload on one line. The column body is
                  where the chips live; a figure that scrolled with them would
                  leave the reader unable to compare seven columns at once, which
                  is the only reason to be in this view.
                */}
                <div className="mt-0.5 flex items-center gap-1.5">
                  {/*
                    Today is an outline on the number, never a border on the cell:
                    a border would resize that one column and shift the row — the
                    rule `DateField` and the month grid both follow.
                  */}
                  <span
                    className={cn(
                      'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-2xs tabular-nums text-ink-gray-7',
                      isToday && 'font-medium text-ink-gray-9 outline outline-1 outline-ink-gray-7',
                    )}
                  >
                    {day.getDate()}
                  </span>
                  <DayWorkload events={byDay.get(key) ?? []} />
                </div>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        <tr>
          {days.map((day) => {
            const key = toDateKey(day);
            const dayEvents = byDay.get(key) ?? [];
            return (
              <td
                key={key}
                data-date={key}
                /*
                 * A fixed height, not `min-h`: the week must not change height as
                 * the reader pages through weeks with different workloads, or
                 * everything under it moves.
                 */
                /*
                 * The drop target. `preventDefault` on dragOver is what makes a
                 * column droppable at all — without it the browser refuses the drop
                 * and the drag ends where it started, with nothing said.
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
                 * Tapping a column opens its list, which is the touch path to
                 * rescheduling — a finger cannot carry a chip, and drag-and-drop
                 * never fires for one. Same rule as the month grid: the cell is a
                 * pointer convenience, not a control, so it takes no tab stop and
                 * leaves a click that started on a chip alone.
                 */
                onClick={(clicked) => {
                  if (dayEvents.length === 0) return;
                  if ((clicked.target as HTMLElement).closest('button')) return;
                  onShowDay(key);
                }}
                className={cn(
                  'h-[420px] border-b border-r p-1 align-top last:border-r-0',
                  overKey === key && 'bg-[var(--app-state-hover)]',
                  dayEvents.length > 0 && 'cursor-pointer',
                )}
              >
                <div className="scrollbar-thin flex h-full flex-col gap-0.5 overflow-y-auto">
                  {dayEvents.map((event) => (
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
                </div>
              </td>
            );
          })}
        </tr>
      </tbody>
    </table>
  );
}
