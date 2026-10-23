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
export function OrderEventChip({ event, todayKey, onOpen }: OrderEventChipProps) {
  const overdue = isOverdue(event, todayKey);

  return (
    <button
      type="button"
      onClick={() => onOpen(event)}
      title={`${formatOrderRef(event.id)} · ${event.customer} · ${event.status}${
        event.dueDate ? ` · due ${event.dueDate}` : ''
      }`}
      className={cn(
        'flex w-full min-w-0 items-center gap-1 rounded-[var(--radius-button)] px-1 py-0.5 text-left text-xs leading-4',
        'hover:bg-[var(--app-state-hover)]',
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
