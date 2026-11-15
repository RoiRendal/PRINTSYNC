import type { QuantityDiscountTier } from '@printsync/shared-types';

/**
 * Browser-side fallback defaults for POS offers.
 *
 * Keep these in frontend source rather than importing runtime values from
 * `@printsync/shared-types`: the frontend consumes that package as types only,
 * and local Vite development must not depend on generated package output.
 * These defaults mirror the server fallback and the initial database migration.
 */
export const DEFAULT_QUANTITY_DISCOUNT_TIERS: QuantityDiscountTier[] = [
  { minQuantity: 6, maxQuantity: 10, percent: 5 },
  { minQuantity: 11, maxQuantity: 20, percent: 8 },
  { minQuantity: 21, maxQuantity: 50, percent: 10 },
  { minQuantity: 51, maxQuantity: 100, percent: 15 },
];

export const DEFAULT_BUY_X_GET_ONE_THRESHOLD = 12;
