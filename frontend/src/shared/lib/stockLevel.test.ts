import { describe, it, expect } from 'vitest';
import { stockFigureClass, stockLevel, stockPillClass } from './stockLevel';

/*
 * The stock threshold, pinned at its boundaries.
 *
 * The manager's professor asked for low stock to stop being red — red is for
 * "there is none left". The failure this guards is subtle: a single
 * `stock <= reorderLevel` test cannot tell "out" from "low", so the loudest
 * colour in the palette lands on the less urgent of the two and an item that is
 * merely due for reorder looks as alarming as one that cannot be sold at all.
 */

describe('stockLevel', () => {
  it('reports an item at zero as out, whatever its reorder level', () => {
    expect(stockLevel({ stock: 0, reorderLevel: 10 })).toBe('out');
    expect(stockLevel({ stock: 0, reorderLevel: 0 })).toBe('out');
  });

  it('reports stock at or below the reorder level as low', () => {
    // At the level exactly is still low: the reorder level is the point at which
    // someone should act, not the point after which.
    expect(stockLevel({ stock: 10, reorderLevel: 10 })).toBe('low');
    expect(stockLevel({ stock: 1, reorderLevel: 10 })).toBe('low');
  });

  it('reports stock above the reorder level as ok', () => {
    expect(stockLevel({ stock: 11, reorderLevel: 10 })).toBe('ok');
  });

  /*
   * ⚠ A reorder level of 0 is legal — it is the form's minimum — and for such an
   * item `stock <= reorderLevel` holds only at zero. Testing the reorder level
   * BEFORE zero would call that item "low" and the red would never appear for
   * the very items that need it most.
   */
  it('never calls an item with a zero reorder level "low"', () => {
    expect(stockLevel({ stock: 1, reorderLevel: 0 })).toBe('ok');
    expect(stockLevel({ stock: 0, reorderLevel: 0 })).toBe('out');
  });

  it('treats a negative figure as out rather than as healthy', () => {
    // The API should never send one; "we cannot sell this" is the safe reading
    // if it ever does.
    expect(stockLevel({ stock: -1, reorderLevel: 10 })).toBe('out');
  });
});

describe('stockFigureClass', () => {
  it('gives an out-of-stock figure the danger red', () => {
    expect(stockFigureClass({ stock: 0, reorderLevel: 10 })).toContain('text-ink-red-8');
  });

  /*
   * ⚠ A low figure is TEXT ONLY — no fill, no shape, no padding.
   *
   * Two earlier treatments were rejected before this one: amber text (read as
   * red), and then an amber chip — *"Fill isn't a good idea either. It stands out
   * too much."* Pinned exactly, so a later "improvement" cannot quietly bring the
   * fill back.
   */
  it('gives a low figure the manager-picked colour as bare text', () => {
    const cls = stockFigureClass({ stock: 4, reorderLevel: 10 });
    expect(cls).toBe('text-app-low-stock');
    // The rejected treatment was a fill; this is the assertion that keeps it gone.
    expect(cls).not.toContain('bg-');
    expect(cls).not.toContain('danger');
  });

  it('hands a healthy figure back to the caller, which owns its own ink', () => {
    // `null` rather than an "ok" class: the three surfaces that draw a stock
    // figure disagree about what a healthy one looks like.
    expect(stockFigureClass({ stock: 50, reorderLevel: 10 })).toBeNull();
  });
});

/*
 * The PILL, which is a second presentation of the same rule and not a
 * replacement for the one above.
 *
 * The manager asked for the inventory table's stock figure to become a pill like
 * the POS tile's badge, amber when low and red at zero (2026-10-08). The failure
 * this guards is the quiet one: a pill whose healthy state forgets its fill and
 * renders as invisible ink on the row, or a "low" branch that quietly reverts to
 * bare text — which is exactly what the two rejected treatments looked like.
 */
describe('stockPillClass', () => {
  it('always draws a shape, whatever the level', () => {
    const levels = [
      { stock: 0, reorderLevel: 10 },
      { stock: 4, reorderLevel: 10 },
      { stock: 50, reorderLevel: 10 },
    ];
    for (const item of levels) {
      const cls = stockPillClass(item);
      // The pill IS the request; a branch without these is not a pill.
      expect(cls).toContain('rounded-[var(--radius-pill)]');
      expect(cls).toContain('px-2');
      // ⚠ A fill on every branch, the healthy one included. A pill's ink has to
      // be chosen against its own fill, so there is no "caller picks the ink"
      // case here the way `stockFigureClass` has one.
      expect(cls).toContain('bg-');
      expect(cls).toContain('tabular-nums');
    }
  });

  /*
   * ⚠ The amber pill is a REVERSAL of an earlier rejection — *"Fill isn't a good
   * idea either. It stands out too much."* — and it is pinned here as the
   * current, deliberate instruction rather than left to look like drift. Note it
   * is amber as a FILL with dark ink, never amber type: the other rejection
   * (amber text reads as red) still holds.
   */
  it('fills a low figure with amber, and puts dark ink on it', () => {
    const cls = stockPillClass({ stock: 4, reorderLevel: 10 });
    expect(cls).toContain('bg-app-low-stock');
    // Dark ink on the amber — amber type is the treatment that was rejected.
    expect(cls).toContain('text-app-low-stock-ink');
    expect(cls).not.toContain('bg-red-600');
  });

  /*
   * ⚠ The red is a FILL, and the fill must be a real utility.
   *
   * An earlier draft wrote `bg-app-tint-red`. The `--app-tint-*` family is
   * `--app-*` variables in `:root`, and Tailwind emits a `bg-*` utility only for
   * a `--color-*` name in `@theme` — so that class produced NO CSS, the build
   * said nothing, and the pill rendered as bare red text on the row. The
   * assertion below is deliberately on a class that provably compiles.
   */
  it('marks an out-of-stock pill with a filled red and white ink', () => {
    const cls = stockPillClass({ stock: 0, reorderLevel: 10 });
    expect(cls).toContain('bg-red-600');
    expect(cls).toContain('text-white');
    expect(cls).not.toContain('bg-app-low-stock');
  });

  /*
   * ⚠ The healthy pill rides the RAISED surface token, the same one the POS
   * badge uses — not the row's own background. On the row they would be the same
   * colour and the pill would vanish.
   */
  it('gives a healthy figure the raised surface, leaving its ink as body ink', () => {
    const cls = stockPillClass({ stock: 50, reorderLevel: 10 });
    expect(cls).toContain('bg-[var(--color-surface-elevation-1)]');
    expect(cls).toContain('text-ink-gray-8');
    expect(cls).not.toContain('bg-red-600');
    expect(cls).not.toContain('bg-app-low-stock');
  });

  /*
   * ⚠ No branch carries a `dark:` step on its FILL. The two token fills hold a
   * dark value already (`--color-app-low-stock` is redefined under `.dark`), and
   * the red is one pair that passes in both themes — so a `dark:bg-*` here would
   * be a second, disagreeing answer. The one `dark:` in the healthy branch is an
   * INK step and answers a different question.
   */
  it('carries no theme step on any fill — the tokens do the theming', () => {
    for (const item of [
      { stock: 0, reorderLevel: 10 },
      { stock: 4, reorderLevel: 10 },
      { stock: 50, reorderLevel: 10 },
    ]) {
      expect(stockPillClass(item)).not.toContain('dark:bg-');
    }
  });
});
