import type { Order, OrderLineItem } from '../../types';

/**
 * The order's lines, whichever kind of record it is.
 *
 * A modern order carries `lineItems`; a legacy one names its items in one
 * string and carries no per-line fields at all. The fallback therefore splits
 * `order.item` and states the fields the contract requires but the record does
 * not hold: the whole quantity on the one line it names, the order's design, and
 * a zero price — a legacy order has no per-line price to recover, so the money
 * shown anywhere comes from the order's own `amount`. Stated as zero rather
 * than omitted, because the field is required.
 *
 * It lived inside the dialog until the order gained a page of its own, and the
 * two surfaces must not split a legacy string two different ways.
 */
export function getOrderLineItems(order: Order): OrderLineItem[] {
  if (order.lineItems && order.lineItems.length > 0) return order.lineItems;
  return order.item
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => ({
      name,
      quantity: order.quantity,
      designId: order.designId,
      // A legacy order names its items in one string and carries no per-line
      // price, so there is none to recover here; the money shown comes from the
      // order's own `amount`. The field is required by the contract, so it is
      // stated as zero rather than omitted.
      unitPrice: 0,
    }));
}
