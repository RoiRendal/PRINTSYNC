import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { InventoryItem } from '@printsync/shared-types';

import {
  buildInventorySheet,
  buildOrdersSheet,
  buildTransactionsSheet,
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
        'Image URL',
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

    // Blank, not "Walk-in": the column is `not null default ''`, so an anonymous
    // sale has no customer. Inventing a label would state something untrue.
    it('leaves an anonymous walk-in sale blank rather than guessing', () => {
      const sheet = buildTransactionsSheet([walkIn], '₱');

      assert.equal(cell(sheet, 0, 'Customer'), '');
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

    it('renders an empty image URL as an empty cell', () => {
      const sheet = buildInventorySheet([item], '₱');

      assert.equal(cell(sheet, 0, 'Image URL'), '');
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
      assert.equal(sheet.columns.length, 12);
      assert.equal(sheet.name, 'Inventory');
    });
  });
});
