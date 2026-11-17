export const DEFAULT_BUSINESS_DISPLAY_NAME = 'IC Printing Services';
export const DEFAULT_CURRENCY_SYMBOL = '₱';

export interface BusinessSettings {
  /** Fixed company identity shared by every branch. */
  businessName: typeof DEFAULT_BUSINESS_DISPLAY_NAME;
  /**
   * The shop's own address, printed on every receipt.
   *
   * It is per-branch and printed on receipts. Empty means "not filled in yet" —
   * the receipt simply omits the line rather than printing a blank gap.
   */
  address: string;
  vatRate: number;
  currencySymbol: typeof DEFAULT_CURRENCY_SYMBOL;
  quantityDiscountTiers: QuantityDiscountTier[];
  buyXGetOneThreshold: number;
  updatedAt: string;
}

export interface QuantityDiscountTier {
  minQuantity: number;
  maxQuantity: number;
  percent: number;
}

export const DEFAULT_QUANTITY_DISCOUNT_TIERS: QuantityDiscountTier[] = [
  { minQuantity: 6, maxQuantity: 10, percent: 5 },
  { minQuantity: 11, maxQuantity: 20, percent: 8 },
  { minQuantity: 21, maxQuantity: 50, percent: 10 },
  { minQuantity: 51, maxQuantity: 100, percent: 15 },
];

export const DEFAULT_BUY_X_GET_ONE_THRESHOLD = 12;
export interface BusinessSettingsInput {
  address?: string | undefined;
  vatRate?: number | undefined;
  quantityDiscountTiers?: QuantityDiscountTier[] | undefined;
  buyXGetOneThreshold?: number | undefined;
}

/**
 * The subset of business settings that may be read *before* authentication.
 *
 * The login screen needs the fixed company name before anyone has a session.
 * Operational configuration stays behind `settings.read`.
 *
 * Kept as its own type rather than `Pick<BusinessSettings, ...>` so that adding a
 * field to `BusinessSettings` can never silently widen the public projection.
 */
export interface PublicBranding {
  businessName: typeof DEFAULT_BUSINESS_DISPLAY_NAME;
}

/**
 * The brand identity a **signed-in** caller is shown, scoped to its own branch.
 *
 * This is what the app header *and every printed receipt* are headed with. It is
 * a wider projection than `PublicBranding` on purpose: a receipt also needs the
 * shop's address and VAT rate. The company name and currency symbol are fixed
 * across branches.
 *
 * Kept separate from `BusinessSettings` rather than aliased to it because this is
 * a read-only projection for display and printing, while the settings record also
 * carries its update timestamp and editable fields.
 */
export interface BranchBranding {
  businessName: typeof DEFAULT_BUSINESS_DISPLAY_NAME;
  address: string;
  vatRate: number;
  currencySymbol: typeof DEFAULT_CURRENCY_SYMBOL;
  quantityDiscountTiers: QuantityDiscountTier[];
  buyXGetOneThreshold: number;
}
