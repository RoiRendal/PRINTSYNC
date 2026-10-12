import { describe, it, expect } from 'vitest';
import { comparisonFigures } from './analytics-types';

/**
 * The two change figures the comparison tiles show, and the direction they
 * measure in.
 *
 * These are arithmetic tests for a bug that was on the live page: with A =
 * ₱5,818 and B = ₱6,535 the tiles displayed "−₱717" and "−11.0%" — the code
 * computed A − B and divided by B, so a period that outsold its baseline was
 * reported as a decline. Every case below is written in the direction a
 * manager reads the tiles: B is the newer period, A is the baseline, and a
 * bigger B is an improvement.
 */
describe('comparisonFigures measures B against A', () => {
  it('reports the reported-bug scenario as an improvement', () => {
    // The exact figures from the comparative sales page: timeline A ₱5,818,
    // timeline B ₱6,535.
    const figures = comparisonFigures(5818, 6535);

    expect(figures.difference).toBe(717);
    expect(figures.growth).toBeCloseTo(12.32, 1);
    expect(figures.growth?.toFixed(1)).toBe('12.3');
  });

  it('reports a decline as a negative difference and negative growth', () => {
    const figures = comparisonFigures(8000, 6000);

    expect(figures.difference).toBe(-2000);
    expect(figures.growth).toBeCloseTo(-25, 5);
    // The function returns the number; the tile adds the sign and the %.
    expect(figures.growth?.toFixed(1)).toBe('-25.0');
  });

  it('reports equal periods as no change', () => {
    const figures = comparisonFigures(5000, 5000);

    expect(figures.difference).toBe(0);
    expect(figures.growth).toBe(0);
  });

  it('has no growth percentage when the baseline is zero', () => {
    // Nothing to divide by: the Difference tile still shows B in full, and
    // Growth is null so the screen never prints Infinity%.
    const figures = comparisonFigures(0, 4000);

    expect(figures.difference).toBe(4000);
    expect(figures.growth).toBeNull();
  });

  it('treats two empty periods as no change, not a division by zero', () => {
    const figures = comparisonFigures(0, 0);

    expect(figures.difference).toBe(0);
    expect(figures.growth).toBeNull();
  });
});
