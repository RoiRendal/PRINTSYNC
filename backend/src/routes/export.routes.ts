import { Router } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { exportOrders, listOrderAmounts } from '../modules/orders/orders.service.js';
import { exportInventory, exportStockMovements } from '../modules/inventory/inventory.service.js';
import { exportTransactions, listSaleTotals } from '../modules/payments/payments.service.js';
import { getBusinessSettings } from '../modules/settings/settings.service.js';
import {
  buildInventorySheet,
  buildOrdersSheet,
  buildStockMovementsSheet,
  buildTransactionsSheet,
  totalCompletedSales,
  totalOrderValue,
} from '../modules/export/export.service.js';
import { AppError } from '../shared/errors.js';
import { sendSuccess } from '../shared/apiResponse.js';
import { getCallerBranch } from '../shared/branchContext.js';
import { buildWorkbook, sendWorkbook } from '../shared/xlsx.js';
import { getShopTimeZone, shopDayWindow, shopToday, type ShopDayWindow } from '../shared/shopClock.js';

export const exportRouter = Router();

/**
 * How much history a download covers.
 *
 * ⚠ Anything unrecognised — a typo, a missing parameter, an old client — resolves
 * to `all`. That direction matters: defaulting to `today` would turn a mistyped
 * request into a backup that silently holds one day of data and looks complete.
 * Narrowing a download has to be something the caller asks for explicitly.
 */
type ExportPeriod = 'today' | 'all';

function parsePeriod(value: unknown): ExportPeriod {
  return value === 'today' ? 'today' : 'all';
}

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

/**
 * `all-time` is spelled into the filename so a full backup and a single day's
 * file cannot be mistaken for each other once both are sitting in a downloads
 * folder. The trailing date is the day the export was taken, not the period.
 */
function exportFilename(prefix: string, date: string, period: ExportPeriod): string {
  return period === 'today' ? `${prefix}_${date}.xlsx` : `${prefix}_all-time_${date}.xlsx`;
}

exportRouter.get('/orders', authenticate, requirePermission('orders.read'), async (request, response) => {
  const supabase = getSupabase();
  const branchId = getCallerBranch(request);
  const timeZone = await getShopTimeZone(supabase, branchId);
  const date = shopToday(timeZone);
  const period = parsePeriod(request.query.period);
  const [orders, currencySymbol] = await Promise.all([
    exportOrders(supabase, branchId, period === 'today' ? shopDayWindow(date, timeZone) : undefined),
    getCurrencySymbol(supabase, branchId),
  ]);
  await sendWorkbook(
    response,
    exportFilename('orders', date, period),
    buildWorkbook(buildOrdersSheet(orders, currencySymbol)),
  );
});

/**
 * Inventory has no history to trim — the item list is a snapshot of what is on
 * the shelf right now — so the period means something different here. "Today"
 * answers *what happened to my stock today* from the movements ledger; "all
 * time" answers *what do I have*, which is the list.
 */
exportRouter.get('/inventory', authenticate, requirePermission('inventory.read'), async (request, response) => {
  const supabase = getSupabase();
  const branchId = getCallerBranch(request);
  const timeZone = await getShopTimeZone(supabase, branchId);
  const date = shopToday(timeZone);
  const period = parsePeriod(request.query.period);

  if (period === 'today') {
    const window = shopDayWindow(date, timeZone);
    const movements = await exportStockMovements(supabase, branchId, window.from, window.to);
    await sendWorkbook(
      response,
      `stock-movements_${date}.xlsx`,
      buildWorkbook(buildStockMovementsSheet(movements)),
    );
    return;
  }

  const [items, currencySymbol] = await Promise.all([
    exportInventory(supabase, branchId),
    getCurrencySymbol(supabase, branchId),
  ]);
  await sendWorkbook(
    response,
    exportFilename('inventory', date, period),
    buildWorkbook(buildInventorySheet(items, currencySymbol)),
  );
});

exportRouter.get('/transactions', authenticate, requirePermission('payments.read'), async (request, response) => {
  const supabase = getSupabase();
  const branchId = getCallerBranch(request);
  const timeZone = await getShopTimeZone(supabase, branchId);
  const date = shopToday(timeZone);
  const period = parsePeriod(request.query.period);
  const [transactions, currencySymbol] = await Promise.all([
    exportTransactions(supabase, branchId, period === 'today' ? shopDayWindow(date, timeZone) : undefined),
    getCurrencySymbol(supabase, branchId),
  ]);
  await sendWorkbook(
    response,
    exportFilename('transactions', date, period),
    buildWorkbook(buildTransactionsSheet(transactions, currencySymbol)),
  );
});

/**
 * The same totals the files carry, for the Settings page to show before anything
 * is downloaded.
 *
 * ### Why it returns nulls instead of 403-ing
 *
 * `settings.read` — which guards the page this feeds — is granted to **staff as
 * well as admin**, while the figures themselves are guarded by `orders.read` and
 * `payments.read` on their own export endpoints. So each half is included only
 * when the caller holds the matching read permission, and the page renders what
 * it is given. Returning everything would hand a staff account sales totals it
 * cannot otherwise see; refusing outright would break the page for someone who
 * is allowed one of the two.
 */
exportRouter.get('/summary', authenticate, async (request, response) => {
  const supabase = getSupabase();
  const branchId = getCallerBranch(request);
  const permissions = request.auth?.permissions ?? [];
  const canReadOrders = permissions.includes('orders.read');
  const canReadSales = permissions.includes('payments.read');

  if (!canReadOrders && !canReadSales) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view these totals.');
  }

  const timeZone = await getShopTimeZone(supabase, branchId);
  const date = shopToday(timeZone);
  const period = parsePeriod(request.query.period);
  const window: ShopDayWindow | undefined = period === 'today' ? shopDayWindow(date, timeZone) : undefined;

  const [orders, sales] = await Promise.all([
    canReadOrders ? listOrderAmounts(supabase, branchId, window) : Promise.resolve(null),
    canReadSales ? listSaleTotals(supabase, branchId, window) : Promise.resolve(null),
  ]);

  sendSuccess(response, {
    period,
    date,
    orders: orders ? totalOrderValue(orders) : null,
    transactions: sales ? totalCompletedSales(sales) : null,
  });
});
