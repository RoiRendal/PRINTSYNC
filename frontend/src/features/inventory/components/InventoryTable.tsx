import type { ReactNode } from 'react';
import { Plus, RefreshCw, Trash2 } from '../../../shared/components/ui/icons';
import { EmptyState } from '../../../shared/components/feedback/EmptyState';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  SearchInput,
  Select,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  TableRecordButton,
  TableSelectCell,
  TableSelectHead,
  InventorySurfaceSwitch,
  ViewSelect,
  cellTitle,
} from '../../../shared/components/ui';
import type { InventorySurface, ViewShape } from '../../../shared/components/ui';
import { formatSelectedCount } from '../../../shared/lib/selectionLabels';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../shared/lib/toolbar';
import type { RowSelection } from '../../../shared/hooks/useRowSelection';
import type { InventoryItem } from '../types';
import { stockPillClass } from '../../../shared/lib/stockLevel';
import { LOW_STOCK_FILTER_OPTIONS } from '../utils/lowStockFilter';

interface InventoryTableProps {
  items: InventoryItem[];
  /**
   * Which of the Inventory page's two surfaces is on screen, and the way to
   * change it.
   *
   * The URL is the source of truth for the value (see `useUrlFilter` in
   * `InventoryPage`); this table only renders the control for it, exactly as it
   * already does for the low-stock filter. The switch used to sit in a row of
   * its own above the card; the Boss asked for it in the table's toolbar, so it
   * now sits in a row of its own ABOVE the toolbar row — the switch decides
   * which surface is showing, so it belongs to the surface.
   */
  surface: InventorySurface;
  onSurfaceChange: (surface: InventorySurface) => void;
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  /**
   * Whether the list is narrowed to items at or below their reorder level, and
   * the way to change it.
   *
   * The URL is the source of truth for the value (see `useUrlFilter` in
   * `InventoryPage`); this table only renders the control for it, exactly as it
   * already does for the search box. It used to be a pill button in a row above
   * this card; the Boss asked for it as a dropdown in the toolbar instead.
   */
  lowStockOnly: boolean;
  onLowStockOnlyChange: (lowStockOnly: boolean) => void;
  /** Re-reads the stock list from the server. */
  onRefresh: () => void;
  /**
   * A refresh is in flight.
   *
   * The rows themselves are the parent's problem — the page dims them from the
   * store's `isLoading`/`isRevalidating`, and this table only has to stop the
   * button from firing a second fetch on top of the first.
   */
  isRefreshing?: boolean;
  readOnly?: boolean;
  showBranch?: boolean;
  onAddItem: () => void;
  onOpenItem: (item: InventoryItem) => void;
  /**
   * Deletes every ticked row. The row's own trash button was removed, so this is
   * the table's only delete path — the one place that can say how many rows it
   * will take with it.
   */
  onDeleteSelected: () => void;
  /** Tick state, owned by the page. See `useRowSelection`. */
  selection: RowSelection;
  /** Which shape this table is currently drawn in. */
  view: ViewShape;
  onViewChange: (view: ViewShape) => void;
  /** Rendered inside the card, below the table — the shared pagination control. */
  footer?: ReactNode;
}

export function InventoryTable({
  items,
  surface,
  onSurfaceChange,
  searchTerm,
  onSearchTermChange,
  lowStockOnly,
  onLowStockOnlyChange,
  onRefresh,
  isRefreshing = false,
  readOnly = false,
  showBranch = false,
  onAddItem,
  onOpenItem,
  onDeleteSelected,
  selection,
  view,
  onViewChange,
  footer,
}: InventoryTableProps) {
  return (
    <Card padding="none" className="overflow-hidden">
      <CardHeader className="mb-0 flex-col gap-3 border-b p-4">
        {/*
          The Stocks/Designs switch, in a row of its own above the toolbar row.
          It used to sit on the page above the card; it moved here because the
          switch decides which of the page's two surfaces is showing, and the
          design repository's toolbar carries the same control — so neither
          surface is ever a screen with no way to the other.
        */}
        <InventorySurfaceSwitch value={surface} onChange={onSurfaceChange} />
        <div className={TOOLBAR_ROW_CLASS}>
          {/*
            The view picker leads the toolbar row — left of the search box — so
            the established order reads view, search, refresh, delete, add, and
            the dark `+` stays rightmost where the toolbar convention wants it.
            Below `sm` this row is a column, so the picker takes its own line
            instead of squeezing the search box.
          */}
          <ViewSelect value={view} onChange={onViewChange} ariaLabel="Stock view" className="max-sm:min-h-11 max-sm:h-11" />
          {/*
            The low-stock filter sits beside the view picker, at the leading
            edge and just left of the search box — the Audit Log's dropdown
            control, moved here from the pill that used to sit in a row above
            this card. Unlabelled on screen (the selected option names the
            dimension), with an `aria-label` for anyone who cannot see that.
          */}
          <Select
            aria-label="Filter by stock level"
            className="w-full sm:w-40 max-sm:h-11"
            value={lowStockOnly ? 'low' : 'all'}
            onChange={(e) => onLowStockOnlyChange(e.target.value === 'low')}
          >
            {LOW_STOCK_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select>
          <SearchInput
            className={`${TOOLBAR_SEARCH_WIDTH_CLASS} max-sm:h-11`}
            value={searchTerm}
            onChange={(e) => onSearchTermChange(e.target.value)}
          />
          {/*
            Re-reads the list. To the LEFT of delete — the rule for every table
            that has one — so the toolbar reads search, refresh, delete, add.
          */}
          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={onRefresh}
            aria-label="Refresh"
            title="Refresh"
            disabled={isRefreshing}
            className="shrink-0 max-sm:h-11 max-sm:min-w-11 max-sm:w-auto max-sm:px-3"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden max-sm:inline">Refresh</span>
          </Button>
          {/*
            Secondary and gray — matching Cancel — so deletion stays available
            without competing with Add Stock. The hover title explains why it is
            disabled before any row is selected; the phone label keeps the action
            identifiable when hover is unavailable.
          */}
          {!readOnly && <Button
            type="button"
            variant="secondary"
            size="icon"
            disabled={selection.count === 0}
            onClick={onDeleteSelected}
            aria-label={selection.count > 0 ? `Delete ${selection.count} selected stock item${selection.count === 1 ? '' : 's'}` : 'Delete selected stock items'}
            title={selection.count === 0 ? 'Tick the rows you want to delete first.' : `Delete ${selection.count} stock item${selection.count === 1 ? '' : 's'}`}
            className="shrink-0 max-sm:h-11 max-sm:min-w-11 max-sm:w-auto max-sm:px-3"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden max-sm:inline">Delete</span>
          </Button>}
          {/*
            The primary add action keeps a compact icon on desktop and adds a
            visible label on touch layouts, where hover titles are unavailable.
            Its accessible name stays explicit at every width.
          */}
          {!readOnly && <Button
            type="button"
            variant="primary"
            size="icon"
            onClick={event => { event.currentTarget.focus({ preventScroll: true }); onAddItem(); }}
            aria-label="Add Stock"
            title="Add Stock"
            id="add-stock-btn"
            className="shrink-0 max-sm:h-11 max-sm:min-w-11 max-sm:w-auto max-sm:px-3"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden max-sm:inline">Add Stock</span>
          </Button>}
        </div>
      </CardHeader>

      <CardContent>
        {/*
          A refresh dims what is already on screen instead of replacing it.

          Before this, the page returned a skeleton in place of the whole card
          whenever `isLoading` was true — and `refresh()` sets exactly that, so
          pressing Refresh threw away the search box, the view picker and the
          toolbar you had just clicked, then rebuilt them. This keeps the card
          and replaces only the row bodies' appearance. `aria-busy` is the
          screen-reader half; the dim is the visual half.
        */}
        <div aria-busy={isRefreshing} className={isRefreshing ? 'opacity-60' : undefined}>
          <TableContainer className="rounded-none border-0 bg-transparent">
            <Table compact>
              <colgroup>
                <col style={{ width: '44px' }} />
                <col style={{ width: '120px' }} />
                <col style={{ width: showBranch ? '200px' : '240px' }} />
                {showBranch && <col style={{ width: '120px' }} />}
                <col style={{ width: '120px' }} />
                <col style={{ width: '100px' }} />
                <col style={{ width: '110px' }} />
              </colgroup>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableSelectHead>
                    {!readOnly && <Checkbox
                      checked={selection.allSelected}
                      indeterminate={selection.isIndeterminate}
                      disabled={items.length === 0}
                      onChange={selection.toggleAll}
                      aria-label="Select all stock items on this page"
                    />}
                  </TableSelectHead>
                  {/* When rows are selected, the label spans the active data columns. */}
                  {selection.count === 0 ? (
                    <>
                      <TableHead>SKU</TableHead>
                      <TableHead>Material Description</TableHead>
                      {showBranch && <TableHead>Branch</TableHead>}
                      <TableHead className="text-center">Category</TableHead>
                      <TableHead className="text-right">Stock</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                    </>
                  ) : (
                    <TableHead colSpan={5 + (showBranch ? 1 : 0)} className="!font-medium">
                      {formatSelectedCount(selection.count)}
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  /*
                   * The pill this level wears — fill, ink and shape in one
                   * string. See `stockPillClass`: yellow below the reorder level,
                   * red at zero, and green when healthy. Every branch is a complete treatment,
                   * so unlike the bare-text helper this one has no `null` case
                   * and the cell carries no fallback colour.
                   */
                  const stockPill = stockPillClass(item);
                  return (
                    <TableRow key={item.id} className="cursor-pointer" onClick={() => onOpenItem(item)}>
                      <TableSelectCell onClick={(event) => event.stopPropagation()}>
                        {!readOnly && <Checkbox
                          checked={selection.has(item.id)}
                          onChange={() => selection.toggle(item.id)}
                          aria-label={`Select ${item.sku}`}
                        />}
                      </TableSelectCell>
                      <TableCell className="text-ink-gray-6" recordLabel="SKU" title={cellTitle('SKU', item.sku)}>{item.sku}</TableCell>
                      <TableCell className="text-ink-gray-8" recordLabel="Material Description" recordPrimary title={cellTitle('Material Description', item.name)}><TableRecordButton onClick={() => onOpenItem(item)}>{item.name}</TableRecordButton></TableCell>
                      {showBranch && <TableCell recordLabel="Branch" title={cellTitle('Branch', item.branchName || '—')}>{item.branchName || '—'}</TableCell>}
                      <TableCell className="text-center" recordLabel="Category" title={cellTitle('Category', item.category)}>{item.category}</TableCell>
                      {/*
                        A pill, matching the POS tile's own corner badge.

                        A bare figure in a right-aligned numeric column is hard
                        to find — the eye tracks the decimal points, and stock is
                        the one column here printed as a whole number with nothing
                        to anchor it. The pill gives it an edge to sit against.
                        It is drawn at the cell's own type size and weight, so it
                        reads as the row's number with a shape behind it rather
                        than as a chip that was pasted in.
                      */}
                      <TableCell className="record-summary text-right" recordLabel="Stock" title={cellTitle('Stock', item.stock)}>
                        <span className={stockPill}>{item.stock}</span>
                      </TableCell>
                      <TableCell
                        className="text-right tabular-nums text-ink-gray-8"
                        recordLabel="Price" title={cellTitle('Price', `₱${item.price.toFixed(2)}`)}
                      >
                        ₱{item.price.toFixed(2)}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {items.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={6 + (showBranch ? 1 : 0)} className="whitespace-normal py-14 text-center">
                      <EmptyState title="No stock items found" />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </div>
      </CardContent>

      {/*
        No "Displaying N of M items" line and no sync claim any more. Every other
        list table ends in the pagination band alone, and the pager already
        reports "(N total)" — the second count on a second row was the odd one
        out, and "cloud sync active" said nothing a user could act on.
      */}
      {footer ? <div className="border-t px-4 py-3">{footer}</div> : null}
    </Card>
  );
}
