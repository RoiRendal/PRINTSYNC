import type { OrderCalendarEvent } from '@printsync/shared-types';
import { Button, DateField, Modal } from '../../../../shared/components/ui';
import { InlineAlert } from '../../../../shared/components/feedback/InlineAlert';
import { formatDayTitle, parseDateKey } from '../../../../shared/lib/calendar';
import { formatOrderRef } from '../../../../shared/lib/orderRef';

interface OrderDueDateConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** The job being moved. Its `dueDate` is the "currently" side of the sentence. */
  event: OrderCalendarEvent | null;
  /** The chosen day, `YYYY-MM-DD` — dropped on, or typed. */
  nextDate: string;
  onDateChange: (value: string) => void;
  isSaving: boolean;
  /** What the server said when the move was refused, if it was. */
  error: string | null;
  onConfirm: () => void;
}

/**
 * "Move this job to a new date?" — asked before the write, like every other write
 * on this board.
 *
 * A drag is the easiest gesture on a calendar to make by accident: a chip under
 * the pointer, a slip of the hand, and a promise date has moved with nothing
 * said. The board already asks before a phase move and before an undo; a date is
 * a promise to a customer, so it gets the same courtesy.
 *
 * It is a `Modal`, not `window.confirm` — the app removed its last native confirm
 * on purpose, because a native dialog cannot name what is being changed or show
 * the server's refusal in place.
 *
 * ### The date is editable, and that is the accessibility story
 *
 * A drag has no keyboard equivalent, and inventing a per-day shortcut
 * (`Alt+←` to move a day back) collides with the browser's own history keys and
 * only ever moves one day at a time. So the dialog carries a real `DateField`:
 * dropped into, it confirms what the pointer chose; opened from the keyboard (the
 * chip's `M`), it is the whole interaction. One write path either way.
 */
export function OrderDueDateConfirmDialog({
  isOpen,
  onClose,
  event,
  nextDate,
  onDateChange,
  isSaving,
  error,
  onConfirm,
}: OrderDueDateConfirmDialogProps) {
  const current = event?.dueDate ? parseDateKey(event.dueDate) : null;
  // Moving a job to the day it is already due is not a move, and the server would
  // be asked to write the same value back.
  const unchanged = Boolean(event?.dueDate) && nextDate === event?.dueDate;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Move this job?"
      maxWidth="max-w-md"
      /*
       * Secondary left, primary right — the shell's own arrangement, so the
       * dominant action lands where the eye already is on every other dialog in
       * the app.
       */
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={onConfirm}
            disabled={isSaving || !nextDate || unchanged}
          >
            {isSaving ? 'Moving…' : 'Move job'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-ink-gray-7">
          {event ? (
            <>
              <span className="font-medium text-ink-gray-9">{event.customer}</span>
              {' · '}
              {formatOrderRef(event.id)}
            </>
          ) : null}
        </p>

        {/* Spelled out, not a bare key: the weekday is what the reader checks. */}
        <p className="text-sm text-ink-gray-8">
          {current ? `Currently due ${formatDayTitle(current)}` : 'No promise date on this job yet'}
        </p>

        <div className="space-y-1">
          <span className="block text-2xs font-medium text-ink-gray-6">New promise date</span>
          <DateField
            value={nextDate}
            onChange={onDateChange}
            disabled={isSaving}
            ariaLabel="New promise date"
          />
        </div>

        {error && <InlineAlert message={error} />}
      </div>
    </Modal>
  );
}
