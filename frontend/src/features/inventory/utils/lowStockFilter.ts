/**
 * The low-stock filter's dropdown options, shared by both shapes of the stock
 * surface.
 *
 * The table and the gallery draw the same toolbar, so they offer the same
 * choices from the same list — a second copy in the grid is how the two shapes
 * would drift apart.
 *
 * "All stock items" leads and clears the filter, the same first-option idiom the
 * Audit Log's dropdowns use ("All Actions" / "All Records") and the orders table
 * follows ("All statuses"), so a dropdown with no visible label still names what
 * it is filtering. The option used to be a pill button in a row above the card;
 * the Boss asked for it as a dropdown in the table's toolbar instead, alongside
 * the audit log's.
 */
export const LOW_STOCK_FILTER_OPTIONS: ReadonlyArray<{ label: string; value: 'all' | 'low' }> = [
  { label: 'All stock items', value: 'all' },
  { label: 'Low stock only', value: 'low' },
];
