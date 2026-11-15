import type { QuantityDiscountTier } from '@printsync/shared-types';
import { DEFAULT_BUY_X_GET_ONE_THRESHOLD, DEFAULT_QUANTITY_DISCOUNT_TIERS } from '../../../shared/constants/posDiscounts';

/** Resolve the configured quantity tier; quantities above the last tier remain cashier-entered. */
export function quantityDiscountPercent(quantity: number, tiers: QuantityDiscountTier[] = DEFAULT_QUANTITY_DISCOUNT_TIERS): number | null {
  if (tiers.length === 0) return null;
  const tier = tiers.find((candidate) => quantity >= candidate.minQuantity && quantity <= candidate.maxQuantity);
  if (tier) return tier.percent;
  if (tiers.length > 0 && quantity > Math.max(...tiers.map((candidate) => candidate.maxQuantity))) return null;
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
export function buy12Get1FreeQuantity(quantity: number, threshold = DEFAULT_BUY_X_GET_ONE_THRESHOLD): number {
  return Math.floor(Math.max(0, Math.trunc(quantity)) / Math.max(1, Math.trunc(threshold)));
}

/** Maximum paid quantity whose free units also fit in available stock. */
export function maxPaidQuantityForStock(stock: number, promotionEnabled: boolean, threshold = DEFAULT_BUY_X_GET_ONE_THRESHOLD): number {
  const available = Math.max(0, Math.trunc(stock));
  if (!promotionEnabled) return available;
  let low = 0;
  let high = available;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (middle + buy12Get1FreeQuantity(middle, threshold) <= available) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Gross value of all paid and free units in a POS line. */
export function buy12Get1Gross(price: number, quantity: number, enabled = true, threshold = DEFAULT_BUY_X_GET_ONE_THRESHOLD): number {
  const free = enabled ? buy12Get1FreeQuantity(quantity, threshold) : 0;
  return price * (quantity + free);
}

/** Combined line discount; the percentage discount applies to paid units. */
export function buy12Get1LineDiscount(
  price: number,
  quantity: number,
  quantityDiscountEnabled: boolean,
  buy12Get1Enabled: boolean,
  customPercent?: number,
  tiers: QuantityDiscountTier[] = DEFAULT_QUANTITY_DISCOUNT_TIERS,
  threshold = DEFAULT_BUY_X_GET_ONE_THRESHOLD,
): number {
  const tierPercent = quantityDiscountPercent(quantity, tiers);
  const percent = tierPercent ?? customPercent ?? 0;
  const percentageDiscount = quantityDiscountEnabled ? discountAmount(price * quantity, percent) : 0;
  const freeDiscount = buy12Get1Enabled ? buy12Get1FreeQuantity(quantity, threshold) * price : 0;
  return Math.min(buy12Get1Gross(price, quantity, buy12Get1Enabled, threshold), percentageDiscount + freeDiscount);
}
