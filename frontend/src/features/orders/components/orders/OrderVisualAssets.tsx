import { Image as ImageIcon } from '../../../../shared/components/ui/icons';
import { Label } from '../../../../shared/components/ui';
import { useDesigns } from '../../../../app/stores/useDesignStore';
import { useCatalog } from '../../../../app/stores/useCatalogStore';
import { isCustomOrder } from '../../utils/orderType';
import type { Design } from '../../../designs/types';
import type { InventoryItem } from '../../../inventory/types';
import type { Order, OrderLineItem } from '../../types';

interface OrderVisualAssetsProps {
  order: Order;
  /** The line whose product and artwork are being shown. */
  activeLineItem: OrderLineItem;
}

function ImageFallback({ label }: { label: string }) {
  return (
    <div className="flex aspect-square flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border border-dashed bg-[var(--color-surface-gray-2)] text-ink-gray-6 dark:bg-[var(--color-surface-gray-2)]">
      <ImageIcon className="h-8 w-8 opacity-35" aria-hidden="true" />
      <p className="px-3 text-center text-2xs font-regular">{label}</p>
    </div>
  );
}

/**
 * The product, and the artwork going onto it.
 *
 * A custom order shows both — what was bought and what was printed on it — and
 * a stock order shows only the product. The images are matched to the SELECTED
 * line, not to the order as a whole: one job can carry a sublimated jersey and a
 * DTF-printed shirt, so the artwork beside a line has to be that line's.
 */
export function OrderVisualAssets({ order, activeLineItem }: OrderVisualAssetsProps) {
  /*
   * The whole shelf, never the Inventory table's page.
   *
   * The product image is looked up here against the order's selected line. The
   * read used to be `useInventory().items` — the Inventory table's one page —
   * so an item sitting on page two simply was not found: the panel said "No
   * product image" beside a job whose product has one on the shelf, and the
   * answer changed with wherever the table happened to be paged. The catalogue
   * store is the same whole-shelf read the till sells against, and it is primed
   * at sign-in, so it needs no loading form of its own here.
   */
  const { items: inventoryItems } = useCatalog();
  const { designs } = useDesigns();
  const isCustom = isCustomOrder(order);

  const getDesign = (id?: string): Design | undefined => designs.find((d) => d.id === id);

  const activeLineItemDesign = getDesign(activeLineItem?.designId || order.designId);
  const activeLineInventoryItem: InventoryItem | undefined = activeLineItem
    ? (activeLineItem.itemId
        ? inventoryItems.find((i) => i.id === activeLineItem.itemId)
        : inventoryItems.find((i) => i.name.toLowerCase() === activeLineItem.name.toLowerCase()))
    : undefined;

  return (
    <section className="space-y-2">
      <h3 className="label-caps text-ink-gray-6">
        Visual Assets
      </h3>
      {isCustom ? (
        /*
          Product left, Custom design right — side by side again, at the Boss's
          call (2026-10-20). They were a column for one round, when this panel
          shared a row with the job's specifications; now the panel is full
          width and sits under it, so two tiles across the page are each half of
          it rather than two very tall blocks.
        */
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label as="span">Product</Label>
            {activeLineInventoryItem?.imageUrl ? (
              <div className="relative aspect-square overflow-hidden rounded-[var(--radius-card)] border">
                <img src={activeLineInventoryItem.imageUrl} alt={activeLineInventoryItem.name} className="h-full w-full object-contain" />
              </div>
            ) : <ImageFallback label="No product image" />}
          </div>
          <div className="space-y-1.5">
            <Label as="span">Custom design</Label>
            {activeLineItemDesign ? (
              <div className="relative aspect-square overflow-hidden rounded-[var(--radius-card)] border">
                <img src={activeLineItemDesign.imageUrl} alt="Custom design" className="h-full w-full object-contain" />
              </div>
            ) : <ImageFallback label="No design attached" />}
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label as="span">Product</Label>
          {activeLineInventoryItem?.imageUrl ? (
            <div className="relative aspect-square max-w-md overflow-hidden rounded-[var(--radius-card)] border">
              <img src={activeLineInventoryItem.imageUrl} alt={activeLineInventoryItem.name} className="h-full w-full object-contain" />
            </div>
          ) : <ImageFallback label="No product image" />}
        </div>
      )}
    </section>
  );
}
