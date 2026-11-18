import {
  Card,
} from '../../../../shared/components/ui';
import { cn } from '../../../../shared/lib/cn';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import { isCustomOrder } from '../../utils/orderType';
import { printTypeLabel } from '../../utils/printType';
import { orderBalanceDue, orderTotalPaid } from '../../utils/orderBalance';
import type { Order, OrderLineItem } from '../../types';

interface OrderSpecificationsCardProps {
  order: Order;
  /** The order's lines, already split out of a legacy `item` string when needed. */
  lineItems: OrderLineItem[];
  /** Which line the Visual Assets panel is showing; `0` for the first line. */
  selectedLineItemIndex: number;
  onSelectLineItem: (index: number) => void;
}

/**
 * What the job is: its lines, and the money on the order.
 *
 * The line's printing process rides inside the item's own button rather than in
 * a column of its own — the pairing is the name's, every line reports its own,
 * all at once, and no wrap can pull one away from its item. The words come from
 * the same label table the till's picker and the printed ticket use
 * (`utils/printType`): "DTF" must not read as one process here and another
 * there. When a design is attached, its name appears beside that process.
 */
export function OrderSpecificationsCard({
  order,
  lineItems,
  selectedLineItemIndex,
  onSelectLineItem,
}: OrderSpecificationsCardProps) {
  const { currencySymbol } = useBusinessBranding();
  const isCustom = isCustomOrder(order);
  const totalPaid = orderTotalPaid(order);
  const balanceDue = orderBalanceDue(order);
  const printingCost = order.printingCost ?? lineItems.reduce((total, lineItem) => total + (lineItem.printingCost ?? 0), 0);
  const lineSubtotal = lineItems.reduce((total, lineItem) => total + lineItem.quantity * lineItem.unitPrice, 0);
  // Order totals also include printing charges, VAT, and discounts. Use the
  // recorded line rates for the garment unit price, preserving the amount-based
  // estimate only for legacy orders that have no stored lines.
  const unitPrice = order.lineItems.length > 0
    ? lineItems.reduce((total, lineItem) => total + lineItem.quantity * lineItem.unitPrice, 0) / order.quantity
    : order.amount / order.quantity;
  const lineDiscount = lineItems.reduce((total, lineItem) => total + (lineItem.lineDiscount ?? 0), 0);
  const taxableBase = Math.max(0, lineSubtotal - lineDiscount - (order.cartDiscount ?? 0)) + printingCost;
  const vat = Math.max(0, order.amount - taxableBase);

  return (
    <section className="space-y-2">
      <h3 className="label-caps text-ink-gray-6">
        Job Specifications
      </h3>
      <Card variant="raised" padding="sm" className="divide-y">
        <div className="flex items-start justify-between gap-4 py-2 text-xs">
          <span className="pt-1 text-ink-gray-6">Item</span>
          <div className="min-w-0 space-y-1 break-words text-right font-medium">
            {lineItems.map((lineItem, index) => (
              <button
                key={`${lineItem.name}-${index}`}
                type="button"
                onClick={() => onSelectLineItem(index)}
                className={cn(
                  'block w-full cursor-pointer text-right underline-offset-2 hover:underline',
                  selectedLineItemIndex === index ? 'text-surface-gray-10 dark:text-app-accent-soft' : 'text-ink-gray-8',
                )}
              >
                {lineItem.name}
                {(lineItem.printType || lineItem.designName) && (
                  <span className="block text-2xs font-regular text-ink-gray-6">
                    {lineItem.printType ? printTypeLabel(lineItem.printType) : 'Design'}
                    {lineItem.designName && `: ${lineItem.designName}`}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="flex justify-between py-2 text-xs">
          <span className="text-ink-gray-6">Quantity</span>
          <span className="font-medium tabular-nums">{order.quantity} Units</span>
        </div>
        <div className="flex justify-between py-2 text-xs">
          <span className="text-ink-gray-6">Unit Price</span>
          <span className="tabular-nums font-medium">{currencySymbol}{unitPrice.toFixed(2)}</span>
        </div>
        <div className="flex justify-between py-2 text-xs">
          <span className="text-ink-gray-6">Printing cost</span>
          <span className="tabular-nums font-medium">{currencySymbol}{printingCost.toFixed(2)}</span>
        </div>
        <div className="flex justify-between py-2 text-xs">
          <span className="text-ink-gray-6">{order.vatRate === undefined ? 'VAT' : `VAT (${order.vatRate}%)`}</span>
          <span className="tabular-nums font-medium">{currencySymbol}{vat.toFixed(2)}</span>
        </div>
        <div className="flex justify-between py-2 text-xs">
          <span className="font-regular text-ink-gray-6">Total Value</span>
          <span className="tabular-nums font-medium text-ink-gray-8">{currencySymbol}{order.amount.toFixed(2)}</span>
        </div>
        {isCustom && (
          <>
            <div className="flex justify-between py-2 text-xs">
              <span className="font-regular text-ink-gray-6">Total Paid</span>
              <span className="tabular-nums font-medium text-ink-green-8">{currencySymbol}{totalPaid.toFixed(2)}</span>
            </div>
            <div className="flex justify-between py-2 text-xs">
              <span className="font-regular text-ink-gray-6">Balance Due</span>
              <span className={cn('tabular-nums font-medium', balanceDue > 0 ? 'text-ink-red-8' : 'text-ink-gray-8')}>
                {currencySymbol}{balanceDue.toFixed(2)}
              </span>
            </div>
          </>
        )}
      </Card>
    </section>
  );
}
