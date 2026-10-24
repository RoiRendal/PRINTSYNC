import type { Order } from '../types';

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

/**
 * Whether a job's promise date can still be moved.
 *
 * ### Why this is not `canEditOrder`
 *
 * Since 2026-10-23 a due date is *scheduling*, not content: a `{ dueDate }`-only
 * PATCH passes the API's phase gate at every phase, because pushing a pickup back
 * is not the same act as changing what was ordered (see `SCHEDULING_FIELDS` in
 * `orders.service.ts`). So `canEditOrder` — Pending only — is the wrong question
 * for a drag.
 *
 * ### Why finished work is excluded anyway
 *
 * Because the promise has already been kept. A `Completed` job has left the press
 * and a `Delivered` one is with the customer; moving either to a new day would
 * rewrite history rather than schedule anything, and the server would accept the
 * write because the gate it enforces is about *content*, not about sense. The
 * board must therefore be the part that refuses — ERPNext draws the same line,
 * disabling the drag on any document with `docstatus > 0`
 * (`frappe/public/js/frappe/views/calendar/calendar.js:483-488`).
 *
 * The same pair of phases is what `isOverdue` exempts, for the same reason: a
 * finished job cannot be late. One question — "is this work still open?" — asked
 * in two places, so it is answered once.
 */
export function canReschedule(order: Pick<Order, 'status'>): boolean {
  return order.status !== 'Completed' && order.status !== 'Delivered';
}
