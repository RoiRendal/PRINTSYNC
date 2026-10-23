import type { OrderCalendarEvent } from '@printsync/shared-types';
import { Modal } from '../../../../shared/components/ui';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import { cn } from '../../../../shared/lib/cn';
import { formatOrderRef } from '../../../../shared/lib/orderRef';
import { isOverdue } from './OrderEventChip';

interface CalendarDayDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** What the list is — a day ("Thursday, 29 October 2026") or "No due date". */
  title: string;
  events: OrderCalendarEvent[];
  /** Today, as `YYYY-MM-DD`, so a late job reads as late here too. */
  todayKey: string;
  onOpen: (event: OrderCalendarEvent) => void;
}

/**
 * The jobs a grid cell could not show, listed.
 *
 * Two callers, one component: the month cell's "+N more" and the footnote's
 * "Show them". They are the same question — "what is in this set?" — asked of a
 * day and of the undated tail, so a second dialog would be a second layout to
 * keep in step.
 *
 * A day cell holds three chips comfortably and a busy day holds six; the rest
 * are one click away rather than truncated, because a month that hides work
 * behind a scroll or a cut-off is a month that lies about the workload.
 */
export function CalendarDayDialog({
  isOpen,
  onClose,
  title,
  events,
  todayKey,
  onOpen,
}: CalendarDayDialogProps) {
  const { currencySymbol } = useBusinessBranding();

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} maxWidth="max-w-lg">
      {events.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-gray-6">No orders here.</p>
      ) : (
        <ul className="space-y-0.5">
          {events.map((event) => {
            const overdue = isOverdue(event, todayKey);
            return (
              <li key={event.id}>
                <button
                  type="button"
                  onClick={() => onOpen(event)}
                  className="flex w-full items-center gap-3 rounded-[var(--radius-button)] px-2 py-1.5 text-left hover:bg-[var(--app-state-hover)]"
                >
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        'block truncate text-sm',
                        overdue ? 'text-ink-red-8' : 'text-ink-gray-8',
                      )}
                    >
                      {event.customer}
                    </span>
                    <span className="block truncate text-2xs text-ink-gray-6">
                      {formatOrderRef(event.id)} · {event.status}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-ink-gray-7">
                    {currencySymbol}
                    {event.amount.toFixed(2)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
