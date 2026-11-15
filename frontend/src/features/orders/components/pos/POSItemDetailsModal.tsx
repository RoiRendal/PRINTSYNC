import { Modal } from '../../../../shared/components/ui';
import type { Design } from '../../../designs/types';
import type { CartItem, PrintType } from '../../types';
import { POSItemDetails } from './POSItemDetails';

interface POSItemDetailsModalProps {
  isOpen: boolean;
  /** The line being inspected, or `undefined` when the modal is closed. */
  item?: CartItem;
  /** Its position in the cart — every mutation is addressed by index. */
  index: number;
  designs: Design[];
  posMode: 'retail' | 'custom';
  currencySymbol: string;
  onUpdateQty: (index: number, delta: number) => void;
  /** Sets one line's quantity outright, for the typed path. */
  onSetQty: (index: number, qty: number) => void;
  onSetLinePrice: (index: number, price: number) => void;
  onSetLineDiscount: (index: number, amount: number) => void;
  onSetQuantityDiscountEnabled: (index: number, enabled: boolean) => void;
  onSetBuy12Get1Enabled: (index: number, enabled: boolean) => void;
  /** Sets this line's apparel printing charge, in currency. */
  onSetLinePrintingCost: (index: number, amount: number) => void;
  /** Sets this line's printing process, or clears it (`null` = no printing). */
  onSetPrintType: (index: number, printType: PrintType | null, specs?: Pick<CartItem, 'dtfFrontPrintSize' | 'dtfBackPrintSize' | 'printSides'>) => void;
  onOpenDesignSelector: (index: number) => void;
  onRemove: (index: number) => void;
  onClose: () => void;
}

/**
 * One cart line, in a dialog rather than swapped into the cart panel.
 *
 * The pane used to REPLACE the list — one occupant at a time, so the panel's
 * geometry never moved. It grew up: the line now carries rate, discount, print
 * type and printing cost, and the Boss asked for the click-to-edit to work the
 * way "Add customer" does — a dialog over the list, which stays on screen.
 * Choosing "Select Design" from here opens the design picker over this one, and
 * the line keeps every edit made while both were open.
 *
 * **No footer, deliberately** — every control here writes straight through to
 * the cart line, so there is nothing to save. The modal closes on Escape, on the
 * header's close control, and on a click outside; removing the line closes it
 * too, because a modal about a line that no longer exists is a dead end.
 *
 * `max-w-[575px]` is the same small-dialog size the job details dialog takes.
 */
export function POSItemDetailsModal({
  isOpen,
  item,
  index,
  designs,
  posMode,
  currencySymbol,
  onUpdateQty,
  onSetQty,
  onSetLinePrice,
  onSetLineDiscount,
  onSetQuantityDiscountEnabled,
  onSetBuy12Get1Enabled,
  onSetLinePrintingCost,
  onSetPrintType,
  onOpenDesignSelector,
  onRemove,
  onClose,
}: POSItemDetailsModalProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={item?.name ?? 'Item Details'} maxWidth="max-w-[575px]">
      {item && (
        <POSItemDetails
          item={item}
          index={index}
          designs={designs}
          posMode={posMode}
          currencySymbol={currencySymbol}
          onUpdateQty={onUpdateQty}
          onSetQty={onSetQty}
          onSetLinePrice={onSetLinePrice}
          onSetLineDiscount={onSetLineDiscount}
          onSetQuantityDiscountEnabled={onSetQuantityDiscountEnabled}
          onSetBuy12Get1Enabled={onSetBuy12Get1Enabled}
          onSetLinePrintingCost={onSetLinePrintingCost}
          onSetPrintType={onSetPrintType}
          onRemove={onRemove}
          onOpenDesignSelector={onOpenDesignSelector}
        />
      )}
    </Modal>
  );
}
