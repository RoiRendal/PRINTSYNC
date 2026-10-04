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
 * ⚠ **Two earlier attempts were rejected, and the rejections are why this is a
 * plain text colour and nothing more:**
 *
 *   1. amber TEXT (`text-orange-700`) — *"I almost thought it was red and assumed
 *      nothing was actually changed."* A legible yellow has to be dark, and a dark
 *      yellow is a brown-orange.
 *   2. an amber CHIP (`bg-app-warning`) — *"Fill isn't a good idea either. It
 *      stands out too much."* A fill shouts louder than the level deserves.
 *
 * So it is TEXT again, in the manager's own colour, and the class carries nothing
 * else: no fill, no shape, no padding. Any of those would be the third rejection.
 *
 * ⚠ **The token is a PAIR, and it has to be.** The manager's #c1f507 measures
 * 1.18:1 against the light row background — invisible — and 13.23:1 on the dark
 * surface, where he judged it "enough". So the light theme takes a DARKER STEP OF
 * THE SAME HUE (hsl(73.1deg 94.4% 49.4%) at 22% lightness → 5.38:1) and dark keeps
 * his value verbatim. Both values live in `index.css`; nothing here varies by theme.
 *
 * ⚠ **Deliberately not a `dark:text-*` utility at the call site.** The app does that
 * for the FIXED status hues, but this one is a role that genuinely differs per theme,
 * and three call sites would eventually disagree about which value is which.
 *
 * `null` rather than an "ok" class on purpose: the surfaces that draw a stock
 * figure disagree about what a healthy one looks like — the table and the gallery
 * use body ink, the POS tile a muted grey — so the healthy case stays with the
 * caller. Only the ALERT states have one answer each.
 */
export function stockFigureClass(item: StockThresholds): string | null {
  const level = stockLevel(item);
  if (level === 'out') return 'text-app-danger dark:text-red-300';
  if (level === 'low') return 'text-app-low-stock';
  return null;
}
