import ExcelJS from 'exceljs';
import type { Response } from 'express';

/**
 * XLSX generation for the data-export endpoints.
 *
 * ### Why a workbook and not CSV
 *
 * The owner wants a file the staff can open and read without importing anything
 * first, so the exports emit a real spreadsheet: a frozen, filterable header row,
 * columns sized to their contents, money formatted as money and dates as dates.
 *
 * ### Why `exceljs` and not hand-rolled OOXML
 *
 * A workbook is a ZIP of XML parts, so writing one by hand means writing a ZIP
 * container *and* escaping every customer-supplied string into XML. That escaping
 * is the part that quietly breaks — one `&` in a customer name produces a file
 * Excel refuses to open. `exceljs` owns both problems, and `tests/unit/xlsx.test.ts`
 * round-trips a string full of XML metacharacters to keep it honest.
 */

const HEADER_FILL = 'FF27272A';
const HEADER_FONT = 'FFFFFFFF';
const HEADER_HEIGHT = 22;

export const INTEGER_FORMAT = '#,##0';
export const DATE_FORMAT = 'yyyy-mm-dd';
export const DATETIME_FORMAT = 'yyyy-mm-dd hh:mm';
/** A quantity that may go either way — a stock increase reads plainly, a decrease shows red. */
export const SIGNED_FORMAT = '#,##0;[Red]-#,##0';

export type CellValue = string | number | Date | null;

export interface SheetColumn {
  header: string;
  width: number;
  /** An Excel number format. Omit for a plain text column. */
  numFmt?: string;
  align?: 'left' | 'right';
}

/**
 * A total written one row **below** the data, separated from it by a blank row.
 *
 * ⚠ The blank row is not decoration. An Excel filter's range has to be told
 * where the records stop, and a sort run from that filter moves whatever sits
 * inside the range — so a total placed flush against the last record can be
 * sorted into the middle of the table. The gap ends the contiguous region, and
 * `buildWorkbook` also names the data range explicitly.
 */
export interface SheetTotal {
  /** The header of the column the number belongs under. */
  column: string;
  /** What the total is *of* — it has to be honest about what it excludes. */
  label: string;
  value: number;
}

export interface SheetSpec {
  name: string;
  columns: SheetColumn[];
  rows: CellValue[][];
  total?: SheetTotal;
}

/**
 * The number format for a money column, prefixed with the shop's own currency
 * symbol and showing a shortfall in red.
 *
 * The symbol is interpolated into an Excel format code, where a literal run of
 * text must be quoted — so any `"` or `\` in the configured symbol is stripped
 * rather than escaped. A shop whose symbol is empty still gets a sane format.
 */
export function moneyFormat(symbol: string): string {
  const literal = symbol.replace(/["\\]/g, '').trim();
  const prefix = literal ? `"${literal}"` : '';
  return `${prefix}#,##0.00;[Red]-${prefix}#,##0.00`;
}

/**
 * A value for a date column: a real `Date` so Excel can sort and filter by it,
 * or the original text when it will not parse — rather than `Invalid Date`,
 * which would render as garbage and silently drop the row off every date filter.
 */
export function excelDate(value: string | null | undefined): Date | string {
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed;
}

/** `1` -> `A`, `27` -> `AA`. Needed because the autofilter range is named by cell reference. */
function columnLetter(index: number): string {
  let letter = '';
  for (let remaining = index; remaining > 0; remaining = Math.floor((remaining - 1) / 26)) {
    letter = String.fromCharCode(65 + ((remaining - 1) % 26)) + letter;
  }
  return letter;
}

export function buildWorkbook(spec: SheetSpec): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'PrintSync';
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet(spec.name, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  const header = worksheet.addRow(spec.columns.map((column) => column.header));
  header.font = { bold: true, color: { argb: HEADER_FONT }, size: 11 };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  header.alignment = { vertical: 'middle' };
  header.height = HEADER_HEIGHT;

  for (const values of spec.rows) {
    const row = worksheet.addRow(values);
    // Styled per cell rather than per column: a column-level style would also
    // repaint the header, which already has its own.
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const column = spec.columns[colNumber - 1];
      if (!column) return;
      if (column.numFmt) cell.numFmt = column.numFmt;
      cell.alignment = { vertical: 'middle', horizontal: column.align ?? 'left' };
    });
  }

  spec.columns.forEach((column, index) => {
    worksheet.getColumn(index + 1).width = column.width;
  });

  const lastDataRow = spec.rows.length + 1;

  if (spec.total) {
    const totalColumnIndex = spec.columns.findIndex((column) => column.header === spec.total?.column);
    if (totalColumnIndex !== -1) {
      // The blank row ends the contiguous block, so Excel cannot treat the total
      // as one more record to sort.
      worksheet.addRow([]);
      const totalRow = worksheet.addRow([]);
      totalRow.getCell(1).value = spec.total.label;
      const valueCell = totalRow.getCell(totalColumnIndex + 1);
      valueCell.value = spec.total.value;
      const columnFormat = spec.columns[totalColumnIndex]?.numFmt;
      if (columnFormat) valueCell.numFmt = columnFormat;

      totalRow.eachCell({ includeEmpty: false }, (cell) => {
        cell.font = { bold: true };
        cell.border = { top: { style: 'thin' } };
      });
      totalRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'right' };
    }
  }

  // Only worth a filter when there is something to filter; Excel is unhappy with
  // an autofilter declared over a header and nothing else. The range is named
  // explicitly and stops at the last record, so a sort cannot pull the total row
  // into the middle of the table.
  if (spec.rows.length > 0) {
    worksheet.autoFilter = {
      from: 'A1',
      to: `${columnLetter(spec.columns.length)}${lastDataRow}`,
    };
  }

  return workbook;
}

export async function renderWorkbook(workbook: ExcelJS.Workbook): Promise<Buffer> {
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}

export async function sendWorkbook(
  response: Response,
  filename: string,
  workbook: ExcelJS.Workbook,
): Promise<void> {
  const buffer = await renderWorkbook(workbook);
  response.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  response.send(buffer);
}
