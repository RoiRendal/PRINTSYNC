import type { Order } from '../types';

/**
 * What the order is worth, what has been paid, and what is still owed.
 *
 * `totalPaid` and `balanceDue` are server fields, but an order row that has
 * never had a payment recorded may carry neither — so the UI cannot read them
 * blindly. The fallbacks are the same arithmetic the server applies (`amount`
 * minus what is paid, floored at zero), which is what keeps the figures on the
 * screen and in the ledger from disagreeing.
 *
 * Shared because the dialog and the order's page both show these numbers, and
 * "the floor owed" is not a figure two surfaces should each derive.
 */
export function orderTotalPaid(order: Order): number {
  return order.totalPaid ?? 0;
}

export function orderBalanceDue(order: Order): number {
  if (order.status === 'Cancelled') return 0;
  return order.balanceDue ?? Math.max(0, order.amount - orderTotalPaid(order));
}
