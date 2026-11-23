import { useMemo } from 'react';
import type { CartItem } from '../types';
import { buy12Get1Gross, discountAmount, quantityDiscountPercent } from '../utils/quantityDiscount';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';

export interface CartTotals {
  /** Gross value of all supplied units, including promotional free units. */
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
   * The apparel printing charge this job carries, in currency — the SUM of the
   * per-line charges.
   *
   * A charge for the printing service, added on top of the items rather than
   * deducted from them. It joins the taxable base before VAT is worked out, so a
   * printing charge is taxed the same way the goods it applies to are. Per line
   * because one job can mix a sublimated jersey and a DTF-printed shirt; the
   * order's own figure is this sum, computed here and re-derived by the RPC.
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
 *     subtotal = Σ(unit_price × supplied quantity)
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
 *     printing = Σ(line printingCost)
 *     net      = subtotal − discount + printing
 *     tax      = net × (rate / 100)
 *     total    = net + tax
 *
 * It is a CUSTOM-order field: a counter sale sells stock off the shelf and has
 * no printing step, and only Custom mode offers the field — so a retail cart's
 * sum is always zero and this hook stays compatible with the retail sale RPC,
 * whose equation above has no printing term.
 *
 * An order carries the total as `amount`, so the order RPC needs no arithmetic
 * of its own: whatever this hook says the order is worth is what the customer is
 * quoted, and the printing charge is inside it.
 */
export function useCartTotals(cart: CartItem[], cartDiscount: number, vatRatePercent: number, quantityDiscountEnabled = true): CartTotals {
  const { buyXGetOneThreshold, quantityDiscountTiers } = useBusinessBranding();
  return useMemo(() => {
    const subtotal = cart.reduce((acc, item) => acc + buy12Get1Gross(item.price, item.qty, item.buy12Get1Enabled ?? true, buyXGetOneThreshold), 0);
    const lineDiscounts = cart.reduce((acc, item) => acc + (item.lineDiscount ?? 0), 0);
    const printingCost = cart.reduce((acc, item) => acc + (item.printingCost ?? 0), 0);
    const cartQuantity = cart.reduce((sum, item) => sum + (item.customerSupplied ? 0 : item.qty), 0);
    const cartQuantityPercent = quantityDiscountPercent(cartQuantity, quantityDiscountTiers);
    const quantityCartDiscount = !quantityDiscountEnabled || cartQuantityPercent === null
      ? 0
      : discountAmount(subtotal, cartQuantityPercent);
    const typed = Math.max(0, cartDiscount) + quantityCartDiscount;
    const discount = Math.min(typed + lineDiscounts, subtotal);
    const afterDiscount = Math.max(0, subtotal - discount);
    const net = afterDiscount + printingCost;
    const rate = Math.max(0, vatRatePercent);
    const tax = net * (rate / 100);
    const total = net + tax;
    return {
      subtotal,
      lineDiscounts,
      cartDiscount: typed,
      discount,
      afterDiscount,
      printingCost,
      tax,
      total,
      vatRatePercent: rate,
    };
  }, [cart, cartDiscount, vatRatePercent, quantityDiscountEnabled, buyXGetOneThreshold, quantityDiscountTiers]);
}
