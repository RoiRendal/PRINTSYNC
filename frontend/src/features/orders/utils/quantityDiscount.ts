/** Fixed quantity discounts used by the POS. 101+ is set by the cashier. */
export function quantityDiscountPercent(quantity: number): number | null {
  if (quantity >= 101) return null;
  if (quantity >= 51 && quantity <= 100) return 15;
  if (quantity >= 21) return 10;
  if (quantity >= 11) return 8;
  if (quantity >= 6) return 5;
  return 0;
}

export function discountAmount(gross: number, percent: number): number {
  return Math.min(Math.max(0, gross), Math.round(gross * Math.max(0, percent) / 100 * 100) / 100);
}

/** For 101+ lines, recover the custom rate from its persisted currency amount. */
export function currentDiscountPercent(gross: number, amount: number): number {
  return gross > 0 ? Math.min(100, Math.max(0, amount / gross * 100)) : 0;
}
