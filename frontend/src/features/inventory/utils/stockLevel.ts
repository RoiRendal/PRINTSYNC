import type { InventoryItem } from '../types';

/**
 * How an item's stock sits against its reorder level.
 *
 * Three states, not two: "out" and "low" are different problems. An item at
 * zero cannot be sold or used at all; an item at its reorder level can still be
 * sold today but needs reordering. Treating them the same — which is what a
 * single `stock <= reorderLevel` test does — spends the loudest colour in the
 * palette on the less urgent of the two.
 */
export type StockLevel = 'out' | 'low' | 'ok';

/** Just the two fields the threshold reads. A `CartItem` qualifies as well. */
export type StockThresholds = Pick<InventoryItem, 'stock' | 'reorderLevel'>;

/**
 * The one place the stock threshold is decided.
 *
 * ⚠ **Zero is tested FIRST, and that ordering is the whole rule.** A reorder
 * level of 0 is legal (the form's minimum), and for such an item every stock
 * value satisfies `stock <= reorderLevel` only at zero — so testing the reorder
 * level first would report an out-of-stock item as merely "low", and the red
 * would never appear for the items that need it most.
 */
export function stockLevel(item: StockThresholds): StockLevel {
  if (item.stock <= 0) return 'out';
  if (item.stock <= item.reorderLevel) return 'low';
  return 'ok';
}

/**
 * The treatment a stock FIGURE wears, or `null` when the level is healthy and
 * the caller's own ink applies.
 *
 * ⚠ **Low stock is a CHIP, not a coloured number, and that is the whole point.**
 * The first attempt coloured the text amber (`text-orange-700`) and the manager
 * rejected it: *"when I viewed it at first, I almost thought it was red and
 * assumed nothing was actually changed."* He was right, and the reason is
 * structural — **a bright yellow cannot be legible as small text.** Yellow is a
 * high-luminance hue, so clearing the 4.5:1 floor on white forces it dark, and a
 * dark yellow is a brown-orange: hue ~25° against red's 0°, which is exactly what
 * he saw. A FILL has no such problem — there, luminance is an advantage — so the
 * yellow is spent on `bg-app-warning` (#ff9500, the app's own warning hue, fixed
 * in both themes) with `text-app-ink` on top: 6.5:1, and unmistakably not red.
 *
 * ⚠ **`text-app-ink`, never `text-white`.** White on #ff9500 measures 2.56:1.
 * `ForecastSection`'s Expenses switcher does use `bg-app-warning text-white`, but
 * that is one of the eight parked switchers `CONVENTIONS.md` calls "an even bigger
 * offense" — not a precedent to copy. `--color-app-ink` is #1d1d1f in BOTH themes,
 * which is right here precisely because the fill is bright in both.
 *
 * `null` rather than an "ok" class on purpose: the surfaces that draw a stock
 * figure disagree about what a healthy one looks like — the table and the gallery
 * use body ink, the POS tile a muted grey — so the healthy case stays with the
 * caller. Only the ALERT states have one answer each.
 *
 * ⚠ **No `py-*` class.** The POS tile already draws a pill with its own `py-0.5`,
 * and the two table surfaces must not grow a row to fit a chip. `px-2` is safe to
 * state because `rounded-[var(--radius-pill)]` is 9999px — the same shape as the
 * POS pill's `rounded-full` — so on the tile this is a fill swap, not a second
 * look. `text-app-ink` and `bg-app-warning` sit in different groups from the
 * callers' own classes, so `cn()` merges rather than fights.
 */
export function stockFigureClass(item: StockThresholds): string | null {
  const level = stockLevel(item);
  if (level === 'out') return 'text-app-danger dark:text-red-300';
  if (level === 'low') {
    return 'inline-block rounded-[var(--radius-pill)] bg-app-warning px-2 text-app-ink';
  }
  return null;
}
