import { Router } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { exportOrders } from '../modules/orders/orders.service.js';
import { exportInventory } from '../modules/inventory/inventory.service.js';
import { exportTransactions } from '../modules/payments/payments.service.js';
import { getBusinessSettings } from '../modules/settings/settings.service.js';
import { AppError } from '../shared/errors.js';
import { getCallerBranch } from '../shared/branchContext.js';
import {
  buildWorkbook,
  excelDate,
  moneyFormat,
  sendWorkbook,
  DATE_FORMAT,
  DATETIME_FORMAT,
  INTEGER_FORMAT,
  type CellValue,
  type SheetColumn,
} from '../shared/xlsx.js';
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
  const money = moneyFormat(currencySymbol);
  // Named for the shop's date, so a file exported at 07:00 local is not stamped
  // with yesterday.
  const date = shopToday(await getShopTimeZone(supabase, branchId));
  const columns: SheetColumn[] = [
    { header: 'ID', width: 38 },
    { header: 'Customer', width: 26 },
    { header: 'Item', width: 30 },
    { header: 'Quantity', width: 10, numFmt: INTEGER_FORMAT, align: 'right' },
    { header: 'Status', width: 14 },
    { header: 'Date', width: 12, numFmt: DATE_FORMAT },
    { header: 'Amount', width: 14, numFmt: money, align: 'right' },
    { header: 'Total Paid', width: 14, numFmt: money, align: 'right' },
    { header: 'Balance Due', width: 14, numFmt: money, align: 'right' },
    { header: 'Due Date', width: 12, numFmt: DATE_FORMAT },
    { header: 'Is Custom', width: 10 },
  ];
  const rows: CellValue[][] = orders.map((order) => [
    order.id,
    order.customer,
    order.item,
    order.quantity,
    order.status,
    excelDate(order.date),
    order.amount,
    order.totalPaid,
    order.balanceDue,
    excelDate(order.dueDate),
    order.isCustom ? 'Yes' : 'No',
  ]);
  await sendWorkbook(response, `orders_${date}.xlsx`, buildWorkbook({ name: 'Orders', columns, rows }));
});

exportRouter.get('/inventory', authenticate, requirePermission('inventory.read'), async (request, response) => {
  const supabase = getSupabase();
  const branchId = getCallerBranch(request);
  const [items, currencySymbol] = await Promise.all([
    exportInventory(supabase, branchId),
    getCurrencySymbol(supabase, branchId),
  ]);
  const money = moneyFormat(currencySymbol);
  const date = shopToday(await getShopTimeZone(supabase, branchId));
  const columns: SheetColumn[] = [
    { header: 'ID', width: 38 },
    { header: 'SKU', width: 16 },
    { header: 'Name', width: 28 },
    { header: 'Category', width: 18 },
    { header: 'Stock', width: 10, numFmt: INTEGER_FORMAT, align: 'right' },
    { header: 'Reorder Level', width: 14, numFmt: INTEGER_FORMAT, align: 'right' },
    { header: 'Price', width: 14, numFmt: money, align: 'right' },
    { header: 'Cost Price', width: 14, numFmt: money, align: 'right' },
    { header: 'Image URL', width: 36 },
    { header: 'Created At', width: 18, numFmt: DATETIME_FORMAT },
    { header: 'Updated At', width: 18, numFmt: DATETIME_FORMAT },
  ];
  const rows: CellValue[][] = items.map((item) => [
    item.id,
    item.sku,
    item.name,
    item.category,
    item.stock,
    item.reorderLevel,
    item.price,
    item.costPrice,
    item.imageUrl ?? '',
    excelDate(item.createdAt),
    excelDate(item.updatedAt),
  ]);
  await sendWorkbook(response, `inventory_${date}.xlsx`, buildWorkbook({ name: 'Inventory', columns, rows }));
});

exportRouter.get('/transactions', authenticate, requirePermission('payments.read'), async (request, response) => {
  const supabase = getSupabase();
  const branchId = getCallerBranch(request);
  const [transactions, currencySymbol] = await Promise.all([
    exportTransactions(supabase, branchId),
    getCurrencySymbol(supabase, branchId),
  ]);
  const money = moneyFormat(currencySymbol);
  const date = shopToday(await getShopTimeZone(supabase, branchId));
  const columns: SheetColumn[] = [
    { header: 'ID', width: 38 },
    { header: 'Date', width: 12, numFmt: DATE_FORMAT },
    { header: 'Status', width: 14 },
    { header: 'Payment Method', width: 16 },
    { header: 'Subtotal', width: 14, numFmt: money, align: 'right' },
    { header: 'Discount', width: 14, numFmt: money, align: 'right' },
    { header: 'Tax', width: 12, numFmt: money, align: 'right' },
    { header: 'Total', width: 14, numFmt: money, align: 'right' },
    { header: 'Payment Amount', width: 16, numFmt: money, align: 'right' },
    { header: 'Items', width: 44 },
  ];
  const rows: CellValue[][] = transactions.map((transaction) => [
    transaction.id,
    excelDate(transaction.date),
    transaction.status,
    transaction.paymentMethod,
    transaction.subtotal,
    transaction.discount,
    transaction.tax,
    transaction.total,
    transaction.paymentAmount,
    transaction.items.map((i) => `${i.quantity}x ${i.name}`).join('; '),
  ]);
  await sendWorkbook(response, `transactions_${date}.xlsx`, buildWorkbook({ name: 'Transactions', columns, rows }));
});
