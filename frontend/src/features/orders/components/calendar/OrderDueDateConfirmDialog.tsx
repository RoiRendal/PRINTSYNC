import type { OrderCalendarEvent } from '@printsync/shared-types';
import { Button, Modal } from '../../../../shared/components/ui';
import { InlineAlert } from '../../../../shared/components/feedback/InlineAlert';
import { formatDayTitle, parseDateKey } from '../../../../shared/lib/calendar';
import { formatOrderRef } from '../../../../shared/lib/orderRef';

interface OrderDueDateConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** The job being moved. Its `dueDate` is the "from" side of the sentence. */
  event: OrderCalendarEvent | null;
  /** The day it is being dropped on, `YYYY-MM-DD`. */
  nextDate: string;
  isSaving: boolean;
  /** What the server said when the move was refused, if it was. */
  error: string | null;
  onConfirm: () => void;
}

/**
 * "Move this job from here to there?" — asked before the write, like every other
 * write on this board.
 *
 * A drag is the easiest gesture on a calendar to make by accident: a chip under
 * the pointer, a slip of the hand, and a promise date has moved with nothing
 * said. The board already asks before a phase move and before an undo; a date is
 * a promise to a customer, so it gets the same courtesy.
 *
 * It is a `Modal`, not `window.confirm` — the app removed its last native confirm
 * on purpose, because a native dialog cannot name what is being changed or show
 * the server's refusal in place.
 */
export function OrderDueDateConfirmDialog({
  isOpen,
  onClose,
  event,
  nextDate,
  isSaving,
  error,
  onConfirm,
}: OrderDueDateConfirmDialogProps) {
  const from = event?.dueDate ? parseDateKey(event.dueDate) : null;
  const to = parseDateKey(nextDate);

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
          <Button type="button" variant="primary" onClick={onConfirm} disabled={isSaving}>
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

        {/*
          Both dates spelled out in full, not as two bare keys: "2026-10-28" asks
          the reader to work out which weekday that is, and the weekday is the
          thing they are actually checking.
        */}
        <p className="text-sm text-ink-gray-8">
          {from ? `From ${formatDayTitle(from)}` : 'From no promise date'}
          <span className="mx-1 text-ink-gray-5">→</span>
          <span className="font-medium">{to ? formatDayTitle(to) : nextDate}</span>
        </p>

        {error && <InlineAlert message={error} />}
      </div>
    </Modal>
  );
}
