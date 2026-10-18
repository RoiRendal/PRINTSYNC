import { Button, SurfaceCard } from '../../../../shared/components/ui';
import { cn } from '../../../../shared/lib/cn';
import type { PrintableDocument } from '../../types/printableDocument';

export interface POSToolbarProps {
  /** The last completed sale, kept printable after the dialog closed. */
  lastDocument: { document: PrintableDocument; label: string } | null;
  onReopenLastDocument: () => void;
  /** Layout the page owns — the till is a fixed-height column, so the bar must
   *  be told not to shrink. */
  className?: string;
}

/**
 * The top bar of the POS screen: the "Last receipt" button that reopens the
 * paperwork for the most recent sale after the checkout dialog has dismissed
 * itself. Before the first sale there is nothing to show, so the bar renders
 * nothing at all rather than an empty strip.
 *
 * It used to carry the Retail/Custom mode switch on the left. That switch moved
 * to the catalog's toolbar — the till's own list — in a row of its own above
 * the category filter and search box: it decides what gets rung up, so it sits
 * beside the items it is choosing from, and the bar is left with the one
 * control that is about a SALE rather than about the cart.
 *
 * The Terminal/History switch left earlier (R6) and became Custom Orders /
 * Retail Sales on the Orders page, where the records are.
 *
 * Pure presentational — every action is handed back to the page, which owns the
 * state behind it. It exists only to lift this markup out of `POSPage`, which had
 * grown to 900+ lines (R11).
 */
export function POSToolbar({
  lastDocument,
  onReopenLastDocument,
  className,
}: POSToolbarProps) {
  /*
   * The receipt button is the bar's only remaining occupant, and it only exists
   * once a sale has completed. Rendering an empty bordered strip above the till
   * until then would be dead space — the mode switch that used to fill this bar
   * lives in the catalog's toolbar now — so the bar appears with the first sale
   * and stays for the rest of the visit.
   */
  if (!lastDocument) return null;

  return (
    <SurfaceCard className={cn('flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:justify-end', className)}>
      {/*
        Right-aligned on `lg`, the side it occupied when the mode switch sat
        opposite it: the button has not moved, only the control that shared the
        bar with it.
      */}
      <div className="flex items-center gap-2">
        {/*
          Stays on screen after a sale, not just during it. The checkout dialog
          dismisses itself two seconds after confirming, so without this the
          receipt was reachable only by whoever happened to click in time.
        */}
        <Button
          type="button"
          variant="secondary"
          onClick={onReopenLastDocument}
          title={`Reopen the receipt for ${lastDocument.document.reference}`}
          className="max-w-[240px]"
        >
          <span className="truncate">
            Last receipt · <span className="tabular-nums">{lastDocument.label}</span>
          </span>
        </Button>
      </div>
    </SurfaceCard>
  );
}
