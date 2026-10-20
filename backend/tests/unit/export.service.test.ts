import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { InventoryItem } from '@printsync/shared-types';

import {
  buildInventorySheet,
  buildOrdersSheet,
  buildStockMovementsSheet,
  buildTransactionsSheet,
  totalCompletedSales,
  totalOrderValue,
} from '../../src/modules/export/export.service.js';
import type { OrderRecord } from '../../src/modules/orders/orders.service.js';
import type { TransactionRecord } from '../../src/modules/payments/payments.service.js';
import type { SheetSpec } from '../../src/shared/xlsx.js';

const MONEY = '"₱"#,##0.00;[Red]-"₱"#,##0.00';

const order: OrderRecord = {
  id: 'order-1',
  customer: 'Juan & Co. <Deluxe>',
  item: 'Tarpaulin 8x4',
  lineItems: [{ name: 'Tarpaulin 8x4', quantity: 3, unitPrice: 1500 }],
  quantity: 3,
  status: 'In Production',
  date: '2026-10-06',
  updatedAt: '2026-10-06T09:00:00.000Z',
  amount: 4500,
  totalPaid: 2000,
  balanceDue: 2500,
  dueDate: '2026-10-10',
  notes: '',
  isCustom: false,
};

const item: InventoryItem = {
  id: 'item-1',
  sku: 'TRP-8X4',
  name: 'Tarpaulin 8x4',
  category: 'Large Format',
  stock: 42,
  reorderLevel: 10,
  price: 450,
  costPrice: 310.75,
  uom: 'pc',
  imageUrl: null,
  createdAt: '2026-09-01T08:30:00.000Z',
  updatedAt: '2026-10-02T11:05:00.000Z',
};

const walkIn: TransactionRecord = {
  id: 'txn-1',
  status: 'completed',
  items: [
    { name: 'Tarpaulin 8x4', quantity: 3, unitPrice: 1500 },
    { name: 'Sticker', quantity: 1, unitPrice: 0 },
  ],
  subtotal: 4500,
  discount: 100,
  tax: 0,
  total: 4400,
  paymentMethod: 'Cash',
  paymentAmount: 4500,
  customer: '',
  date: '2026-10-06',
};

const namedSale: TransactionRecord = { ...walkIn, id: 'txn-2', customer: 'Maria Santos' };

/** Header text in column order — the contract this file exists to pin. */
function headers(sheet: SheetSpec): string[] {
  return sheet.columns.map((column) => column.header);
}

/** The number format stamped on a column, or `undefined` when it is plain text. */
function formatOf(sheet: SheetSpec, header: string): string | undefined {
  return sheet.columns.find((column) => column.header === header)?.numFmt;
}

function indexOf(sheet: SheetSpec, header: string): number {
  const index = headers(sheet).indexOf(header);
  assert.notEqual(index, -1, `expected a ${header} column`);
  return index;
}

function cell(sheet: SheetSpec, row: number, header: string) {
  const values = sheet.rows[row];
  assert.ok(values, `expected row ${row}`);
  return values[indexOf(sheet, header)];
}

describe('modules/export/export.service', () => {
  describe('column contract', () => {
    it('exports orders with the agreed columns, in order', () => {
      assert.deepEqual(headers(buildOrdersSheet([order], '₱')), [
        'ID',
        'Customer',
        'Item',
        'Quantity',
        'Status',
        'Date',
        'Amount',
        'Total Paid',
        'Balance Due',
        'Due Date',
        'Is Custom',
      ]);
    });

    it('exports inventory with UoM alongside the item name', () => {
      assert.deepEqual(headers(buildInventorySheet([item], '₱')), [
        'ID',
        'SKU',
        'Name',
        'UoM',
        'Category',
        'Stock',
        'Reorder Level',
        'Price',
        'Cost Price',
        'Created At',
        'Updated At',
      ]);
    });

    it('exports transactions with Customer after Date', () => {
      assert.deepEqual(headers(buildTransactionsSheet([walkIn], '₱')), [
        'ID',
        'Date',
        'Customer',
        'Status',
        'Payment Method',
        'Subtotal',
        'Discount',
        'Tax',
        'Total',
        'Payment Amount',
        'Items',
      ]);
    });

    // The structural invariant behind all three: a column and a value added
    // independently is exactly how an export silently shifts by one.
    it('gives every row exactly one value per column', () => {
      const sheets: SheetSpec[] = [
        buildOrdersSheet([order], '₱'),
        buildInventorySheet([item], '₱'),
        buildTransactionsSheet([walkIn, namedSale], '₱'),
      ];

      for (const sheet of sheets) {
        assert.equal(sheet.rows.length > 0, true, `${sheet.name} should have rows`);
        for (const row of sheet.rows) {
          assert.equal(row.length, sheet.columns.length, `${sheet.name} row is ragged`);
        }
      }
    });
  });

  describe('the two added columns', () => {
    it('carries the item unit of measure through', () => {
      const sheet = buildInventorySheet([item], '₱');

      assert.equal(cell(sheet, 0, 'UoM'), 'pc');
    });

    it('carries the customer name on a named sale', () => {
      const sheet = buildTransactionsSheet([namedSale], '₱');

      assert.equal(cell(sheet, 0, 'Customer'), 'Maria Santos');
    });

    // The Boss asked for this explicitly: a blank cell reads as data the export
    // failed to retrieve. "Walk-in" is the wording the receipt already uses.
    it('labels an anonymous walk-in sale as Walk-in', () => {
      const sheet = buildTransactionsSheet([walkIn], '₱');

      assert.equal(cell(sheet, 0, 'Customer'), 'Walk-in');
    });
  });

  describe('formatting', () => {
    it('formats money columns as money and leaves text columns plain', () => {
      const sheet = buildInventorySheet([item], '₱');

      assert.equal(formatOf(sheet, 'Price'), MONEY);
      assert.equal(formatOf(sheet, 'Cost Price'), MONEY);
      assert.equal(formatOf(sheet, 'Stock'), '#,##0');
      assert.equal(formatOf(sheet, 'UoM'), undefined);
      assert.equal(formatOf(sheet, 'Name'), undefined);
    });

    it('uses the shop currency symbol it is given', () => {
      const sheet = buildOrdersSheet([order], '$');

      assert.equal(formatOf(sheet, 'Amount'), '"$"#,##0.00;[Red]-"$"#,##0.00');
    });

    it('writes dates as real dates so Excel can sort them', () => {
      const sheet = buildOrdersSheet([order], '₱');

      assert.ok(cell(sheet, 0, 'Date') instanceof Date);
      assert.ok(cell(sheet, 0, 'Due Date') instanceof Date);
    });

    it('renders a missing due date as an empty cell', () => {
      const sheet = buildOrdersSheet([{ ...order, dueDate: undefined }], '₱');

      assert.equal(cell(sheet, 0, 'Due Date'), '');
    });

    // The image column was removed on purpose: it carried the public Supabase
    // storage URL, and a spreadsheet travels further than the app does. Pin the
    // absence so it cannot be quietly re-added.
    it('carries no image column', () => {
      const sheet = buildInventorySheet([item], '₱');

      assert.equal(headers(sheet).includes('Image URL'), false);
    });

    it('summarises sale lines as quantity-times-name', () => {
      const sheet = buildTransactionsSheet([walkIn], '₱');

      assert.equal(cell(sheet, 0, 'Items'), '3x Tarpaulin 8x4; 1x Sticker');
    });

    it('renders the custom flag as Yes or No, not a boolean', () => {
      const sheet = buildOrdersSheet([{ ...order, isCustom: true }], '₱');

      assert.equal(cell(sheet, 0, 'Is Custom'), 'Yes');
    });
  });

  describe('empty input', () => {
    it('still produces a header-only sheet', () => {
      const sheet = buildInventorySheet([], '₱');

      assert.deepEqual(sheet.rows, []);
      assert.equal(sheet.columns.length, 11);
      assert.equal(sheet.name, 'Inventory');
    });
  });

  describe('totals', () => {
    it('totals the orders it was given and names the count', () => {
      const sheet = buildOrdersSheet([order, { ...order, amount: 500.25 }], '₱');

      assert.equal(sheet.total?.column, 'Amount');
      assert.equal(sheet.total?.value, 5000.25);
      assert.equal(sheet.total?.label, 'Total order value (2 orders)');
    });

    it('says "order" rather than "orders" for a single one', () => {
      const sheet = buildOrdersSheet([order], '₱');

      assert.equal(sheet.total?.label, 'Total order value (1 order)');
    });

    // Money summed as floats would put 0.30000000000000004 in the cell. The
    // format hides it on screen; the stored value would still be wrong.
    it('rounds a floating-point total to cents', () => {
      const sheet = buildOrdersSheet(
        [{ ...order, amount: 0.1 }, { ...order, amount: 0.2 }],
        '₱',
      );

      assert.equal(sheet.total?.value, 0.3);
    });

    it('totals sales over completed rows only, and says so', () => {
      const sheet = buildTransactionsSheet(
        [walkIn, { ...walkIn, id: 'txn-void', status: 'voided', total: 9999 }],
        '₱',
      );

      assert.equal(sheet.total?.column, 'Total');
      assert.equal(sheet.total?.value, walkIn.total);
      assert.equal(sheet.total?.label, 'Total sales, completed only (1 of 2 rows)');
    });

    it('has no total to write when there is nothing to total', () => {
      const sheet = buildOrdersSheet([], '₱');

      assert.equal(sheet.total?.value, 0);
      assert.equal(sheet.total?.label, 'Total order value (no orders)');
    });

    // Shared with the on-screen summary, so the file and the page cannot drift.
    it('produces the same number through the shared rule', () => {
      assert.deepEqual(totalOrderValue([order, { ...order, amount: 99.5 }]), {
        count: 2,
        total: 4599.5,
      });
      assert.deepEqual(totalCompletedSales([walkIn, { ...walkIn, status: 'voided' }]), {
        count: 1,
        total: walkIn.total,
      });
    });
  });

  describe('stock movements sheet', () => {
    it('lists what changed, what is left, and who did it', () => {
      const sheet = buildStockMovementsSheet([
        {
          id: 'mv-1',
          itemName: 'Tarpaulin 8x4',
          sku: 'TRP-8X4',
          quantity: -3,
          stockOnHand: 42,
          reason: 'Sold at the till',
          actorName: 'Ana Reyes',
          createdAt: '2026-10-06T02:15:00.000Z',
        },
      ]);

      assert.deepEqual(headers(sheet), [
        'Recorded At',
        'Item',
        'SKU',
        'Change',
        'Stock on Hand',
        'Recorded By',
      ]);
      assert.equal(sheet.name, 'Stock movements');
      assert.equal(cell(sheet, 0, 'Item'), 'Tarpaulin 8x4');
      assert.equal(cell(sheet, 0, 'Change'), -3);
      assert.equal(cell(sheet, 0, 'Stock on Hand'), 42);
      assert.equal(cell(sheet, 0, 'Recorded By'), 'Ana Reyes');
      assert.ok(cell(sheet, 0, 'Recorded At') instanceof Date);
    });

    // The owner asked for it to go. The reason is still stored on every
    // movement, so it can come back without touching the database.
    it('no longer carries the reason', () => {
      const sheet = buildStockMovementsSheet([]);

      assert.equal(headers(sheet).includes('Reason'), false);
    });

    it('formats the quantity on hand as a whole number', () => {
      const sheet = buildStockMovementsSheet([]);

      assert.equal(formatOf(sheet, 'Stock on Hand'), '#,##0');
    });

    it('shows a decrease in red', () => {
      const sheet = buildStockMovementsSheet([]);

      assert.equal(formatOf(sheet, 'Change'), '#,##0;[Red]-#,##0');
    });

    // The name lookup is best-effort, so a movement with no resolved actor must
    // still export rather than fail the download.
    it('leaves the actor blank rather than dropping the movement', () => {
      const sheet = buildStockMovementsSheet([
        {
          id: 'mv-2',
          itemName: 'Paper, A4',
          sku: 'PPR-A4',
          quantity: 500,
          stockOnHand: 500,
          reason: 'Delivery',
          actorName: null,
          createdAt: '2026-10-06T03:00:00.000Z',
        },
      ]);

      assert.equal(sheet.rows.length, 1);
      assert.equal(cell(sheet, 0, 'Recorded By'), '');
    });
  });
});
