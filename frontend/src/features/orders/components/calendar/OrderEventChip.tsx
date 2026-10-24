import type { OrderCalendarEvent } from '@printsync/shared-types';
import { cn } from '../../../../shared/lib/cn';
import { formatOrderRef } from '../../../../shared/lib/orderRef';

/**
 * Is this job late?
 *
 * The same predicate the Orders table paints its Due Date column red with — a
 * promise date in the past on a job that has not finished — so the calendar and
 * the table cannot disagree about which work is overdue.
 */
export function isOverdue(event: OrderCalendarEvent, todayKey: string): boolean {
  if (!event.dueDate) return false;
  if (event.status === 'Completed' || event.status === 'Delivered') return false;
  return event.dueDate < todayKey;
}

interface OrderEventChipProps {
  event: OrderCalendarEvent;
  /** Today, as `YYYY-MM-DD`, so the tone is decided once per render pass. */
  todayKey: string;
  onOpen: (event: OrderCalendarEvent) => void;
  /**
   * Present only when the grid can be rescheduled.
   *
   * A calendar plotted by ORDER date has no drag: dropping a job on a day would
   * claim it was taken that day, and the only field a drop can honestly change is
   * the promise date. So the affordance is absent rather than present-and-wrong.
   */
  drag?: {
    isDragging: boolean;
    onDragStart: (event: OrderCalendarEvent) => void;
    onDragEnd: () => void;
    onMoveRequest: (event: OrderCalendarEvent) => void;
  };
}

/**
 * One job on the grid.
 *
 * ### What it says, and what it deliberately does not
 *
 * The customer's name, truncated — the same field ERPNext puts on its Sales Order
 * calendar, and the only one that fits a cell. The rest (reference, phase, due
 * date) rides the tooltip, because a chip that tried to say four things would say
 * none of them at 12px.
 *
 * ### The one colour rule
 *
 * PrintSync has a standing decision that **a work phase carries no colour** — the
 * Orders table renders every phase in `tone="neutral"` — so chips are not tinted
 * by status. The only colour on this grid is the table's own: overdue, in red.
 * A 2px bar carries it as well as the ink, so the signal survives for anyone who
 * cannot separate the hues.
 *
 * The whole chip is a `<button>`: clicking it opens the job, exactly as clicking
 * its row does in the table.
 */
export function OrderEventChip({ event, todayKey, onOpen, drag }: OrderEventChipProps) {
  const overdue = isOverdue(event, todayKey);

  return (
    <button
      type="button"
      onClick={() => onOpen(event)}
      /*
       * `draggable` only when the grid can reschedule. A completed drag does not
       * fire `click` in the browsers this app targets, so the same element can be
       * both a button that opens the job and a chip that can be carried — no
       * "ignore the next click" flag is needed, and adding one would be a timer to
       * get wrong in tests.
       */
      draggable={drag !== undefined}
      onDragStart={
        drag
          ? (dragged) => {
              // The id travels on the drag itself so the cell needs no shared
              // state to know what was dropped — and so a drop from another
              // window carries nothing usable.
              dragged.dataTransfer?.setData('text/plain', event.id);
              if (dragged.dataTransfer) dragged.dataTransfer.effectAllowed = 'move';
              drag.onDragStart(event);
            }
          : undefined
      }
      onDragEnd={drag?.onDragEnd}
      /*
       * `M` for "move" — the keyboard's way into the same dialog. Deliberately not
       * a per-day shortcut: `Alt+←` collides with the browser's history keys, and
       * moving one day at a time is not how a job gets pushed back a week.
       */
      onKeyDown={
        drag
          ? (pressed) => {
              const isPlainKey = !pressed.metaKey && !pressed.ctrlKey && !pressed.altKey;
              if (isPlainKey && pressed.key.toLowerCase() === 'm') {
                pressed.preventDefault();
                drag.onMoveRequest(event);
              }
            }
          : undefined
      }
      aria-keyshortcuts={drag ? 'm' : undefined}
      title={`${formatOrderRef(event.id)} · ${event.customer} · ${event.status}${
        event.dueDate ? ` · due ${event.dueDate}` : ''
      }${drag ? ' · press M to move' : ''}`}
      className={cn(
        'flex w-full min-w-0 items-center gap-1 rounded-[var(--radius-button)] px-1 py-0.5 text-left text-xs leading-4',
        'hover:bg-[var(--app-state-hover)]',
        drag && 'cursor-grab',
        drag?.isDragging && 'opacity-50',
        overdue ? 'text-ink-red-8' : 'text-ink-gray-8',
      )}
    >
      {overdue && (
        <span aria-hidden="true" className="h-3 w-0.5 shrink-0 rounded-full bg-ink-red-8" />
      )}
      <span className="min-w-0 truncate">{event.customer}</span>
    </button>
  );
}
