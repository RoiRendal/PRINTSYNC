import { Image as ImageIcon } from '../../../../shared/components/ui/icons';
import { Label } from '../../../../shared/components/ui';
import { useDesigns } from '../../../../app/stores/useDesignStore';
import type { Design } from '../../../designs/types';
import type { Order, OrderLineItem } from '../../types';

interface OrderVisualAssetsProps {
  order: Order;
  /** The line whose artwork is being shown. */
  activeLineItem: OrderLineItem;
}

function ImageFallback({ label }: { label: string }) {
  return (
    <div className="flex aspect-[3/2] flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border border-dashed bg-[var(--color-surface-gray-2)] text-ink-gray-6 dark:bg-[var(--color-surface-gray-2)]">
      <ImageIcon className="h-8 w-8 opacity-35" aria-hidden="true" />
      <p className="px-3 text-center text-2xs font-regular">{label}</p>
    </div>
  );
}

/**
 * Artwork being applied to the selected order line.
 */
export function OrderVisualAssets({ order, activeLineItem }: OrderVisualAssetsProps) {
  const { designs } = useDesigns();

  const getDesign = (id?: string): Design | undefined => designs.find((d) => d.id === id);

  const activeLineItemDesign = getDesign(activeLineItem?.designId || order.designId);

  return (
    <section className="space-y-2">
      <h3 className="label-caps text-ink-gray-6">
        Visual Assets
      </h3>
      <div className="space-y-1.5">
        <Label as="span">Custom design</Label>
        {activeLineItemDesign ? (
          <div className="relative aspect-[3/2] max-w-md overflow-hidden rounded-[var(--radius-card)] border">
            <img src={activeLineItemDesign.imageUrl} alt="Custom design" className="h-full w-full object-contain" />
          </div>
        ) : <ImageFallback label="No design attached" />}
      </div>
    </section>
  );
}
