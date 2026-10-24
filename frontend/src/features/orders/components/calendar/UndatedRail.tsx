import type { OrderCalendarEvent } from '@printsync/shared-types';
import { Button } from '../../../../shared/components/ui';
import type { CalendarDragProps } from './drag';
import { OrderEventChip } from './OrderEventChip';

/**
 * How many chips the rail shows before the rest go behind "Show all".
 *
 * Eight is two rows on a laptop and four on a phone. The rail is a work surface,
 * not a list — if it grew to the length of the tail it would push the grid off
 * the screen, which is the opposite of its job.
 */
const RAIL_VISIBLE = 8;

interface UndatedRailProps {
  /** The undated jobs the search kept — never the whole tail. */
  events: OrderCalendarEvent[];
  /** How many undated jobs exist under the filters, before the search. */
  total: number;
  /** The search term, so the heading can say when it is narrowing the rail. */
  searchTerm: string;
  todayKey: string;
  onOpen: (event: OrderCalendarEvent) => void;
  /** The tail is longer than the rail — open the list. */
  onShowAll: () => void;
  /**
   * The same drag contract the grids use, minus their drop target.
   *
   * A job with no promise date is the one kind that most needs dragging *onto* a
   * day, so the rail is a drag source and not only a list.
   */
  drag?: Omit<CalendarDragProps, 'onDropDay'>;
}

/**
 * The jobs a due-date calendar cannot place — shown, and draggable onto a day.
 *
 * ### Why this replaced a footnote
 *
 * The undated tail used to be one sentence and a "Show them" button that opened a
 * dialog. That was honest, and it was a dead end: the reader could see that three
 * jobs had no promise date and still had no way to give them one from this screen.
 * A shop's actual move is "this job is due Thursday" — which is a drag, not a
 * dialog. So the tail is a rail of real chips: click one to open the job, drag one
 * onto a day to schedule it, and the confirm dialog the grid already uses asks
 * before anything is written.
 *
 * ### Why the heading still states the count
 *
 * Because the rail can be narrowed by the search box, and a list that silently
 * shows one of three is the same lie as a grid that hides rows. The count is the
 * filtered total, the "matching" figure is what is actually in the rail, and both
 * are derived from one set — so the sentence cannot contradict the chips under it.
 *
 * ### Why the chips are the grid's own chip
 *
 * A job looks the same wherever it appears: the same phase colour, the same
 * overdue bar (which an undated job never has), the same `M` for the keyboard
 * path. A second chip component would be a second look to keep in step.
 */
export function UndatedRail({
  events,
  total,
  searchTerm,
  todayKey,
  onOpen,
  onShowAll,
  drag,
}: UndatedRailProps) {
  const term = searchTerm.trim();
  const shown = events.slice(0, RAIL_VISIBLE);
  const hidden = events.length - shown.length;

  /*
   * One string rather than four spans, so the heading reads as a sentence — and so
   * a test can assert the whole line instead of hunting for a fragment that the
   * renderer split across text nodes.
   *
   * The count is the tail under the filters; the "matching" figure is what the rail
   * is actually holding. Both come from one set, so they cannot contradict the
   * chips underneath them.
   */
  const summary = [
    total === 1 ? '1 order' : `${total} orders`,
    term
      ? events.length === 0
        ? `none matching “${term}”`
        : `${events.length} matching “${term}”`
      : null,
    /*
      The hint is only true when there is something to drag with: in the
      order-date view there is no rail at all, and the sentence would be a promise
      the screen does not keep.
    */
    drag ? 'drag one onto a day to schedule it' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="border-t px-4 py-2">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-ink-gray-6">
        <span className="font-medium text-ink-gray-7">No due date</span>
        <span>{summary}</span>
        {hidden > 0 && (
          <Button type="button" variant="ghost" onClick={onShowAll}>
            Show all {events.length}
          </Button>
        )}
      </div>

      {shown.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {/*
            A fixed width per chip: `OrderEventChip` is `w-full` because a grid
            cell is its width, so the rail gives each one a column of its own
            instead of letting the whole row collapse into one chip.
          */}
          {shown.map((event) => (
            <div key={event.id} className="w-40">
              <OrderEventChip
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
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
