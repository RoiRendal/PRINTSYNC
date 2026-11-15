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

/** Free units earned on a line's paid quantity under Buy 12, Get 1. */
export function buy12Get1FreeQuantity(quantity: number): number {
  return Math.floor(Math.max(0, Math.trunc(quantity)) / 12);
}

/** Maximum paid quantity whose free units also fit in available stock. */
export function maxPaidQuantityForStock(stock: number, promotionEnabled: boolean): number {
  const available = Math.max(0, Math.trunc(stock));
  if (!promotionEnabled) return available;
  let low = 0;
  let high = available;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (middle + buy12Get1FreeQuantity(middle) <= available) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Gross value of all paid and free units in a POS line. */
export function buy12Get1Gross(price: number, quantity: number, enabled = true): number {
  const free = enabled ? buy12Get1FreeQuantity(quantity) : 0;
  return price * (quantity + free);
}

/** Combined line discount; the percentage discount applies to paid units. */
export function buy12Get1LineDiscount(
  price: number,
  quantity: number,
  quantityDiscountEnabled: boolean,
  buy12Get1Enabled: boolean,
  customPercent?: number,
): number {
  const tierPercent = quantityDiscountPercent(quantity);
  const percent = tierPercent ?? customPercent ?? 0;
  const percentageDiscount = quantityDiscountEnabled ? discountAmount(price * quantity, percent) : 0;
  const freeDiscount = buy12Get1Enabled ? buy12Get1FreeQuantity(quantity) * price : 0;
  return Math.min(buy12Get1Gross(price, quantity, buy12Get1Enabled), percentageDiscount + freeDiscount);
}
