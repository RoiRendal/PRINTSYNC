import { ShoppingBag } from '../../../../shared/components/ui/icons';
import type { InventoryItem } from '../../../inventory/types';
import { stockFigureClass } from '../../../inventory/utils/stockLevel';
import { CardContent, CardHeader, SearchInput, SegmentedControl, Select, SurfaceCard, Skeleton } from '../../../../shared/components/ui';
import { EmptyState } from '../../../../shared/components/feedback/EmptyState';
import { cn } from '../../../../shared/lib/cn';
import { ALL_CATEGORIES } from '../../hooks/useFilteredProducts';
import type { PosMode } from '../../hooks/usePOSCart';

import type { RefObject } from 'react';

/**
 * The tiles' track, named once so the loading form and the real grid cannot
 * drift into different column counts — a placeholder built from its own copy
 * of the breakpoints loads into a different grid the moment either one moves.
 */
const CATALOG_GRID_CLASS = 'grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5';

/** How many placeholder tiles the loading form shows — roughly one screenful. */
const CATALOG_SKELETON_COUNT = 10;

interface POSCatalogProps {
  inventory: InventoryItem[];
  filteredProducts: InventoryItem[];
  categories: string[];
  searchTerm: string;
  activeCategory: string;
  currencySymbol: string;
  /**
   * `true` while the till's first read of the catalogue is still in flight.
   *
   * With no products yet on screen the grid shows its loading form rather than
   * the "no items" empty state — a search that found nothing is a real answer,
   * a catalogue that has not arrived yet is not. Once products are on screen
   * this is ignored: a background refresh never blanks them.
   */
  isLoading?: boolean;
  /**
   * Which mode the till is ringing up in, and the way to change it.
   *
   * The switch used to sit in the page's top bar; the Boss asked for it in the
   * catalog's toolbar — the till's own list — in a row of its own above the
   * category filter and search box. The page still owns the value (and resets
   * the basket when it moves), exactly as before.
   */
  posMode: PosMode;
  onSelectMode: (mode: PosMode) => void;
  searchRef?: RefObject<HTMLInputElement | null>;
  onSearchChange: (value: string) => void;
  onCategoryChange: (category: string) => void;
  onAddToCart: (product: InventoryItem) => void;
}

export function POSCatalog({
  filteredProducts,
  categories,
  searchTerm,
  activeCategory,
  currencySymbol,
  posMode,
  onSelectMode,
  searchRef,
  onSearchChange,
  onCategoryChange,
  onAddToCart,
  isLoading = false,
}: POSCatalogProps) {
  /** The catalogue has not arrived yet, and nothing on screen is standing in for it. */
  const showSkeletons = isLoading && filteredProducts.length === 0;
  /*
   * ONE panel, not two — ERPNext's `.items-selector` is a single card whose
   * header carries the search and the item-group filter and whose body is the
   * item grid. It used to be a floating search card and then a loose grid
   * beneath it, which read as two surfaces and let the scroll live on the page
   * instead of on the list.
   *
   * Fixed-height from `xl` up: the header keeps its natural height and the grid
   * takes what is left and scrolls. Below `xl` the panels stack, so both keep
   * their natural height (`shrink-0`) and the page-level container scrolls.
   */
  return (
    <SurfaceCard padding="none" className="flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden xl:shrink">
      <CardHeader className="mb-0 shrink-0 flex-col gap-3 border-b border-[var(--color-outline-gray-1)] p-3">
        {/*
          The Retail/Custom switch, in a row of its own above the category
          filter and search box. It used to sit in the page's top bar; the Boss
          asked for it in this toolbar, so the mode is chosen beside the list it
          changes what gets rung up. Two stacked rows here, so the header is a
          column at every breakpoint — `lg:flex-row` on the header itself would
          put the switch beside the controls.
        */}
        <SegmentedControl
          aria-label="Order mode"
          size="sm"
          value={posMode}
          onChange={onSelectMode}
          // The header is a column, so the track would otherwise stretch across
          // the whole panel with the two pills bunched at one end.
          className="self-start"
          options={[
            { value: 'retail', label: 'Retail' },
            { value: 'custom', label: 'Custom' },
          ]}
        />

        {/*
          The narrowing row: the category filter LEADS — left of the search box
          — the position every other list filter now holds (the tables'
          toolbars, the Audit Log). It is the Audit Log's dropdown control,
          replacing the row of category pills that used to scroll horizontally
          here: one control instead of a strip, and no category is unreachable
          because the strip ran out of width. Unlabelled on screen (the
          selected option names the dimension), with an `aria-label` for anyone
          who cannot see that.
        */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <Select
            aria-label="Filter by category"
            className="w-full lg:w-44"
            value={activeCategory}
            onChange={(e) => onCategoryChange(e.target.value)}
          >
            {categories.map((cat) => (
              /*
                The sentinel is the first option but reads as words here —
                "All categories", not a bare "All" — so the dropdown still names
                what it is filtering, the idiom the Audit Log's "All Actions"
                established. Its VALUE is unchanged: the page seeds the filter
                with it and `useFilteredProducts` clears on it.
              */
              <option key={cat} value={cat}>{cat === ALL_CATEGORIES ? 'All categories' : cat}</option>
            ))}
          </Select>

          {/*
            Deliberately NOT the list toolbar's `TOOLBAR_SEARCH_WIDTH_CLASS`.

            The list tables give their search box one fixed 20rem because a list
            toolbar is a row of controls with room to spare. This is a till side
            panel: the field shares its row with the category dropdown, and at
            20rem the pair would be pushed to the edge on a normal till screen.
            The width steps with the panel instead (`lg:w-56`, `xl:w-64`) because
            the panel itself is the constraint here, not the toolbar convention.
          */}
          <SearchInput
            ref={searchRef}
            aria-label="Search catalog"
            value={searchTerm}
            onChange={(e) => onSearchChange(e.target.value)}
            autoFocus
            className="lg:w-56 xl:w-64"
          />
        </div>
      </CardHeader>

      {/*
        The grid is the catalog's scroll owner, so the search box and the
        category dropdown stay put while the tiles move — the two controls you
        reach for most were the two that used to leave the screen first.
      */}
      <CardContent className="scrollbar-thin p-3 xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
      {showSkeletons ? (
        /*
          The loading form: the tile's own silhouette (image box, name line,
          price line) on the grid's shared track, so the panel keeps its shape
          while the catalogue is fetched and the real tiles land in place. It
          is announced as a status region rather than left as anonymous bars.
        */
        <div className={CATALOG_GRID_CLASS} role="status" aria-busy="true" aria-label="Loading catalog items">
          {Array.from({ length: CATALOG_SKELETON_COUNT }, (_, index) => (
            <div key={index} className="flex flex-col rounded-[var(--radius-card)] border p-2">
              <Skeleton className="mb-2 h-28 w-full rounded-[0.65rem] xl:h-32" />
              <Skeleton className="h-3 w-3/4" />
              <Skeleton className="mt-2 h-3 w-1/3" />
            </div>
          ))}
        </div>
      ) : (
      <div className={CATALOG_GRID_CLASS}>
        {filteredProducts.map(product => (
          <button
            key={product.id}
            type="button"
            onClick={() => onAddToCart(product)}
            disabled={product.stock <= 0}
            className={cn(
              'group flex cursor-pointer flex-col rounded-[var(--radius-card)] border p-2 text-left hover:border-[var(--color-outline-gray-5)]',
              product.stock <= 0 && 'cursor-not-allowed opacity-50 grayscale',
            )}
          >
            <div className="relative mb-2 flex h-28 items-center justify-center overflow-hidden rounded-[0.65rem] border bg-[var(--color-surface-gray-2)] dark:bg-[var(--color-surface-gray-2)] xl:h-32">
              {product.imageUrl ? (
                <img src={product.imageUrl} alt={product.name} className="h-full w-full object-cover" />
              ) : (
                <div className="flex flex-col items-center text-ink-gray-6 group-hover:text-surface-gray-10 dark:group-hover:text-app-accent-soft">
                  <ShoppingBag className="h-9 w-9 stroke-1" aria-hidden="true" />
                  <span className="mt-1 text-3xs">No image</span>
                </div>
              )}
              {/*
                A solid, borderless pill, not the bare number it replaced. A bare
                figure over the tile's photo is unreadable whenever the image is a
                similar colour — exactly the case that matters (a dark product
                shot, a coloured stock figure). The fill is the raised-surface
                token, so it is opaque in both themes and hides the image
                underneath; the text keeps its threshold tone — red at zero, the
                warning tone below the reorder level — so the cue survives. No
                `border-*` class: the one outline the change asked to drop is the
                pill's own.
              */}
              <span
                className={cn(
                  'absolute right-1.5 top-1.5 rounded-full bg-[var(--color-surface-elevation-1)] px-2 py-0.5 tabular-nums text-2xs font-regular',
                  stockFigureClass(product) ?? 'text-ink-gray-6',
                )}
              >
                {product.stock}
              </span>
            </div>
            <h3 className="truncate text-xs font-semibold text-ink-gray-8 xl:text-xs">{product.name}</h3>
            {/*
              Three cues: image, name, price. The `+` glyph is gone — the whole
              tile is already the button, so the plus was a second affordance
              pointing at the first one. ERPNext's tile carries no add control
              either.
            */}
            {/*
              The unit rides on the price, the way ERPNext prints it — the figure
              and what it buys are one fact, so they read as one line. The unit
              is part of the item, not of this tile, so it is set on the product
              and not here.
            */}
            <p className="mt-2 tabular-nums text-2xs font-medium text-ink-gray-8 xl:text-xs">
              {currencySymbol}{product.price.toFixed(2)}
              <span className="font-medium text-ink-gray-6"> / {product.uom}</span>
            </p>
          </button>
        ))}
        {filteredProducts.length === 0 && (
          <div className="col-span-full py-12">
            <EmptyState title="No catalog items found" message="Adjust the search or category filter to find printable stock." />
          </div>
        )}
      </div>
      )}
      </CardContent>
    </SurfaceCard>
  );
}
