import type { ReactNode } from 'react';
import { EmptyState } from '../../../shared/components/feedback/EmptyState';
import {
  Checkbox,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRecordButton,
  TableRow,
  TableSelectCell,
  TableSelectHead,
  cellTitle,
} from '../../../shared/components/ui';
import { formatSelectedCount } from '../../../shared/lib/selectionLabels';
import type { RowSelection } from '../../../shared/hooks/useRowSelection';
import type { Design } from '../types';
import { monthLabel } from '../../../shared/lib/months';

interface DesignTableProps {
  designs: Design[];
  /** Opens the edit modal for the row that was clicked. */
  onEdit: (design: Design) => void;
  /** Tick state, owned by the page. See `useRowSelection`. */
  selection: RowSelection;
  /** Adds branch provenance only in the combined view. */
  showBranch?: boolean;
  /** Rendered under the table — the shared pagination control. */
  footer?: ReactNode;
}

/**
 * The design repository drawn as a table — the List View of the card grid.
 *
 * It is the same table every other list screen draws, down to the parts: a tick
 * column, the columns the record actually has, a clickable row and no Actions
 * column. A design is edited by clicking its row and deleted with the one delete
 * square in the toolbar, which acts on whatever is ticked — so the four per-row
 * buttons this table used to carry are gone, and with them the width they needed.
 * A staff member who has used the stock list should already know this screen.
 */
export function DesignTable({ designs, onEdit, selection, showBranch = false, footer }: DesignTableProps) {
  const dataColumns = 4 + (showBranch ? 1 : 0);
  return (
    <>
      {/* The list pages nest the table inside a card and cancel the container's
          own frame, so this does the same. */}
      <TableContainer className="rounded-none border-0 bg-transparent">
        <Table compact>
          <colgroup>
            <col style={{ width: '44px' }} />
            <col style={{ width: showBranch ? 'min(270px, 28%)' : 'min(320px, 37%)' }} />
            {showBranch && <col style={{ width: 'min(130px, 14%)' }} />}
            <col style={{ width: showBranch ? 'min(160px, 18%)' : 'min(160px, 19%)' }} />
            <col style={{ width: showBranch ? 'min(140px, 16%)' : 'min(140px, 17%)' }} />
            <col style={{ width: showBranch ? 'min(180px, 20%)' : 'min(180px, 21%)' }} />
          </colgroup>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableSelectHead>
                <Checkbox
                  checked={selection.allSelected}
                  indeterminate={selection.isIndeterminate}
                  disabled={designs.length === 0}
                  onChange={selection.toggleAll}
                  aria-label="Select all designs on this page"
                />
              </TableSelectHead>
              {/*
                When rows are ticked the whole header collapses to just the
                "# items selected" message (ERPNext item-list behaviour); every
                column label disappears. colSpan 4 = all four data columns.
              */}
              {selection.count === 0 ? (
                <>
                  <TableHead>Name</TableHead>
                  {showBranch && <TableHead>Branch</TableHead>}
                  <TableHead>Category</TableHead>
                  <TableHead>Month</TableHead>
                  <TableHead>Added</TableHead>
                </>
              ) : (
                <TableHead colSpan={dataColumns} className="!font-medium">
                  {formatSelectedCount(selection.count)}
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {designs.map((design) => (
              <TableRow key={design.id} className="cursor-pointer" onClick={() => onEdit(design)}>
                {/*
                  The tick box sits inside the row that opens the editor, so it
                  stops the click from reaching it — otherwise ticking a design
                  would also open it. Same reason as the stock table.
                */}
                <TableSelectCell onClick={(event) => event.stopPropagation()}>
                  <Checkbox
                    checked={selection.has(design.id)}
                    onChange={() => selection.toggle(design.id)}
                    aria-label={`Select ${design.name}`}
                  />
                </TableSelectCell>
                <TableCell className="text-ink-gray-8" recordLabel="Name" recordPrimary title={cellTitle('Name', design.name)}>
                  <TableRecordButton onClick={() => onEdit(design)}>{design.name}</TableRecordButton>
                </TableCell>
                {showBranch && <TableCell recordLabel="Branch" title={cellTitle('Branch', design.branchName || '—')}>{design.branchName || '—'}</TableCell>}
                <TableCell recordLabel="Category" title={cellTitle('Category', design.category)}>{design.category}</TableCell>
                {/*
                  The owner's month bucket, beside the category it sits next to in
                  the form. A design with none shows an em dash in the muted tone
                  the empty states elsewhere use — the cell is never blank, so the
                  column does not look broken on a design that has no month.

                  The tooltip is given `null` rather than the dash, which is
                  `cellTitle`'s contract for a placeholder: "Month: —" would
                  explain nothing.
                */}
                <TableCell
                  className={
                    design.month === null
                      ? 'text-ink-gray-6'
                      : 'text-ink-gray-8'
                  }
                  recordLabel="Month"
                  title={cellTitle('Month', design.month === null ? null : monthLabel(design.month))}
                >
                  {monthLabel(design.month)}
                </TableCell>
                <TableCell className="tabular-nums text-ink-gray-6" recordLabel="Added" title={cellTitle('Added', design.createdAt)}>
                  {design.createdAt}
                </TableCell>
              </TableRow>
            ))}
            {designs.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={dataColumns + 1} className="whitespace-normal py-14 text-center">
                  <EmptyState title="No designs found" />
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>

      {footer ? <div className="border-t px-4 py-3">{footer}</div> : null}
    </>
  );
}
