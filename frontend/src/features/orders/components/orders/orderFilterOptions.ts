import type { OrderStatus } from '../../types';

/**
 * The status filter's options, in the order the dropdown shows them.
 *
 * The work phases in job order rather than alphabetically — the list is read as
 * "where can this order be", and an alphabetical one scatters the flow.
 * "All statuses" leads and clears the filter, the same first-option idiom the
 * Audit Log's dropdowns use ("All Actions" / "All Records"), so a dropdown with
 * no visible label still names what it is filtering.
 *
 * Shared by the table and the calendar. They are two drawings of one list, so a
 * second copy of this array would be a second thing to keep in step — and the
 * one that fell behind would be a filter whose options disagreed with the other
 * screen's.
 */
export const STATUS_FILTER_OPTIONS: ReadonlyArray<{ label: string; value: OrderStatus | 'All' }> = [
  { label: 'All statuses', value: 'All' },
  { label: 'Pending', value: 'Pending' },
  { label: 'Designing', value: 'Designing' },
  { label: 'In Production', value: 'In Production' },
  { label: 'Ready for Pickup', value: 'Ready for Pickup' },
  { label: 'Completed', value: 'Completed' },
  { label: 'Delivered', value: 'Delivered' },
];

/**
 * The payment filter's options.
 *
 * A second, independent dimension — "Pending AND unpaid" is a combination the
 * server applies on top of the status — so it stays its own dropdown rather than
 * folding into the status one. Shared for the same reason as the status list.
 */
export const UNPAID_FILTER_OPTIONS: ReadonlyArray<{ label: string; value: 'all' | 'unpaid' }> = [
  { label: 'All orders', value: 'all' },
  { label: 'Unpaid only', value: 'unpaid' },
];
