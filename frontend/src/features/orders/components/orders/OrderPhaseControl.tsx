import { ChevronLeft, ChevronRight } from '../../../../shared/components/ui/icons';
import { Badge, Button, Card } from '../../../../shared/components/ui';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import { isCustomOrder } from '../../utils/orderType';
import { orderBalanceDue } from '../../utils/orderBalance';
import { workPhases, PhaseProgress } from './PhaseProgress';
import type { Order } from '../../types';

interface OrderPhaseControlProps {
  order: Order;
  /**
   * Moves the order one phase along, or nothing at all.
   *
   * The callback IS the editability. The order's page passes it and the card
   * renders its two arrows; the quick-look dialog passes nothing, and the card
   * then renders the phase as a fact — no arrows, no click, no warning to
   * confirm. A shared component deciding its own interactivity from a boolean
   * is a way to be wrong in two places at once; a callback that is either there
   * or not is a decision each surface makes for itself.
   */
  onAdvancePhase?: (order: Order, direction: -1 | 1) => void;
}

/**
 * The work-phase card: where a job stands, and — on the order's page — the two
 * moves along the board.
 *
 * Lifted out of the dialog intact, so the dialog and the order's page share one
 * card rather than two copies that drift. The floor reads the same progress bar
 * on both; the arrows appear only where the whole record is on screen.
 *
 * The warning on the forward move is the rule the manager's professor gave: a
 * job with an unpaid balance does not leave on its own. It is a `confirm`, not a
 * block — the floor is allowed to hand the goods over and sort the money out, so
 * the guard makes them say so rather than refusing the write.
 */
export function OrderPhaseControl({ order, onAdvancePhase }: OrderPhaseControlProps) {
  const { currencySymbol } = useBusinessBranding();
  const balanceDue = orderBalanceDue(order);

  /*
   * The card's name follows its nature, for the same reason its arrows do.
   *
   * "Update Work Phase" names what a card with arrows does. On the dialog's
   * read-only card it would name something the card no longer offers — so the
   * dialog reads "Work Phase", and the page, which really does update it, keeps
   * the verb. One rule rather than a heading each caller remembers to override.
   */
  const heading = onAdvancePhase ? 'Update Work Phase' : 'Work Phase';

  return (
    <Card variant="raised" padding="md">
      <h4 className="mb-3 label-caps text-ink-gray-6">{heading}</h4>
      <div className="flex items-center gap-3">
        {onAdvancePhase && (
          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={() => onAdvancePhase(order, -1)}
            disabled={workPhases.indexOf(order.status) === 0}
            aria-label="Move to the previous phase"
            title="Move to the previous phase"
            className="rounded-full"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
        <div className="flex-1 space-y-2">
          <PhaseProgress status={order.status} />
          <Badge variant="neutral" size="md">{order.status}</Badge>
        </div>
        {onAdvancePhase && (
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
            aria-label="Move to the next phase"
            title="Move to the next phase"
            className="rounded-full"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>
    </Card>
  );
}
