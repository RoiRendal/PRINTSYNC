import { useMemo } from 'react';
import type { CartItem } from '../types';

export interface CartTotals {
  /** Gross: Σ(unit price × quantity), before any discount. */
  subtotal: number;
  /** Sum of the per-line discounts. Informational — already inside `discount`. */
  lineDiscounts: number;
  /** The cart-level discount the cashier typed, on its own. */
  cartDiscount: number;
  /**
   * The GRAND discount: line discounts plus the cart-level one, clamped to the
   * subtotal. This is what the sale RPC receives as `p_discount`, and what it
   * checks against the sum of the line discounts.
   */
  discount: number;
  afterDiscount: number;
  /**
   * The apparel printing charge the cashier typed, in currency.
   *
   * A charge for the printing service on top of the items, not a deduction. It
   * joins the taxable base before VAT is worked out, so a printing charge is
   * taxed the same way the goods it applies to are.
   */
  printingCost: number;
  tax: number;
  total: number;
  vatRatePercent: number;
}

/**
 * The till's arithmetic, in one place.
 *
 * ### A retail sale
 *
 * `create_transaction_with_payment` enforces
 *
 *     subtotal = Σ(unit_price × quantity)
 *     discount ≥ Σ(line_discount)
 *     discount ≤ subtotal
 *     total    = subtotal − discount + tax
 *
 * so a sale rung up here is accepted there. Two properties fall out of that, and
 * both are load-bearing:
 *
 *   * **The grand discount can never fall below the line discounts.** Each line
 *     discount is clamped to its own line value, so their sum cannot exceed the
 *     subtotal — and the clamp `min(cart + lines, subtotal)` therefore always
 *     leaves at least `Σ lines`. The server's `discount ≥ Σ lines` rule cannot
 *     be tripped by anything this hook produces.
 *   * **Line discounts are not a second deduction.** They are folded into
 *     `discount`, so the form of `total` is unchanged — which is what keeps a
 *     cart with no line discounts behaving exactly as it did before the column
 *     existed.
 *
 * ### The printing charge (custom orders)
 *
 * A printing charge is part of what the customer pays, so it joins the taxable
 * base:
 *
 *     net   = subtotal − discount + printingCost
 *     tax   = net × (rate / 100)
 *     total = net + tax
 *
 * It is a CUSTOM-order field: a counter sale sells stock off the shelf and has
 * no printing step, so the page passes 0 in retail mode. That is also what keeps
 * this hook compatible with the retail sale RPC, whose equation above has no
 * printing term — a retail cart with a non-zero charge would be a cart the
 * server refuses, and the page never builds one.
 *
 * An order carries the total as `amount`, so the order RPC needs no arithmetic
 * of its own: whatever this hook says the order is worth is what the customer is
 * quoted, and the printing charge is inside it.
 */
export function useCartTotals(
  cart: CartItem[],
  cartDiscount: number,
  vatRatePercent: number,
  printingCost: number,
): CartTotals {
  return useMemo(() => {
    const subtotal = cart.reduce((acc, item) => acc + item.price * item.qty, 0);
    const lineDiscounts = cart.reduce((acc, item) => acc + (item.lineDiscount ?? 0), 0);
    const typed = Math.max(0, cartDiscount);
    const discount = Math.min(typed + lineDiscounts, subtotal);
    const afterDiscount = Math.max(0, subtotal - discount);
    const printing = Math.max(0, Number.isFinite(printingCost) ? printingCost : 0);
    const net = afterDiscount + printing;
    const rate = Math.max(0, vatRatePercent);
    const tax = net * (rate / 100);
    const total = net + tax;
    return {
      subtotal,
      lineDiscounts,
      cartDiscount: typed,
      discount,
      afterDiscount,
      printingCost: printing,
      tax,
      total,
      vatRatePercent: rate,
    };
  }, [cart, cartDiscount, vatRatePercent, printingCost]);
}
