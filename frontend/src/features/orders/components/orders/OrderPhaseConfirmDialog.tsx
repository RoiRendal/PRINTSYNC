import { Button, Modal } from '../../../../shared/components/ui';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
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
   * moves this job from In Transit to Delivered, because Delivered is the
 * end of the board.
 *
 * An order cannot leave the board for Delivered while any balance remains.
 * The final move names the amount due and cannot be confirmed until the order
 * has been paid in full.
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

  const deliversOrder = direction === 1 && order.status === 'In Transit' && to === 'Delivered';
  const deliveryBlocked = deliversOrder && balanceDue > 0;

  if (deliveryBlocked) {
    return (
      <Modal
        isOpen
        onClose={onClose}
        title="Payment Required"
        maxWidth="max-w-sm"
        footer={
          <Button data-autofocus type="button" variant="primary" onClick={onClose}>
            Close
          </Button>
        }
      >
        <p className="text-sm text-ink-gray-8">
          This order cannot be marked Delivered until it is paid in full. Record the remaining payment of {currencySymbol}{balanceDue.toFixed(2)} before trying again.
        </p>
      </Modal>
    );
  }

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
        {deliversOrder ? (
          <p className="text-sm text-ink-gray-8">
            Move this order from {from} to {to}? Once delivered, it will be read-only.
          </p>
        ) : (
          <p className="text-sm text-ink-gray-8">
            Are you sure you want to move this order from {from} to {to}?
          </p>
        )}
      </div>
    </Modal>
  );
}
