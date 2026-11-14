import { useState } from 'react';
import { ChevronLeft, ChevronRight } from '../../../../shared/components/ui/icons';
import { Badge, Button, Card } from '../../../../shared/components/ui';
import { workPhases, PhaseProgress } from './PhaseProgress';
import { OrderPhaseConfirmDialog } from './OrderPhaseConfirmDialog';
import { phaseTone } from '../../utils/phaseTone';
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
 * The arrows do not write on their own: each press opens `OrderPhaseConfirmDialog`,
 * which names the move and waits. A phase change is the floor's most frequent
 * write and the arrows sit one mis-tap from the progress bar, so the confirm is
 * the rule rather than the exception — including the professor's warning that a
 * job with an unpaid balance does not leave on its own, which the dialog carries.
 */
export function OrderPhaseControl({ order, onAdvancePhase }: OrderPhaseControlProps) {
  /** Which arrow is awaiting its answer, or `null` when no move is pending. */
  const [confirmDirection, setConfirmDirection] = useState<-1 | 1 | null>(null);

  /*
   * The card's name follows its nature, for the same reason its arrows do.
   *
   * "Update Work Phase" names what a card with arrows does. On the dialog's
   * read-only card it would name something the card no longer offers — so the
   * dialog reads "Work Phase", and the page, which really does update it, keeps
   * the verb. One rule rather than a heading each caller remembers to override.
   */
  const canAdvance = onAdvancePhase !== undefined && order.status !== 'Cancelled';
  const heading = canAdvance ? 'Update Work Phase' : 'Work Phase';

  return (
    <Card variant="raised" padding="md">
      <h3 className="mb-3 label-caps text-ink-gray-6">{heading}</h3>
      <div className="flex items-center gap-3">
        {canAdvance && (
          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={() => setConfirmDirection(-1)}
            disabled={order.status === 'Delivered' || workPhases.indexOf(order.status) === 0}
            aria-label="Move to the previous phase"
            title="Move to the previous phase"
            className="rounded-full max-sm:h-11 max-sm:w-11"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
        <div className="flex-1 space-y-2">
          <PhaseProgress status={order.status} />
          {/*
            The phase wears its own colour here too. The progress bar above stays
            neutral on purpose: it answers "how far along", which is a quantity,
            while the badge answers "which phase", which is the thing that has a
            colour. Tinting the bar as well would make two things say the same
            thing twice and neither say the other.
          */}
          <Badge variant={phaseTone(order.status)} size="md">{order.status}</Badge>
        </div>
        {canAdvance && (
          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={() => setConfirmDirection(1)}
            disabled={order.status === 'Delivered' || workPhases.indexOf(order.status) === workPhases.length - 1}
            aria-label="Move to the next phase"
            title="Move to the next phase"
            className="rounded-full max-sm:h-11 max-sm:w-11"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>
      {canAdvance && onAdvancePhase && (
        <OrderPhaseConfirmDialog
          order={order}
          direction={confirmDirection}
          onClose={() => setConfirmDirection(null)}
          onConfirm={() => {
            const direction = confirmDirection;
            setConfirmDirection(null);
            if (direction !== null) onAdvancePhase(order, direction);
          }}
        />
      )}
    </Card>
  );
}
