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
 * The colour a stock FIGURE wears, or `null` when the level is healthy and the
 * caller's own ink applies.
 *
 * `null` rather than an "ok" class on purpose: the three surfaces that draw a
 * stock figure disagree about what a healthy one looks like — the table and the
 * gallery use body ink, the POS tile a muted grey — so the healthy case has to
 * stay with the caller. Only the two ALERT states have one answer each, and this
 * is where that answer lives.
 *
 * The hue is the app's warning tone (`text-orange-700`), the same one
 * `StatusLabel tone="orange"` and `Badge variant="orange"` use. ⚠ It is NOT
 * `--color-app-warning` (#ff9500): that token is a FILL and measures about
 * 2.2:1 as text on white, well under the floor. A warning hue has to be a step
 * darker to be readable, which is why it reads as a warm amber rather than a
 * bright yellow.
 */
export function stockFigureClass(item: StockThresholds): string | null {
  const level = stockLevel(item);
  if (level === 'out') return 'text-app-danger dark:text-red-300';
  if (level === 'low') return 'text-orange-700 dark:text-orange-300';
  return null;
}
