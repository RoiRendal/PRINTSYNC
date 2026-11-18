import type { CartItem } from '../types';
import { buy12Get1Gross } from './quantityDiscount';

/** Customer-facing amount for one POS line, including its printing charge. */
export function cartLineTotal(
  item: Pick<CartItem, 'price' | 'qty' | 'buy12Get1Enabled' | 'lineDiscount' | 'printingCost'>,
  buyXGetOneThreshold: number,
): number {
  const gross = buy12Get1Gross(item.price, item.qty, item.buy12Get1Enabled ?? true, buyXGetOneThreshold);
  const merchandiseTotal = gross - Math.min(item.lineDiscount ?? 0, gross);
  return merchandiseTotal + (item.printingCost ?? 0);
}
