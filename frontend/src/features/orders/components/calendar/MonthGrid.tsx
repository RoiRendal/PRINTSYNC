import type { OrderCalendarEvent } from '@printsync/shared-types';
import { cn } from '../../../../shared/lib/cn';
import {
  WEEKDAY_LABELS,
  isSameMonth,
  monthGridDays,
  toDateKey,
} from '../../../../shared/lib/calendar';
import { OrderEventChip } from './OrderEventChip';

interface MonthGridProps {
  /** Any day inside the month being drawn. */
  cursor: Date;
  events: OrderCalendarEvent[];
  /** Today, as `YYYY-MM-DD`. Passed in so every cell agrees on the same day. */
  todayKey: string;
  onOpen: (event: OrderCalendarEvent) => void;
}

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
export function MonthGrid({ cursor, events, todayKey, onOpen }: MonthGridProps) {
  const days = monthGridDays(cursor);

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
                  className="h-[104px] border-b border-r p-1 align-top last:border-r-0"
                >
                  <div className="flex justify-end">
                    {/*
                      Today is marked with an outline, never a border: a border
                      resizes the cell and shifts its whole row — the rule
                      `DateField` already follows.
                    */}
                    <span
                      className={cn(
                        'flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-2xs tabular-nums',
                        inMonth ? 'text-ink-gray-7' : 'text-ink-gray-4',
                        isToday && 'font-medium text-ink-gray-9 outline outline-1 outline-ink-gray-7',
                      )}
                    >
                      {day.getDate()}
                    </span>
                  </div>
                  {/*
                    The cell scrolls rather than hiding the tail: a month cell
                    holds three chips comfortably, and a busy day can hold six.
                    Truncating to three would drop real work off a screen that
                    looks complete, which is the one thing this grid must not do.
                  */}
                  <div className="scrollbar-thin mt-0.5 flex max-h-[74px] flex-col gap-0.5 overflow-y-auto">
                    {dayEvents.map((event) => (
                      <OrderEventChip
                        key={event.id}
                        event={event}
                        todayKey={todayKey}
                        onOpen={onOpen}
                      />
                    ))}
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
