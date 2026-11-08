import type { InventoryItem } from '@printsync/shared-types';
import type { OrderRecord } from '../orders/orders.service.js';
import type { TransactionRecord } from '../payments/payments.service.js';
import type { StockMovementRecord } from '../inventory/inventory.service.js';
import {
  excelDate,
  moneyFormat,
  DATE_FORMAT,
  DATETIME_FORMAT,
  INTEGER_FORMAT,
  SIGNED_FORMAT,
  type CellValue,
  type SheetColumn,
  type SheetSpec,
} from '../../shared/xlsx.js';

/**
 * The shape of each data-export sheet: which columns, in what order, formatted how.
 *
 * These live here rather than inline in `export.routes.ts` so the column contract
 * is a thing a test can hold onto. The columns ARE the deliverable for a
 * spreadsheet export — a dropped or renamed one is invisible in review and only
 * shows up as a hole in someone's backup — so `tests/unit/export.service.test.ts`
 * pins every header list verbatim.
 *
 * Every builder is pure: records in, a sheet description out. No database, no
 * request, no response — which is what makes the test above possible.
 *
 * The types are imported with `import type` on purpose. `@printsync/shared-types`
 * is type-only and the backend declares no runtime dependency on it, so a value
 * import would compile and then fail from `dist`.
 */

/** The shop's own currency symbol is threaded in so the money columns read as money. */
export function buildOrdersSheet(orders: OrderRecord[], currencySymbol: string): SheetSpec {
  const money = moneyFormat(currencySymbol);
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
  const totals = totalOrderValue(orders);
  return {
    name: 'Orders',
    columns,
    rows,
    total: {
      column: 'Amount',
      label: `Total order value (${countLabel(totals.count, 'order')})`,
      value: totals.total,
    },
  };
}

export interface ExportTotal {
  count: number;
  total: number;
}

/**
 * The value of a set of orders.
 *
 * Exported and shared with the on-screen summary so the number in the file and
 * the number on the Settings page are produced by **one** rule. Two
 * implementations of "total sales" is how a shop ends up with a figure it does
 * not know whether to trust.
 *
 * Takes the minimum shape it needs, so a caller that only wants a total can pass
 * a projection rather than every column of every row.
 */
export function totalOrderValue(orders: ReadonlyArray<{ amount: number }>): ExportTotal {
  return {
    count: orders.length,
    total: roundMoney(orders.reduce((sum, order) => sum + order.amount, 0)),
  };
}

/**
 * Sales revenue — `sum(total)` over **completed** sales only.
 *
 * This is deliberately the same definition the Analytics summary uses (see
 * `get_analytics_summary`), so the export cannot disagree with the dashboard.
 * Voided sales are rows in the file but they are not money.
 */
export function totalCompletedSales(
  transactions: ReadonlyArray<{ status: string; total: number }>,
): ExportTotal {
  const completed = transactions.filter((transaction) => transaction.status === 'completed');
  return {
    count: completed.length,
    total: roundMoney(completed.reduce((sum, transaction) => sum + transaction.total, 0)),
  };
}

/** `25 orders` / `1 order` / `no orders` — the label has to read like English. */
function countLabel(count: number, noun: string): string {
  if (count === 0) return `no ${noun}s`;
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Money is summed as floating point, so `0.1 + 0.2` would put
 * `0.30000000000000004` in the cell. The number format hides it on screen but
 * the stored value would still be wrong to anything that reads the file back.
 */
function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * `UoM` sits with the item's identity rather than beside the prices, because the
 * unit is a property of the item — a ream of paper is sold by the ream — and not
 * of any particular sale. It also keeps the two price columns adjacent.
 */
export function buildInventorySheet(items: InventoryItem[], currencySymbol: string): SheetSpec {
  const money = moneyFormat(currencySymbol);
  const columns: SheetColumn[] = [
    { header: 'ID', width: 38 },
    { header: 'SKU', width: 16 },
    { header: 'Name', width: 28 },
    { header: 'Description', width: 42 },
    { header: 'UoM', width: 10 },
    { header: 'Category', width: 18 },
    { header: 'Stock', width: 10, numFmt: INTEGER_FORMAT, align: 'right' },
    { header: 'Reorder Level', width: 14, numFmt: INTEGER_FORMAT, align: 'right' },
    { header: 'Price', width: 14, numFmt: money, align: 'right' },
    { header: 'Cost Price', width: 14, numFmt: money, align: 'right' },
    /*
     * There is deliberately NO image column. It used to carry `item.imageUrl`,
     * which is a public Supabase storage URL — and a spreadsheet is copied,
     * emailed and re-shared far more freely than the app is logged into, so
     * every export was quietly handing out the storage endpoint along with the
     * shop's whole item list. The picture is still in the app where it belongs;
     * the file carries the data, not the link. Removed at the Boss's request.
     */
    { header: 'Created At', width: 18, numFmt: DATETIME_FORMAT },
    { header: 'Updated At', width: 18, numFmt: DATETIME_FORMAT },
  ];
  const rows: CellValue[][] = items.map((item) => [
    item.id,
    item.sku,
    item.name,
    item.description,
    item.uom,
    item.category,
    item.stock,
    item.reorderLevel,
    item.price,
    item.costPrice,
    excelDate(item.createdAt),
    excelDate(item.updatedAt),
  ]);
  return { name: 'Inventory', columns, rows };
}

/**
 * `Customer` shows **Walk-in** for an anonymous sale, which the Boss asked for
 * explicitly — a blank cell reads as data the export failed to retrieve.
 *
 * The wording is not invented here: `PrintableDocumentView` already prints
 * `Walk-in` on a receipt with no customer, so the spreadsheet and the piece of
 * paper a customer walks away with now say the same thing.
 *
 * The underlying value is still the empty string (the column is
 * `not null default ''`); the label is applied here, at the point of display, so
 * nothing that reads the transaction thinks a customer was recorded.
 */
export function buildTransactionsSheet(
  transactions: TransactionRecord[],
  currencySymbol: string,
): SheetSpec {
  const money = moneyFormat(currencySymbol);
  const columns: SheetColumn[] = [
    { header: 'ID', width: 38 },
    { header: 'Date', width: 12, numFmt: DATE_FORMAT },
    { header: 'Customer', width: 26 },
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
    transaction.customer || 'Walk-in',
    transaction.status,
    transaction.paymentMethod,
    transaction.subtotal,
    transaction.discount,
    transaction.tax,
    transaction.total,
    transaction.paymentAmount,
    transaction.items.map((i) => `${i.quantity}x ${i.name}`).join('; '),
  ]);
  /*
   * The label names what the total excludes rather than leaving someone to
   * wonder why the `Total` column does not add up — voided sales are rows in
   * this file, because the owner wants the record of them, but they are not
   * money.
   */
  const totals = totalCompletedSales(transactions);
  return {
    name: 'Transactions',
    columns,
    rows,
    total: {
      column: 'Total',
      label: `Total sales, completed only (${totals.count} of ${transactions.length} rows)`,
      value: totals.total,
    },
  };
}

/**
 * Today's stock ledger: what went in and out, why, and who did it.
 *
 * This is the "Today" answer for inventory. The item list is a *snapshot* — it
 * has no history to trim, so a period filter on it would be meaningless. What
 * actually happened on a given day is a row in `inventory_movements`.
 */
export function buildStockMovementsSheet(movements: StockMovementRecord[]): SheetSpec {
  const columns: SheetColumn[] = [
    { header: 'Recorded At', width: 18, numFmt: DATETIME_FORMAT },
    { header: 'Item', width: 30 },
    { header: 'SKU', width: 16 },
    { header: 'Change', width: 10, numFmt: SIGNED_FORMAT, align: 'right' },
    /*
     * "Stock on Hand" and not "Stock": beside a `Change` column, a bare "Stock"
     * does not say whether it is the level before, after, or a running balance.
     *
     * ⚠ It is the item's **current** level — the same number for every movement
     * of the same item, not a running balance. A running balance would be a lie
     * for a window that starts mid-history: the opening quantity is not in the
     * export, so the column could not be made to add up.
     *
     * The owner asked for the `Reason` column to be dropped; the reason is still
     * recorded on every movement, so it can come back without a migration.
     */
    { header: 'Stock on Hand', width: 14, numFmt: INTEGER_FORMAT, align: 'right' },
    { header: 'Recorded By', width: 22 },
  ];
  const rows: CellValue[][] = movements.map((movement) => [
    excelDate(movement.createdAt),
    movement.itemName,
    movement.sku,
    movement.quantity,
    movement.stockOnHand,
    movement.actorName ?? '',
  ]);
  return { name: 'Stock movements', columns, rows };
}
