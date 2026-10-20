import { ChevronLeft, ChevronRight } from '../../../../shared/components/ui/icons';
import { Badge, Button, Card } from '../../../../shared/components/ui';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import { isCustomOrder } from '../../utils/orderType';
import { orderBalanceDue } from '../../utils/orderBalance';
import { workPhases, PhaseProgress } from './PhaseProgress';
import type { Order } from '../../types';

interface OrderPhaseControlProps {
  order: Order;
  onAdvancePhase: (order: Order, direction: -1 | 1) => void;
}

/**
 * The work-phase card: where a job is, and the two moves along the board.
 *
 * Lifted out of the dialog intact — the same card now sits on the order's page,
 * and two copies would have drifted on the one control the shop floor uses most.
 *
 * The warning on the forward move is the rule the manager's professor gave: a
 * job with an unpaid balance does not leave on its own. It is a `confirm`, not a
 * block — the floor is allowed to hand the goods over and sort the money out, so
 * the guard makes them say so rather than refusing the write.
 */
export function OrderPhaseControl({ order, onAdvancePhase }: OrderPhaseControlProps) {
  const { currencySymbol } = useBusinessBranding();
  const balanceDue = orderBalanceDue(order);

  return (
    <Card variant="raised" padding="md">
      <h4 className="mb-3 label-caps text-ink-gray-6">Update Work Phase</h4>
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="icon"
          onClick={() => onAdvancePhase(order, -1)}
          disabled={workPhases.indexOf(order.status) === 0}
          className="rounded-full"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <div className="flex-1 space-y-2">
          <PhaseProgress status={order.status} />
          <Badge variant="neutral" size="md">{order.status}</Badge>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="icon"
          onClick={() => {
            if (isCustomOrder(order) && balanceDue > 0 && order.status === 'Ready for Pickup') {
              if (!window.confirm(`This order has an unpaid balance of ${currencySymbol}${balanceDue.toFixed(2)}. Proceed to Delivered anyway?`)) return;
            }
            onAdvancePhase(order, 1);
          }}
          disabled={workPhases.indexOf(order.status) === workPhases.length - 1}
          className="rounded-full"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </Card>
  );
}
