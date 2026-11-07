import { Button, Modal } from '../../../../shared/components/ui';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import { isCustomOrder } from '../../utils/orderType';
import { orderBalanceDue } from '../../utils/orderBalance';
import { workPhases } from './PhaseProgress';
import type { Order } from '../../types';

interface OrderPhaseConfirmDialogProps {
  /** The order whose move is being confirmed. */
  order: Order;
  /**
   * Which arrow was pressed — `1` for the forward move, `-1` for the backward
   * one — or `null` when no move is pending, in which case the dialog renders
   * nothing at all. Closed-is-unrendered is the same decision
   * `OrderJobTicketDialog` makes with its order prop: there is no half-open
   * dialog to keep in step.
   */
  direction: -1 | 1 | null;
  /** The move was declined — the dialog closes and nothing is written. */
  onClose: () => void;
  /** The move was confirmed — the caller performs the write. */
  onConfirm: () => void;
}

/**
 * The question that stands between an arrow and the write.
 *
 * A phase move is the shop floor's most frequent write, and the arrows sit one
 * mis-tap away from the progress bar — so the move is confirmed, on both
 * directions, before it is sent. The dialog names both ends of the move rather
 * than saying "are you sure": the person confirming needs to see that a click
 * moves this job from Ready for Pickup to Delivered, because Delivered is the
 * end of the board.
 *
 * The balance warning is the rule the manager's professor gave and the arrows
 * have carried since they were drawn: a job with an unpaid balance does not
 * leave on its own. It used to be a `window.confirm` on the forward arrow only;
 * it lives here now so every move is asked the same way, and the money warning
 * rides the question instead of standing alone as a browser dialog the rest of
 * the app never uses.
 */
export function OrderPhaseConfirmDialog({
  order,
  direction,
  onClose,
  onConfirm,
}: OrderPhaseConfirmDialogProps) {
  const { currencySymbol } = useBusinessBranding();

  if (direction === null) return null;

  const currentIndex = workPhases.indexOf(order.status);
  const from = workPhases[currentIndex];
  const to = workPhases[currentIndex + direction];
  const balanceDue = orderBalanceDue(order);

  /*
   * The warning rides the FORWARD move out of Ready for Pickup, and only for a
   * custom order that still owes money — the case where the goods leave with
   * the balance outstanding. A retail receipt has no balance to leave behind,
   * and any other move is not a hand-over.
   */
  const warnsAboutBalance =
    direction === 1 && order.status === 'Ready for Pickup' && isCustomOrder(order) && balanceDue > 0;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Update Work Phase"
      maxWidth="max-w-sm"
      footer={
        <>
          <Button data-autofocus type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="primary" onClick={onConfirm}>
            Confirm
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-ink-gray-8">
          Are you sure you want to move this order from {from} to {to}?
        </p>
        {warnsAboutBalance && (
          <p className="text-sm text-ink-gray-8">
            This order has an unpaid balance of {currencySymbol}
            {balanceDue.toFixed(2)}. Proceed to Delivered anyway?
          </p>
        )}
      </div>
    </Modal>
  );
}
