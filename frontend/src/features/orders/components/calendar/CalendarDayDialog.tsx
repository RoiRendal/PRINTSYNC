import type { OrderCalendarEvent } from '@printsync/shared-types';
import { Button, Modal, StatusLabel } from '../../../../shared/components/ui';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import { cn } from '../../../../shared/lib/cn';
import { formatOrderRef } from '../../../../shared/lib/orderRef';
import { phaseTone } from '../../utils/phaseTone';
import { canReschedule } from '../../utils/orderEditability';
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
  /**
   * A line under the list, for a set that is larger than the list.
   *
   * The undated tail is read whole but only carried back 100 rows, so this is
   * where the dialog admits it is showing a page of it. Absent for a day's
   * overflow, which is never truncated — every job in the window is in hand.
   */
  note?: string;
  /**
   * Moves one job to another day, when the board can be rescheduled.
   *
   * This is the touch path. HTML5 drag-and-drop does not fire on touch at all, so
   * on a tablet a chip could be tapped but never carried — the only way to move a
   * promise date was a hardware keyboard's `M`. A row-level action gives the same
   * outcome with taps: open the day, pick the job, pick a date.
   *
   * Absent when the board is plotted by order date, where there is nothing a drop
   * could honestly change.
   */
  onMove?: (event: OrderCalendarEvent) => void;
}

/**
 * The jobs a grid cell could not show, listed.
 *
 * Two callers, one component: the month cell's "+N more" and the footnote's
 * "Show them". They are the same question — "what is in this set?" — asked of a
 * day and of the undated tail, so a second dialog would be a second layout to
 * keep in step.
 *
 * The month grid can overflow its nine visible chips and the undated tail can
 * contain many jobs; the rest are one click away rather than truncated, because
 * a calendar that hides work behind a scroll or a cut-off lies about workload.
 */
export function CalendarDayDialog({
  isOpen,
  onClose,
  title,
  events,
  todayKey,
  onOpen,
  note,
  onMove,
}: CalendarDayDialogProps) {
  const { currencySymbol } = useBusinessBranding();

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} maxWidth="max-w-lg">
      {events.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-gray-6">No orders here.</p>
      ) : (
        <ul className="space-y-0.5">
          {events.map((event, index) => {
            const overdue = isOverdue(event, todayKey);
            return (
              /*
                The row is a container of TWO controls, not one button with a
                second inside it: a button inside a button is invalid HTML and the
                browser's parser decides what to do with it, which is not a thing
                to leave to chance. The open target keeps the whole row's width
                minus the action, so the row still reads as one row.
              */
              <li key={event.id} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onOpen(event)}
                  data-autofocus={index === 0 || undefined}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-[var(--radius-button)] px-2 py-1.5 text-left hover:bg-[var(--app-state-hover)]"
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
                      {formatOrderRef(event.id)} ·{' '}
                      {/*
                        The phase keeps its own colour here, so the chip a reader
                        just clicked and the row they land on are the same colour.
                        The word is beside it either way — this dialog is where a
                        colour-only chip becomes readable.
                      */}
                      <StatusLabel tone={phaseTone(event.status)}>{event.status}</StatusLabel>
                    </span>
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-ink-gray-7">
                    {currencySymbol}
                    {event.amount.toFixed(2)}
                  </span>
                </button>

                {/*
                  Gated by the SAME predicate the chip uses, not by `onMove`
                  alone: a finished job's promise has already been kept, and this
                  is a second surface onto the same action — the exact place a
                  gate gets forgotten and a Delivered job quietly becomes
                  reschedulable again.
                */}
                {onMove && canReschedule(event) && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => onMove(event)}
                    aria-label={`Move ${event.customer} to another day`}
                    title="Move to another day"
                    className="shrink-0"
                  >
                    Move
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {note && <p className="pt-2 text-2xs text-ink-gray-6">{note}</p>}
    </Modal>
  );
}
