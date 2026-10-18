import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';

import { useCartTotals } from './useCartTotals';
import { makeCartItem } from '../../../test/fixtures';
import type { CartItem } from '../types';

/**
 * The till's arithmetic, pinned.
 *
 * These are the figures that reach the money RPC and the customer's slip, so the
 * tests assert the EQUATION rather than a list of numbers: items − discount +
 * printing, then VAT on that net, then the total. A refactor that reorders the
 * additions is fine; one that taxes the items but not the printing charge, or
 * charges printing without taxing it, is not.
 */

const CART: CartItem[] = [
  makeCartItem({ id: 'a', name: 'Jersey', price: 500, qty: 1 }),
];

function totalsFor(cart: CartItem[], discount = 0, vat = 12, printing = 0) {
  return renderHook(() => useCartTotals(cart, discount, vat, printing)).result.current;
}

describe('useCartTotals', () => {
  it('leaves a cart with no printing charge on the original equation', () => {
    const totals = totalsFor([makeCartItem({ price: 100, qty: 2 })]);

    expect(totals).toMatchObject({
      subtotal: 200,
      discount: 0,
      afterDiscount: 200,
      printingCost: 0,
      tax: 24,
      total: 224,
      vatRatePercent: 12,
    });
  });

  it('adds the printing charge to the net before VAT', () => {
    // 500 items + 350 printing = 850 net; 12% of 850 is 102.
    const totals = totalsFor(CART, 0, 12, 350);

    expect(totals.printingCost).toBe(350);
    expect(totals.tax).toBe(102);
    expect(totals.total).toBe(952);
    // The identity the slip and the checkout panel both rely on.
    expect(totals.total).toBe(totals.subtotal - totals.discount + totals.printingCost + totals.tax);
  });

  it('taxes the charge at the cart’s own rate, not the shop default', () => {
    const totals = totalsFor(CART, 0, 5, 100);

    // 600 net at 5% = 30.
    expect(totals.tax).toBe(30);
    expect(totals.total).toBe(630);
  });

  it('takes the discount off the items before the charge is added', () => {
    // 500 − 100 = 400; + 50 printing = 450; 12% = 54.
    const totals = totalsFor(CART, 100, 12, 50);

    expect(totals.afterDiscount).toBe(400);
    expect(totals.tax).toBe(54);
    expect(totals.total).toBe(504);
  });

  it('floors a negative or non-finite charge at zero rather than inverting it', () => {
    expect(totalsFor(CART, 0, 12, -350).printingCost).toBe(0);
    expect(totalsFor(CART, 0, 12, Number.NaN).printingCost).toBe(0);
    expect(totalsFor(CART, 0, 12, -350).total).toBe(560);
  });

  it('keeps the grand discount clamped to the subtotal however large it is typed', () => {
    // The charge is not part of the discount ceiling: it is money added, not a
    // line that can be discounted away.
    const totals = totalsFor(CART, 900, 0, 350);

    expect(totals.discount).toBe(500);
    expect(totals.afterDiscount).toBe(0);
    expect(totals.total).toBe(350);
  });
});
