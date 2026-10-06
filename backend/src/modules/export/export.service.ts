import type { InventoryItem } from '@printsync/shared-types';
import type { OrderRecord } from '../orders/orders.service.js';
import type { TransactionRecord } from '../payments/payments.service.js';
import {
  excelDate,
  moneyFormat,
  DATE_FORMAT,
  DATETIME_FORMAT,
  INTEGER_FORMAT,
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
  return { name: 'Orders', columns, rows };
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
    { header: 'UoM', width: 10 },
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
    item.uom,
    item.category,
    item.stock,
    item.reorderLevel,
    item.price,
    item.costPrice,
    item.imageUrl ?? '',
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
  return { name: 'Transactions', columns, rows };
}
