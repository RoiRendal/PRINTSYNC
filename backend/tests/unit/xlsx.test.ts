import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import ExcelJS from 'exceljs';

import {
  buildWorkbook,
  excelDate,
  moneyFormat,
  renderWorkbook,
  type SheetColumn,
} from '../../src/shared/xlsx.js';

/**
 * A customer name built to break an XML writer: an ampersand, angle brackets,
 * quotes and a non-ASCII character. If any of this is escaped wrongly the
 * workbook does not render "oddly" — Excel refuses to open the file at all.
 */
const NASTY_NAME = 'Juan & Co. <Deluxe> "rush" señor';

const COLUMNS: SheetColumn[] = [
  { header: 'Customer', width: 26 },
  { header: 'Amount', width: 14, numFmt: moneyFormat('₱'), align: 'right' },
  { header: 'Date', width: 12, numFmt: 'yyyy-mm-dd' },
];

async function loadSheet(rows: (string | number | Date | null)[][]) {
  const buffer = await renderWorkbook(
    buildWorkbook({ name: 'Orders', columns: COLUMNS, rows }),
  );
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = workbook.getWorksheet('Orders');
  assert.ok(sheet, 'expected an Orders worksheet');
  return sheet;
}

describe('shared/xlsx', () => {
  describe('moneyFormat', () => {
    it('quotes the symbol and shows a shortfall in red', () => {
      assert.equal(moneyFormat('₱'), '"₱"#,##0.00;[Red]-"₱"#,##0.00');
    });

    it('strips characters that would break the format code', () => {
      assert.equal(moneyFormat('"P"'), '"P"#,##0.00;[Red]-"P"#,##0.00');
    });

    it('falls back to a plain format when the shop has no symbol', () => {
      assert.equal(moneyFormat('  '), '#,##0.00;[Red]-#,##0.00');
    });
  });

  describe('excelDate', () => {
    it('parses a real date so Excel can sort and filter by it', () => {
      const value = excelDate('2026-10-06');
      assert.ok(value instanceof Date);
      assert.equal(value.toISOString().slice(0, 10), '2026-10-06');
    });

    it('keeps the original text rather than writing Invalid Date', () => {
      assert.equal(excelDate('not a date'), 'not a date');
    });

    it('renders a blank date as an empty cell', () => {
      assert.equal(excelDate(undefined), '');
      assert.equal(excelDate(null), '');
      assert.equal(excelDate(''), '');
    });
  });

  describe('buildWorkbook', () => {
    it('writes the header row', async () => {
      const sheet = await loadSheet([]);

      assert.equal(sheet.getCell('A1').value, 'Customer');
      assert.equal(sheet.getCell('B1').value, 'Amount');
      assert.equal(sheet.getCell('C1').value, 'Date');
    });

    it('survives a value full of XML metacharacters', async () => {
      const sheet = await loadSheet([[NASTY_NAME, 1234.5, excelDate('2026-10-06')]]);

      assert.equal(sheet.getCell('A2').value, NASTY_NAME);
    });

    it('keeps money as a number and stamps the currency format on it', async () => {
      const sheet = await loadSheet([[NASTY_NAME, 1234.5, excelDate('2026-10-06')]]);

      assert.equal(sheet.getCell('B2').value, 1234.5);
      assert.equal(sheet.getCell('B2').numFmt, '"₱"#,##0.00;[Red]-"₱"#,##0.00');
    });

    it('keeps a date a date', async () => {
      const sheet = await loadSheet([[NASTY_NAME, 1234.5, excelDate('2026-10-06')]]);

      assert.ok(sheet.getCell('C2').value instanceof Date);
    });

    it('freezes the header row so it stays visible while scrolling', async () => {
      const sheet = await loadSheet([[NASTY_NAME, 1, excelDate('2026-10-06')]]);
      const view = sheet.views[0] as { state?: string; ySplit?: number } | undefined;

      assert.equal(view?.state, 'frozen');
      assert.equal(view?.ySplit, 1);
    });

    it('sizes the columns to the widths it was given', async () => {
      const sheet = await loadSheet([]);

      assert.equal(sheet.getColumn(1).width, 26);
      assert.equal(sheet.getColumn(3).width, 12);
    });

    it('adds a filter only when there is a row to filter', async () => {
      assert.equal((await loadSheet([[NASTY_NAME, 1, null]])).autoFilter != null, true);
      assert.equal((await loadSheet([])).autoFilter == null, true);
    });
  });

  describe('the total row', () => {
    async function loadTotalledSheet() {
      const buffer = await renderWorkbook(
        buildWorkbook({
          name: 'Orders',
          columns: COLUMNS,
          rows: [
            [NASTY_NAME, 1234.5, excelDate('2026-10-06')],
            ['Ana Reyes', 100, excelDate('2026-10-05')],
          ],
          total: { column: 'Amount', label: 'Total order value (2 orders)', value: 1334.5 },
        }),
      );
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
      const sheet = workbook.getWorksheet('Orders');
      assert.ok(sheet, 'expected an Orders worksheet');
      return sheet;
    }

    it('writes the label and the value under the data, below a blank row', async () => {
      const sheet = await loadTotalledSheet();

      // Header 1, records 2-3, blank 4, total 5.
      assert.equal(sheet.getCell('A4').value, null, 'row 4 must be blank');
      assert.equal(sheet.getCell('A5').value, 'Total order value (2 orders)');
      assert.equal(sheet.getCell('B5').value, 1334.5);
    });

    it('carries the column money format onto the total', async () => {
      const sheet = await loadTotalledSheet();

      assert.equal(sheet.getCell('B5').numFmt, '"₱"#,##0.00;[Red]-"₱"#,##0.00');
    });

    it('makes the total bold so it reads as a total', async () => {
      const sheet = await loadTotalledSheet();

      assert.equal(sheet.getCell('A5').font.bold, true);
      assert.equal(sheet.getCell('B5').font.bold, true);
    });

    // The reason the blank row exists: a filter range that swallowed the total
    // would let a sort drop it into the middle of the records.
    it('keeps the filter range off the total row', async () => {
      const sheet = await loadTotalledSheet();

      // exceljs normalises the filter to a range string on load; the header is
      // row 1 and the records are rows 2-3, so the range must stop at row 3.
      assert.equal(sheet.autoFilter, 'A1:C3', 'the filter must stop at the last record');
    });

    it('writes no total row when none is asked for', async () => {
      const sheet = await loadSheet([[NASTY_NAME, 1, null]]);

      assert.equal(sheet.getCell('A3').value, null);
    });
  });
});
