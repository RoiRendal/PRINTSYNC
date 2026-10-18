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

function totalsFor(cart: CartItem[], discount = 0, vat = 12) {
  return renderHook(() => useCartTotals(cart, discount, vat)).result.current;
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

  it('sums the per-line charges and adds them to the net before VAT', () => {
    // Two lines, one sublimated and one DTF: the charges are the lines' own.
    const cart = [
      makeCartItem({ id: 'a', name: 'Jersey', price: 500, qty: 1, printingCost: 350 }),
      makeCartItem({ id: 'b', name: 'Shirt', price: 400, qty: 1, printingCost: 150 }),
    ];
    const totals = totalsFor(cart, 0, 12);

    expect(totals.printingCost).toBe(500);
    // 1400 net; 12% is 168.
    expect(totals.tax).toBe(168);
    expect(totals.total).toBe(1568);
    // The identity the slip and the checkout panel both rely on.
    expect(totals.total).toBe(totals.subtotal - totals.discount + totals.printingCost + totals.tax);
  });

  it('taxes the charge at the cart’s own rate, not the shop default', () => {
    const cart = [makeCartItem({ price: 500, qty: 1, printingCost: 100 })];
    const totals = totalsFor(cart, 0, 5);

    // 600 net at 5% = 30.
    expect(totals.tax).toBe(30);
    expect(totals.total).toBe(630);
  });

  it('takes the discount off the items before the charge is added', () => {
    const cart = [makeCartItem({ price: 500, qty: 1, printingCost: 50 })];
    // 500 − 100 = 400; + 50 printing = 450; 12% = 54.
    const totals = totalsFor(cart, 100, 12);

    expect(totals.afterDiscount).toBe(400);
    expect(totals.tax).toBe(54);
    expect(totals.total).toBe(504);
  });

  it('reads an absent line charge as zero rather than as NaN', () => {
    const cart = [
      makeCartItem({ id: 'a', name: 'Jersey', price: 100, qty: 1, printingCost: undefined }),
      makeCartItem({ id: 'b', name: 'Shirt', price: 100, qty: 1 }),
    ];
    const totals = totalsFor(cart, 0, 0);

    expect(totals.printingCost).toBe(0);
    expect(totals.total).toBe(200);
  });

  it('keeps the grand discount clamped to the subtotal however large it is typed', () => {
    // The charge is not part of the discount ceiling: it is money added, not a
    // line that can be discounted away.
    const cart = [makeCartItem({ price: 500, qty: 1, printingCost: 350 })];
    const totals = totalsFor(cart, 900, 0);

    expect(totals.discount).toBe(500);
    expect(totals.afterDiscount).toBe(0);
    expect(totals.total).toBe(350);
  });
});
