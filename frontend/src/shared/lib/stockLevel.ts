/**
 * How an item's stock sits against its reorder level.
 *
 * Three states, not two: "out" and "low" are different problems. An item at
 * zero cannot be sold or used at all; an item at its reorder level can still be
 * sold today but needs reordering. Treating them the same — which is what a
 * single `stock <= reorderLevel` test does — spends the loudest colour in the
 * palette on the less urgent of the two.
 *
 * ### Why this lives in `shared/lib` (2026-10-24)
 *
 * It was `features/inventory/utils/stockLevel.ts`, and by then three surfaces in
 * two features read it — the inventory table, the gallery, and the POS catalogue,
 * which was already importing across a feature boundary to reach it. The
 * Workspace's stock card is the fourth. R18d forbids features importing each
 * other's internals, so the moment a second feature needed the rule it stopped
 * belonging to the first.
 *
 * The move also removed its last dependency: `StockThresholds` used to be
 * `Pick<InventoryItem, …>`, which tied a pure threshold rule to one feature's type
 * file. It is now the two fields it actually reads, so anything shaped like a
 * shelf item — a `CartItem`, a `LowStockItem` off the summary payload — qualifies.
 */
export type StockLevel = 'out' | 'low' | 'ok';

/** Just the two fields the threshold reads. A `CartItem` qualifies as well. */
export type StockThresholds = { stock: number; reorderLevel: number };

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
 * the caller's own ink applies. Used where the figure is bare TEXT — see
 * `stockPillClass` for the pill the table draws.
 *
 * ⚠ **Two earlier attempts were rejected, and the rejections are why this is a
 * plain text colour and nothing more:**
 *
 *   1. amber TEXT (`text-orange-700`) — *"I almost thought it was red and assumed
 *      nothing was actually changed."* A legible yellow has to be dark, and a dark
 *      yellow is a brown-orange.
 *   2. an amber CHIP (`bg-ink-orange-8`) — *"Fill isn't a good idea either. It
 *      stands out too much."* A fill shouts louder than the level deserves.
 *
 * The second rejection was later superseded for one surface only: the manager
 * asked for the inventory table's figure to become an amber pill, which is what
 * `stockPillClass` draws. This helper is unchanged and still a bare text colour,
 * because the two surfaces it feeds — a sentence in the gallery, a badge on a
 * POS tile — were never what the pill request was about.
 *
 * ⚠ **The token this reads is now a FILL (2026-10-08), and it is still the right
 * one to read.** `--color-app-low-stock` was rebuilt for the pill and is paired
 * with `--color-app-low-stock-ink`; on its own it no longer holds the contrast
 * the old per-theme text pair did. The POS tile draws a figure in it as text over
 * the raised-surface fill — amber on #f2f2f7, 3.1:1 for the light half — which is
 * understood and accepted: that tile is a picture of a product with a badge on
 * it, not a data table, and it is the surface the pill was modelled on.
 *
 * ⚠ **Deliberately not a `dark:text-*` utility at the call site.** The app does that
 * for the FIXED status hues, but this one is a role that genuinely differs per theme,
 * and the call sites would eventually disagree about which value is which.
 *
 * `null` rather than an "ok" class on purpose: the surfaces that draw a stock
 * figure disagree about what a healthy one looks like — the gallery uses body ink,
 * the POS tile a muted grey — so the healthy case stays with the caller. Only the
 * ALERT states have one answer each.
 */
export function stockFigureClass(item: StockThresholds): string | null {
  const level = stockLevel(item);
  if (level === 'out') return 'text-ink-red-8';
  if (level === 'low') return 'text-app-low-stock';
  return null;
}

/**
 * The stock figure drawn as a PILL — the treatment the inventory table's Stock
 * column wears since 2026-10-08, matching the POS tile's own corner badge.
 *
 * ⚠ **This is a SECOND presentation of the same rule, not a replacement for
 * `stockFigureClass`, and the two are deliberately separate.** They answer
 * different questions. `stockFigureClass` says *what colour is this number* and
 * leaves the shape to the caller — the POS tile draws the pill itself, the
 * gallery draws the figure inline in a sentence ("12 in stock"). This one says
 * *draw the number as a pill, coloured*, and returns the whole treatment: shape,
 * fill, ink. Folding them into one function would force the gallery to accept a
 * pill it does not want and the POS tile to state its shape twice.
 *
 * Every branch is a COMPLETE treatment, and that is the improvement over the
 * figure helper. `null` there meant "the caller picks its own ink", which is
 * fine for text and wrong for a pill: a pill's ink has to be chosen against its
 * own fill, and each fill carries exactly one legible ink. So the healthy case
 * names its fill too — the raised surface, the same token the POS badge uses.
 *
 * ⚠ **The amber pill is a REVERSAL, and the reversal is the manager's.** Two
 * earlier treatments were rejected in writing: amber text ("I almost thought it
 * was red and assumed nothing was actually changed") and an amber chip ("Fill
 * isn't a good idea either. It stands out too much"). He has since asked for an
 * amber pill by name, so the second rejection is superseded by a newer, more
 * specific instruction. The first is not: the amber was rejected as *text*
 * because a legible dark yellow is a brown-orange, and that reasoning still holds
 * — which is why amber here is a FILL with dark ink on it, never amber type.
 *
 * Red is a FILLED, louder red — the one level allowed to shout, because it means
 * "you cannot sell this at all". It is solid red-600 (`bg-red-600`) with white
 * ink: 4.77:1 on the fill, and 4.38:1 / 3.57:1 against the row in each theme, so
 * the pill reads as a loud red in both. One pair covers both themes, so it
 * carries no `dark:` step.
 *
 * ⚠ **The brand reds could NOT be used as the fill, and the reason is worth
 * keeping.** `--color-app-danger` (#ff3b30) takes white at only 3.55:1, and the
 * light `--app-tint-red` (#ffe7e6) is a four-percent pink, not a red.
 *
 * ⚠ **And an earlier draft of this function wrote `bg-app-tint-red`, which emits
 * NO CSS AT ALL.** The `--app-tint-*` family lives in `:root` as `--app-*`
 * variables; Tailwind only builds a `bg-*` utility for a name in the `@theme`
 * block's `--color-*` namespace. The build did not warn — the class simply
 * vanished, and the zero pill rendered with a transparent background, i.e. as
 * bare red text. **A `bg-app-tint-*` class does nothing; check the built
 * stylesheet, not the source, before trusting one.** This is also why the red's
 * fill is a plain Tailwind palette colour rather than a token. Worse, the
 * failure is invisible to a contrast check on its own: a transparent background
 * composites as black, which scored an innocent-looking 5.92:1 against the red
 * ink. Assert the fill is OPAQUE, not merely legible.
 *
 * ⚠ **The pill is opaque, and that is not decoration.** Same reason the POS
 * badge is opaque: a figure that has to be read cannot depend on what is behind
 * it. Both fills are solid colours, not washes.
 *
 * The two TOKEN fills carry no `dark:` step — each is a ROLE token that already
 * holds a dark value (`--color-app-low-stock` is redefined under `.dark`), exactly
 * as `stockFigureClass` documents for its own token, so two call sites cannot
 * drift. The healthy branch's `dark:text-zinc-100` is an INK step and answers a
 * different question, so it is not a second answer to the same one.
 */
export function stockPillClass(item: StockThresholds): string {
  const level = stockLevel(item);
  if (level === 'out') return PILL_BASE + ' bg-red-600 text-white';
  if (level === 'low') return PILL_BASE + ' bg-app-low-stock text-app-low-stock-ink';
  return PILL_BASE + 'bg-[var(--color-surface-elevation-1)] text-ink-gray-8';
}

/**
 * The pill's shape, shared by every branch so the three levels cannot disagree
 * about their geometry — only their colours.
 *
 * `inline-block` rather than `inline-flex`: an empty pill has to keep its height,
 * and a flex box with no line box collapses. `tabular-nums` keeps two- and
 * three-digit figures from changing the pill's width as stock moves. The type
 * size and weight are NOT here — they belong to the cell, so the figure still
 * reads as the row's own type with a pill drawn behind it.
 */
const PILL_BASE =
  'inline-block rounded-[var(--radius-pill)] px-2 py-0.5 tabular-nums';
