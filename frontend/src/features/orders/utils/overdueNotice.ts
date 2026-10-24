import { formatDayTitle, parseDateKey } from '../../../shared/lib/calendar';
import type { Order } from '../types';

/**
 * The sentence an overdue order states, in one place because it is said twice.
 *
 * The quick-look dialog and the order's own page both warn that a job is past its
 * promise, and both used to interpolate the raw column — "due 2026-10-20" — which
 * is a key, not a date anyone reads back to a customer. Two copies of a sentence
 * are two copies to keep in step, and these had already drifted from the calendar,
 * which spells the day out.
 *
 * The wording is unchanged; only the date is now a day. It goes through
 * `formatDayTitle` for the same reason the chip's tooltip does: the weekday is the
 * part a promise is actually made in, and the ISO form threw it away.
 *
 * A legacy job with no promise date can still be called overdue by a caller that
 * has its own rule, so the date clause is dropped rather than printed as
 * "undefined" — the sentence survives without it.
 */
export function overdueNotice(order: Pick<Order, 'dueDate'>): string {
  const due = order.dueDate ? parseDateKey(order.dueDate) : null;
  const clause = due ? ` (due ${formatDayTitle(due)})` : '';
  return `This order is overdue${clause}. Prioritize completion or update the customer.`;
}
