import type { ReactNode } from 'react';
import { Plus, RefreshCw, Trash2 } from '../../../shared/components/ui/icons';
import { EmptyState } from '../../../shared/components/feedback/EmptyState';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  ImageGrid,
  ImageGridCard,
  TableRecordButton,
  SearchInput,
  Select,
  StatusLabel,
  InventorySurfaceSwitch,
  ViewSelect,
} from '../../../shared/components/ui';
import type { InventorySurface, ViewShape } from '../../../shared/components/ui';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../shared/lib/toolbar';
import { thumbnailUrl } from '../../../shared/lib/thumbnail';
import type { RowSelection } from '../../../shared/hooks/useRowSelection';
import type { InventoryItem } from '../types';
import { LOW_STOCK_FILTER_OPTIONS } from '../utils/lowStockFilter';
import { stockFigureClass } from '../../../shared/lib/stockLevel';

interface InventoryImageGridProps {
  items: InventoryItem[];
  /**
   * Which of the Inventory page's two surfaces is on screen, and the way to
   * change it — the same props, from the same page state, the table shape
   * takes, so switching views cannot silently drop the surface or leave the
   * gallery without the way to the design repository.
   */
  surface: InventorySurface;
  onSurfaceChange: (surface: InventorySurface) => void;
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  /**
   * Whether the list is narrowed to items at or below their reorder level, and
   * the way to change it — the same props, from the same page state, the table
   * shape takes, so switching views cannot silently drop the filter.
   */
  lowStockOnly: boolean;
  onLowStockOnlyChange: (lowStockOnly: boolean) => void;
  onRefresh: () => void;
  /** See `InventoryTable` — the page dims the rows; this only guards the button. */
  isRefreshing?: boolean;
  readOnly?: boolean;
  onAddItem: () => void;
  onOpenItem: (item: InventoryItem) => void;
  onDeleteSelected: () => void;
  selection: RowSelection;
  /** Which shape this gallery is currently drawn in. */
  view: ViewShape;
  onViewChange: (view: ViewShape) => void;
  footer?: ReactNode;
}

/**
 * Up to two initials for a stock item with no photo — "Bond Paper" becomes BP.
 *
 * Empty when the name has no usable characters, which leaves the tile as its
 * plain fill rather than inventing a letter. A card whose name is not ASCII gets
 * a blank tile instead of a mangled one, and the name is still legible directly
 * beneath it.
 */
export function stockInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter((part) => part.length > 0)
    .map((part) => part[0]!)
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

/**
 * The stock list drawn as a gallery — the Image View of `InventoryTable`.
 *
 * The two are the same surface in two shapes, and they are deliberately built
 * from the same parts: `ImageGrid` for the track, the shared card, and the same
 * checkbox / toolbar / delete rules the table follows. A staff member switching
 * views should recognise the screen, not learn a second one.
 *
 * The toolbar is kept because it is the only way to search, refresh or add from
 * this view — a gallery without it would be a read-only wall of pictures. The
 * header is the table's header, one row and no count: both shapes name the same
 * controls in the same order, so only the body changes between them.
 */
export function InventoryImageGrid({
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
  onAddItem,
  onOpenItem,
  onDeleteSelected,
  selection,
  view,
  onViewChange,
  footer,
}: InventoryImageGridProps) {
  return (
    <Card padding="none" className="overflow-hidden">
      <CardHeader className="mb-0 flex-col gap-3 border-b p-4">
        {/*
          Two stacked rows, matching the table shape exactly: the Stocks/Designs
          switch in a row of its own above the toolbar row. The header the
          gallery used to open with — a count line — is gone; the switch keeps
          the two shapes of this surface reading as the same screen, and each
          one still carries the way to the other surface.
        */}
        <InventorySurfaceSwitch value={surface} onChange={onSurfaceChange} />
        {/*
          The same order the table's toolbar uses — search, refresh, delete,
          add — because it is the same row of controls and the delete square is
          only findable if it stays where the table put it.
        */}
        <div className={TOOLBAR_ROW_CLASS}>
          {/* Leading edge of the toolbar row, left of the search box — the same
              position the table puts it in, so the two shapes read alike. */}
          <ViewSelect value={view} onChange={onViewChange} ariaLabel="Stock view" className="max-sm:min-h-11 max-sm:h-11" />
          {/* The low-stock filter, in the same position the table puts it: the
              Audit Log's dropdown control, moved here from the pill that used to
              sit in a row above this card. */}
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
          {!readOnly && <Button
            type="button"
            variant="secondary"
            size="icon"
            disabled={selection.count === 0}
            onClick={onDeleteSelected}
            aria-label={selection.count > 0 ? `Delete ${selection.count} selected stock item${selection.count === 1 ? '' : 's'}` : 'Delete selected stock items'}
            title={selection.count === 0 ? 'Tick the cards you want to delete first.' : `Delete ${selection.count} stock item${selection.count === 1 ? '' : 's'}`}
            className="shrink-0 max-sm:h-11 max-sm:min-w-11 max-sm:w-auto max-sm:px-3"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden max-sm:inline">Delete</span>
          </Button>}
          {!readOnly && <Button
            type="button"
            variant="primary"
            size="icon"
            onClick={event => { event.currentTarget.focus({ preventScroll: true }); onAddItem(); }}
            aria-label="Add Stock"
            title="Add Stock"
            className="shrink-0 max-sm:h-11 max-sm:min-w-11 max-sm:w-auto max-sm:px-3"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden max-sm:inline">Add Stock</span>
          </Button>}
        </div>
      </CardHeader>

      <CardContent className="p-4">
        {/* See `InventoryTable` for why a refresh dims rather than replaces. */}
        <div aria-busy={isRefreshing} className={isRefreshing ? 'opacity-60' : undefined}>
          {items.length > 0 ? (
            <ImageGrid>
              {items.map((item) => {
                /*
                 * The alert colour for this level, or `null` when the figure is
                 * healthy. See `stockFigureClass`: out of stock is red, merely low
                 * is the warning tone.
                 */
                const stockAlert = stockFigureClass(item);
                return (
                  <ImageGridCard
                    key={item.id}
                    /*
                      The card draws a ~215px box, so it asks Storage for a 400px
                      copy rather than the original — measured at 21.8 MP across
                      these 15 tiles before, with sources up to 2000×3000. The
                      stored object is untouched; only the URL differs, so this
                      applies to photos uploaded before it existed too.
                    */
                    imageUrl={thumbnailUrl(item.imageUrl)}
                    imageAlt={item.name}
                    fallbackLabel={stockInitials(item.name)}
                    leading={
                      /*
                       * The checkbox replaces the design repo's category badge in
                       * this corner. A card cannot carry both: the badge is
                       * decorative, and the box is the only way to reach the bulk
                       * delete, so the box wins the corner.
                       *
                       * `onClick` needs stopping because the whole card opens the
                       * edit form — without it, ticking a card would also open it.
                       */
                      !readOnly && <span onClick={(event) => event.stopPropagation()}>
                        <Checkbox
                          checked={selection.has(item.id)}
                          onChange={() => selection.toggle(item.id)}
                          aria-label={`Select ${item.sku}`}
                        />
                      </span>
                    }
                  >
                    <div
                      className="cursor-pointer"
                      onClick={() => onOpenItem(item)}
                      title={item.name}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="wrap-anywhere text-sm font-semibold text-ink-gray-8"><TableRecordButton onClick={() => onOpenItem(item)}>{item.name}</TableRecordButton></h3>
                          <p className="mt-1 truncate text-2xs text-ink-gray-6">{item.sku}</p>
                      </div>
                      <StatusLabel tone="gray" className="shrink-0 text-2xs">{item.category}</StatusLabel>
                    </div>
                    {/*
                      Stock and price on one line, the stock figure carrying the
                      same alert colour the table's own cell uses — both read it
                      from `stockFigureClass`. Nothing here is a button: the card
                      is the target, exactly as a row is.
                    */}
                    <div className="flex items-baseline justify-between gap-2 border-t border-[var(--color-outline-gray-1)] pt-2">
                      <span className={`text-2xs font-medium tabular-nums ${stockAlert ?? 'text-ink-gray-8'}`}>
                        {item.stock} in stock
                      </span>
                      <span className="text-2xs tabular-nums text-ink-gray-6">
                        ₱{item.price.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </ImageGridCard>
              );
            })}
          </ImageGrid>
        ) : (
          <div className="rounded-[var(--radius-card)] border border-dashed py-20">
            <EmptyState
              title="No stock items found"
              message="Try adjusting your search or add a new stock item."
              className="gap-3"
            />
          </div>
        )}
        </div>
      </CardContent>

      {footer ? <div className="border-t px-4 py-3">{footer}</div> : null}
    </Card>
  );
}
