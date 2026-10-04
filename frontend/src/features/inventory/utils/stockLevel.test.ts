import { describe, it, expect } from 'vitest';
import { stockFigureClass, stockLevel } from './stockLevel';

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
    expect(stockFigureClass({ stock: 0, reorderLevel: 10 })).toContain('text-app-danger');
  });

  it('gives a low figure the warning tone, and never the red', () => {
    const cls = stockFigureClass({ stock: 4, reorderLevel: 10 });
    expect(cls).toContain('text-orange-700');
    expect(cls).not.toContain('danger');
  });

  it('hands a healthy figure back to the caller, which owns its own ink', () => {
    // `null` rather than an "ok" class: the three surfaces that draw a stock
    // figure disagree about what a healthy one looks like.
    expect(stockFigureClass({ stock: 50, reorderLevel: 10 })).toBeNull();
  });
});
