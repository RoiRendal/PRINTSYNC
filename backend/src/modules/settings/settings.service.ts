import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_BUY_X_GET_ONE_THRESHOLD,
  DEFAULT_BUSINESS_DISPLAY_NAME,
  DEFAULT_CURRENCY_SYMBOL,
  DEFAULT_QUANTITY_DISCOUNT_TIERS,
  type BranchBranding,
  type BusinessSettings,
  type BusinessSettingsInput,
  type PublicBranding,
  type QuantityDiscountTier,
} from '@printsync/shared-types';
import { AppError } from '../../shared/errors.js';

export type { BranchBranding, BusinessSettings, PublicBranding };

/** Settings that remain branch-editable. Brand name, logo, and currency are fixed. */
export type { BusinessSettingsInput };

const SETTINGS_COLUMNS = 'branch_id, address, vat_rate, quantity_discount_tiers, buy_x_get_one_threshold, updated_at';

function toSettings(row: Record<string, unknown>): BusinessSettings {
  return {
    businessName: DEFAULT_BUSINESS_DISPLAY_NAME,
    address: row.address ? String(row.address) : '',
    vatRate: Number(row.vat_rate ?? 12),
    currencySymbol: DEFAULT_CURRENCY_SYMBOL,
    quantityDiscountTiers: Array.isArray(row.quantity_discount_tiers) ? row.quantity_discount_tiers as QuantityDiscountTier[] : DEFAULT_QUANTITY_DISCOUNT_TIERS,
    buyXGetOneThreshold: Number(row.buy_x_get_one_threshold ?? DEFAULT_BUY_X_GET_ONE_THRESHOLD),
    updatedAt: String(row.updated_at),
  };
}

/** Read the editable settings owned by one branch. */
export async function getBusinessSettings(
  supabase: SupabaseClient,
  branchId: string,
): Promise<BusinessSettings> {
  const { data, error } = await supabase
    .from('business_settings')
    .select(SETTINGS_COLUMNS)
    .eq('branch_id', branchId)
    .single();
  if (error || !data) throw new AppError(503, 'SETTINGS_LOOKUP_FAILED', 'Business settings could not be loaded.');
  return toSettings(data);
}

/** Fixed company identity for unauthenticated screens. The logo ships with the frontend. */
export function getPublicBranding(): PublicBranding {
  return { businessName: DEFAULT_BUSINESS_DISPLAY_NAME };
}

/** Branch-specific receipt and POS settings with fixed company and currency values. */
export async function getBranchBranding(
  supabase: SupabaseClient,
  branchId: string,
): Promise<BranchBranding> {
  const { data, error } = await supabase
    .from('business_settings')
    .select('address, vat_rate, quantity_discount_tiers, buy_x_get_one_threshold')
    .eq('branch_id', branchId)
    .maybeSingle();

  if (error || !data) throw new AppError(503, 'BRANDING_LOOKUP_FAILED', 'Business branding could not be loaded.');
  return {
    businessName: DEFAULT_BUSINESS_DISPLAY_NAME,
    address: data.address ? String(data.address) : '',
    vatRate: Number(data.vat_rate ?? 12),
    currencySymbol: DEFAULT_CURRENCY_SYMBOL,
    quantityDiscountTiers: Array.isArray(data.quantity_discount_tiers) ? data.quantity_discount_tiers as QuantityDiscountTier[] : DEFAULT_QUANTITY_DISCOUNT_TIERS,
    buyXGetOneThreshold: Number(data.buy_x_get_one_threshold ?? DEFAULT_BUY_X_GET_ONE_THRESHOLD),
  };
}

export async function updateBusinessSettings(
  supabase: SupabaseClient,
  branchId: string,
  input: BusinessSettingsInput,
  actorId: string,
): Promise<BusinessSettings> {
  const patch: Record<string, unknown> = { updated_by: actorId };
  if (input.address !== undefined) patch.address = input.address;
  if (input.vatRate !== undefined) patch.vat_rate = input.vatRate;
  if (input.quantityDiscountTiers !== undefined) patch.quantity_discount_tiers = input.quantityDiscountTiers;
  if (input.buyXGetOneThreshold !== undefined) patch.buy_x_get_one_threshold = input.buyXGetOneThreshold;

  const { data, error } = await supabase
    .from('business_settings')
    .update(patch)
    .eq('branch_id', branchId)
    .select(SETTINGS_COLUMNS)
    .single();
  if (error || !data) throw new AppError(400, 'SETTINGS_UPDATE_FAILED', 'Business settings could not be updated.');
  return toSettings(data);
}
