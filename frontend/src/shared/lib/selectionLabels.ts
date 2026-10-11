/**
 * "10 items selected" — what the header reads when the user has ticked rows.
 *
 * Returns `null` when nothing is selected, so the caller can fall back to the
 * real column labels without an extra conditional. Every list table renders
 * this as a single header cell spanning all data columns when any row is
 * ticked, and the normal column labels while nothing is:
 *
 *   {count === 0
 *     ? <><TableHead>Order ID</TableHead> …</>
 *     : <TableHead colSpan={DATA_COLUMN_COUNT} className="!font-medium">{"10 items selected"}</TableHead>}
 *
 * The `colSpan` is per table and changes whenever a column is added or cut, so
 * it is deliberately shown here as a name rather than a number — a literal in
 * this comment would go stale the next time any table gains or loses a column.
 *
 * Centralised so every list table (orders, inventory, customers, users) reads
 * the same string. The ERPNext item list collapses the WHOLE header to this
 * message while rows are ticked — see the increment-2 reference screenshots.
 *
 * ## `!font-medium` — the ONLY class the cell carries, and the `!` is LOAD-BEARING
 *
 * Measured off the live demo's `.list-header-meta` (`/app/item`, one row ticked):
 * 14px / **500** / `rgb(82,82,82)`. The colour comes free from the `<thead>`,
 * which already sets `--app-text-muted` — so the cell adds WEIGHT and nothing
 * else. It used to carry `font-semibold text-ink-gray-8 dark:text-zinc-100`, which
 * made the message both heavier (600) and darker than the column labels it
 * replaces; ERPNext's is one step of emphasis above the 420 around it, not a
 * jump to near-bold. Weight 500 is that step.
 *
 * ⚠ **`font-medium` alone does NOT work, and fails silently.** `TableHead`'s base
 * string ends in `font-regular` (420), and two things then conspire:
 *
 *   1. `tailwind-merge` does not know `font-regular` — it is this app's custom
 *      weight, absent from twMerge's font-weight list — so `cn()` KEEPS both
 *      classes instead of dropping the base one.
 *   2. Tailwind v4 emits utilities ALPHABETICALLY within a group, so the built
 *      stylesheet has `.font-medium` BEFORE `.font-regular`. The later rule wins,
 *      and the cell renders 420.
 *
 * The same trap swallows `font-normal` and `font-light` — anything sorting before
 * "r". Only `font-semibold` upward beats it by order, which is exactly why the
 * old 600 looked like it worked. `!` sidesteps stylesheet order entirely: an
 * `!important` declaration beats a plain one whatever the order.
 * `Input.tsx` uses the same escape hatch for the same root cause, and `cn.ts`
 * documents the family of bug. **Verify the COMPUTED weight, not the class list.**
 */
export function formatSelectedCount(count: number): string | null {
  if (count === 0) return null;
  return `${count} item${count === 1 ? '' : 's'} selected`;
}