import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, HTMLAttributes, TableHTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

/**
 * `raisedHeader` used to live here — a boolean that was accepted and then
 * discarded (`raisedHeader: _raisedHeader`, never read). Nothing passed it, and
 * nothing could: the raised header it was meant to switch on no longer exists as
 * a separate surface. A prop that silently does nothing is worse than no prop,
 * because passing it looks like it worked.
 */
export type TableContainerProps = HTMLAttributes<HTMLDivElement>;

export const TableContainer = forwardRef<HTMLDivElement, TableContainerProps>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      'overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-outline-gray-1)]',
      className,
    )}
    {...props}
  />
));

TableContainer.displayName = 'TableContainer';

/**
 * `table-fixed` is what makes one-line rows possible at all.
 *
 * With the default auto layout a cell is sized by its content, so `overflow` and
 * `text-overflow` on it are advisory — the column simply grows and the text
 * wraps onto a second line instead of being cut. Fixed layout takes the width
 * from the first row (or the `colgroup`) and holds it, which is the precondition
 * for an ellipsis to engage. ERPNext does the same thing from the other
 * direction: it pins `--list-row-height` to 30px, so a cell that wrapped would
 * break the grid.
 *
 * Consequence to keep in mind: a table with no `colgroup` now divides its width
 * EQUALLY between columns, which is almost never what the content wants. Every
 * list table declares its widths.
 */
export const Table = forwardRef<HTMLTableElement, TableHTMLAttributes<HTMLTableElement> & { compact?: boolean }>(({ className, compact, ...props }, ref) => (
  <div className={cn('overflow-x-auto', compact && 'record-table-container')}>
    <table ref={ref} role={compact ? 'table' : undefined} className={cn('w-full table-fixed border-collapse text-left text-xs xl:text-sm', className)} {...props} />
  </div>
));

Table.displayName = 'Table';

export const TableHeader = forwardRef<HTMLTableSectionElement, HTMLAttributes<HTMLTableSectionElement>>(({ className, ...props }, ref) => (
  <thead ref={ref} role="rowgroup" className={cn('surface-toolbar text-ink-gray-6', className)} {...props} />
));

TableHeader.displayName = 'TableHeader';

export const TableBody = forwardRef<HTMLTableSectionElement, HTMLAttributes<HTMLTableSectionElement>>(({ className, ...props }, ref) => (
  <tbody ref={ref} role="rowgroup" className={cn('divide-y', className)} {...props} />
));

TableBody.displayName = 'TableBody';

export const TableFooter = forwardRef<HTMLTableSectionElement, HTMLAttributes<HTMLTableSectionElement>>(({ className, ...props }, ref) => (
  <tfoot ref={ref} className={cn('border-t border-[var(--color-outline-gray-1)] bg-[var(--color-surface-gray-2)]', className)} {...props} />
));

TableFooter.displayName = 'TableFooter';

export const TableRow = forwardRef<HTMLTableRowElement, HTMLAttributes<HTMLTableRowElement>>(({ className, ...props }, ref) => (
  <tr ref={ref} role="row" className={cn('transition-colors duration-fast hover:bg-[var(--color-surface-gray-2)]', className)} {...props} />
));

TableRow.displayName = 'TableRow';

/**
 * One line, like every cell below it.
 *
 * A header that wrapped would make the head row two lines tall on its own, which
 * is the raggedness this pass exists to remove. If a header is too narrow the
 * fix is its column's width, not letting it wrap — the ellipsis makes that
 * visible instead of hiding it behind a taller row.
 */
export const TableHead = forwardRef<HTMLTableCellElement, ThHTMLAttributes<HTMLTableCellElement>>(({ className, ...props }, ref) => (
  /*
    ERPNext's column headers are REGULAR weight, not semibold: `.list-row-head` extends
    `.list-row` (`get_textstyle("base", "regular")` = 14px/420) and the child-table
    `.grid-heading-row` is `get_textstyle("sm", "regular")` = 13px/420. Both are
    `color: var(--text-muted)`, which the `<thead>` already sets.

    So a header column is separated from its own data by COLOUR and its toolbar fill,
    never by weight. `font-semibold` here made every table header the heaviest text on
    the page, which is the opposite of what the reference does.
  */
  <th ref={ref} role="columnheader" scope="col" className={cn('truncate px-2 py-1.5 text-xs font-regular', className)} {...props} />
));

TableHead.displayName = 'TableHead';

/**
 * `truncate` here is the rule: a data cell is one line, always.
 *
 * Clipping without a way to read the whole value is just deleting it, so the
 * full string belongs on the cell (see the tooltip pass). A cell that legitimately
 * holds a BLOCK — the empty-state row, which spans every column and centres a
 * message — opts back out with `whitespace-normal`; `cn` merges the two keys and
 * the caller's wins.
 *
 * A flex child inside a cell needs `min-w-0` of its own, or it refuses to shrink
 * and gets cut without an ellipsis.
 */
export const TableCell = forwardRef<HTMLTableCellElement, TdHTMLAttributes<HTMLTableCellElement> & { recordLabel?: string; recordPrimary?: boolean }>(({ className, children, recordLabel, recordPrimary, ...props }, ref) => (
  <td ref={ref} role="cell" className={cn('truncate px-2 py-1.5 align-middle text-gray-700 dark:text-zinc-300', recordPrimary && 'record-primary', className)} {...props}>
    {recordLabel ? (
      <>
        <span className="record-label" aria-hidden="true">{recordLabel}</span>
        <div className="record-value">{children}</div>
      </>
    ) : children}
  </td>
));

TableCell.displayName = 'TableCell';

export function TableRecordButton({ className, onClick, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn('record-action', className)}
      onClick={event => {
        event.stopPropagation();
        event.currentTarget.focus({ preventScroll: true });
        onClick?.(event);
      }}
      {...props}
    />
  );
}

/**
 * The tooltip for a clipped cell: the column's own label, then the FULL value.
 * This is the string ERPNext's list view writes onto every cell
 * (`title="Status: Open"`), and it is why a clipped value there is never lost.
 *
 * Native `title` is a deliberate choice, not a shortcut. It is the one tooltip
 * that renders identically in both themes — a dark box with light text, drawn by
 * the browser — which is the behaviour this app is being matched to. It needs no
 * positioning, no portal, no state and no measurement. The trade is real and
 * accepted: roughly a second of hover delay, no styling, and no way to wrap a
 * very long value onto a second line.
 *
 * Returns `undefined` for an empty value, so a cell showing the em-dash
 * placeholder gets no tooltip at all — "Notes: " on an empty cell explains
 * nothing and just adds noise.
 *
 * Pass the value the cell actually renders, formatted the way the cell renders
 * it, so the tooltip completes the visible text rather than restating something
 * different.
 */
export function cellTitle(label: string, value: string | number | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  const text = String(value).trim();
  if (text === '') return undefined;
  return `${label}: ${text}`;
}

export const TableCaption = forwardRef<HTMLTableCaptionElement, HTMLAttributes<HTMLTableCaptionElement>>(({ className, ...props }, ref) => (
  <caption ref={ref} className={cn('mt-3 text-xs font-regular text-ink-gray-6', className)} {...props} />
));

TableCaption.displayName = 'TableCaption';

/**
 * The leftmost column every list table shares: one box in the header that ticks
 * the whole page, one per row.
 *
 * The column is defined here rather than written out in each table for the same
 * reason the rest of this file exists — four hand-rolled copies drift, and a
 * column that is 40px wide in one table and 56px in another reads as a mistake.
 * It is deliberately narrower than a data cell (`w-10`) so it
 * reads as table chrome rather than as a field, and the header carries no label:
 * the box is its own label.
 *
 * Pair it with `useRowSelection` for the state and `Checkbox` for the control.
 */
export const TableSelectHead = forwardRef<HTMLTableCellElement, ThHTMLAttributes<HTMLTableCellElement>>(({ className, children, ...props }, ref) => (
  <th ref={ref} role="columnheader" scope="col" className={cn('record-selection w-10 px-2 py-1.5', className)} {...props}>
    <label className="table-select-target">{children}</label>
  </th>
));

TableSelectHead.displayName = 'TableSelectHead';

export const TableSelectCell = forwardRef<HTMLTableCellElement, TdHTMLAttributes<HTMLTableCellElement>>(({ className, children, ...props }, ref) => (
  <td ref={ref} role="cell" className={cn('record-selection w-10 px-2 py-1.5 align-middle', className)} {...props}>
    <label className="table-select-target">{children}</label>
  </td>
));

TableSelectCell.displayName = 'TableSelectCell';
