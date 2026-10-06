import { Router } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { exportOrders } from '../modules/orders/orders.service.js';
import { exportInventory } from '../modules/inventory/inventory.service.js';
import { exportTransactions } from '../modules/payments/payments.service.js';
import { getBusinessSettings } from '../modules/settings/settings.service.js';
import {
  buildInventorySheet,
  buildOrdersSheet,
  buildTransactionsSheet,
} from '../modules/export/export.service.js';
import { AppError } from '../shared/errors.js';
import { getCallerBranch } from '../shared/branchContext.js';
import { buildWorkbook, sendWorkbook } from '../shared/xlsx.js';
import { getShopTimeZone, shopToday } from '../shared/shopClock.js';

export const exportRouter = Router();

function getSupabase() {
  const supabase = getSupabaseAdminClient();
  if (!supabase) throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  return supabase;
}

/**
 * The shop's own currency symbol, for the money columns.
 *
 * A best-effort read: the export is still useful without it, so a branch with no
 * settings row — or a settings read that fails for any other reason — falls back
 * to the app's default rather than failing the download.
 */
async function getCurrencySymbol(supabase: SupabaseClient, branchId: string): Promise<string> {
  try {
    const settings = await getBusinessSettings(supabase, branchId);
    return settings.currencySymbol || '₱';
  } catch {
    return '₱';
  }
}

exportRouter.get('/orders', authenticate, requirePermission('orders.read'), async (request, response) => {
  const supabase = getSupabase();
  const branchId = getCallerBranch(request);
  const [orders, currencySymbol] = await Promise.all([
    exportOrders(supabase, branchId),
    getCurrencySymbol(supabase, branchId),
  ]);
  // Named for the shop's date, so a file exported at 07:00 local is not stamped
  // with yesterday.
  const date = shopToday(await getShopTimeZone(supabase, branchId));
  await sendWorkbook(response, `orders_${date}.xlsx`, buildWorkbook(buildOrdersSheet(orders, currencySymbol)));
});

exportRouter.get('/inventory', authenticate, requirePermission('inventory.read'), async (request, response) => {
  const supabase = getSupabase();
  const branchId = getCallerBranch(request);
  const [items, currencySymbol] = await Promise.all([
    exportInventory(supabase, branchId),
    getCurrencySymbol(supabase, branchId),
  ]);
  const date = shopToday(await getShopTimeZone(supabase, branchId));
  await sendWorkbook(response, `inventory_${date}.xlsx`, buildWorkbook(buildInventorySheet(items, currencySymbol)));
});

exportRouter.get('/transactions', authenticate, requirePermission('payments.read'), async (request, response) => {
  const supabase = getSupabase();
  const branchId = getCallerBranch(request);
  const [transactions, currencySymbol] = await Promise.all([
    exportTransactions(supabase, branchId),
    getCurrencySymbol(supabase, branchId),
  ]);
  const date = shopToday(await getShopTimeZone(supabase, branchId));
  await sendWorkbook(
    response,
    `transactions_${date}.xlsx`,
    buildWorkbook(buildTransactionsSheet(transactions, currencySymbol)),
  );
});
