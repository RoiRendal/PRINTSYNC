import type { Order } from '../../types';

/**
 * Whether the order on screen can still be edited.
 *
 * Only a Pending order is editable. Once a job has entered production the shop
 * floor is working to the printed ticket, so an edit would leave the record and
 * the floor disagreeing about the same job — the reason the manager's professor
 * gave for the rule, and the reason the gate is a fact about the phase rather
 * than about any one button.
 *
 * It was an inline expression in the dialog until the order gained a page of its
 * own and the same rule had to be enforced in two places. One question with one
 * answer: the ordering surfaces ask it, they do not each implement it.
 *
 * The UI gate is only half of the rule — the API refuses a content edit once an
 * order has left Pending (409 `ORDER_PHASE_LOCKED`), so the server never relied
 * on this being asked. This is what keeps the button honest on screen.
 */
export function canEditOrder(order: Pick<Order, 'status'>): boolean {
  return order.status === 'Pending';
}

/**
 * The sentence a disabled Edit button states on hover.
 *
 * A button that cannot be pressed has to say why rather than leaving the user to
 * guess — the same place the list tables' delete control puts it. Kept beside
 * the rule it explains so the reason and the gate cannot drift apart when a
 * phase is added to the board.
 */
export const ORDER_EDIT_LOCKED_REASON =
  'Only Pending orders can be edited. Once a job is in production its details are locked.';
