import { ShoppingBag } from '../../../../shared/components/ui/icons';
import type { InventoryItem } from '../../../inventory/types';
import { stockFigureClass } from '../../../../shared/lib/stockLevel';
import { CardContent, CardHeader, SearchInput, SegmentedControl, Select, SurfaceCard, Skeleton, ViewSelect } from '../../../../shared/components/ui';
import type { ViewShape } from '../../../../shared/components/ui';
import { EmptyState } from '../../../../shared/components/feedback/EmptyState';
import { cn } from '../../../../shared/lib/cn';
import { ALL_CATEGORIES } from '../../hooks/useFilteredProducts';
import type { PosMode } from '../../hooks/usePOSCart';

import type { RefObject } from 'react';

/**
 * The tiles' track, named once so the loading form and the real grid cannot
 * drift into different column counts — a placeholder built from its own copy
 * of the breakpoints loads into a different grid the moment either one moves.
 *
 * `auto-rows-fr` is what stops the panel from showing dead space. The till fills
 * whatever height the shell leaves it, but a tile is a fixed height, so a
 * catalogue that fits the panel leaves the rest of the panel empty — measured at
 * a 3200×1800 viewport (a 1080-tall window at 60% zoom): the panel is 1680px and
 * the grid is still 1018px, i.e. ~560px of nothing under the last row. The till
 * looked "stretched" when zoomed out, and that was why.
 *
 * Equal rows plus `min-h-full` on the grid make the rows share the panel's
 * height instead, so the grid is never shorter than the space it sits in and
 * never shorter than its own content. Because the panel is viewport-sized and
 * the tiles now scale with it, the till renders at the same physical size at
 * 100% and at 60% — which is the whole point.
 *
 * The extra height goes into each tile's PHOTO (`flex-1` on the image box), not
 * into the gaps, so a taller panel means bigger product shots rather than more
 * air between the same ones.
 */
const CATALOG_GRID_CLASS = 'grid auto-rows-fr grid-cols-2 gap-3 min-h-full lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5';

/** How many placeholder tiles the loading form shows — roughly one screenful. */
const CATALOG_SKELETON_COUNT = 10;

/** What both shapes are handed: the items on offer, the money, and the click. */
interface CatalogShapeProps {
  products: InventoryItem[];
  currencySymbol: string;
  onAddToCart: (product: InventoryItem) => void;
}

/**
 * Both shapes answer a filter that matched nothing with the same words.
 *
 * One copy, because the sentence is a contract the cashier reads the same way
 * whichever shape they are standing in — two copies is how the two drift.
 */
function CatalogEmptyState({ className }: { className?: string }) {
  return (
    <div className={cn('py-12', className)}>
      <EmptyState title="No catalog items found" message="Adjust the search or category filter to find printable stock." />
    </div>
  );
}

/**
 * The loading form of the tile grid — the tile's own silhouette on the grid's
 * shared track, so the panel keeps its shape while the catalogue is fetched
 * and the real tiles land in place. Announced as a status region rather than
 * left as anonymous bars.
 */
function CatalogTilesSkeleton() {
  return (
    <div className={CATALOG_GRID_CLASS} role="status" aria-busy="true" aria-label="Loading catalog items">
      {Array.from({ length: CATALOG_SKELETON_COUNT }, (_, index) => (
        <div key={index} className="flex max-h-[26rem] flex-col rounded-[var(--radius-card)] border p-2">
          {/* Mirrors the real tile exactly: the photo box is the part that
              grows (`flex-1` above the same floor), the two text bars sit at
              the bottom, and the tile carries the same ceiling. A placeholder
              that kept a fixed `h-28` here would sit in a stretched row with
              the slack under it, and the real tiles would land elsewhere. */}
          <Skeleton className="mb-2 min-h-[7rem] w-full flex-1 rounded-[0.65rem] xl:min-h-[8rem]" />
          <Skeleton className="h-3 w-3/4" />
          <Skeleton className="mt-2 h-3 w-1/3" />
        </div>
      ))}
    </div>
  );
}

/**
 * The loading form of the row list — the row's own silhouette, because a wait
 * draws the shape of what is coming: tile placeholders standing in for rows
 * would load into a different list than the one about to arrive. The bars are
 * the row's own parts and nothing else — no thumbnail block, because a row
 * carries no picture, and a placeholder that reserved one would make the list
 * jump when the real rows landed. Same status region and same name as the
 * grid's, so the announcement does not depend on which shape was picked.
 */
function CatalogRowsSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading catalog items" className="flex flex-col divide-y divide-[var(--color-outline-gray-1)]">
      {Array.from({ length: CATALOG_SKELETON_COUNT }, (_, index) => (
        <div key={index} className="flex items-center gap-3 px-2 py-1.5">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="ml-auto h-4 w-8 shrink-0" />
          <Skeleton className="h-4 w-16 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/**
 * The catalogue as tiles — the shape the till has always opened on.
 *
 * Three cues per item: image, name, price. The whole tile is the button, so a
 * click adds to the cart and an item with no stock is refused.
 */
function CatalogTiles({ products, currencySymbol, onAddToCart }: CatalogShapeProps) {
  return (
    <div className={CATALOG_GRID_CLASS}>
      {products.map(product => (
        <button
          key={product.id}
          type="button"
          onClick={() => onAddToCart(product)}
          disabled={product.stock <= 0}
          className={cn(
            /* The ceiling on how far a row may stretch. With a normal catalogue
               the rows are ~300px and this never binds; it exists for the shop
               that has three items and a tall screen, where equal rows would
               otherwise make each tile 1500px tall. The floor is the row's own
               content, so a tile is never shorter than it has always been. */
            'group flex max-h-[26rem] cursor-pointer flex-col rounded-[var(--radius-card)] border p-2 text-left hover:border-[var(--color-outline-gray-5)]',
            product.stock <= 0 && 'cursor-not-allowed opacity-50 grayscale',
          )}
        >
          {/*
            `flex-1` is where the row's spare height goes — the photo grows and
            the name and price stay put at the bottom. `min-h-[7rem]` (8rem at
            xl) is the old fixed `h-28` / `h-32` kept as a FLOOR, so a tile is
            never shorter than it has always been.
          */}
          <div className="relative mb-2 flex min-h-[7rem] flex-1 items-center justify-center overflow-hidden rounded-[0.65rem] border bg-[var(--color-surface-gray-2)] dark:bg-[var(--color-surface-gray-2)] xl:min-h-[8rem]">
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
      {products.length === 0 && <CatalogEmptyState className="col-span-full" />}
    </div>
  );
}

/**
 * The catalogue as rows — the List View of the tile grid.
 *
 * A row is the same affordance as a tile, one line of it: the whole row is
 * the button, so a click still adds to the cart and an item with no stock is
 * still refused, and the name keeps the heading the tiles give it. What the
 * shape trades is the picture — a row carries none, the Boss's call — for
 * density: words and figures only, and more of the shelf on screen at once,
 * which is what a cashier scanning for a material wants.
 *
 * It is deliberately NOT the shared `Table`. This is a picker, not a
 * management list: there is nothing to tick and nothing to act on in bulk,
 * and a `<tr>` cannot carry the button semantics a keyboard user needs to
 * add an item. The hover and the one-line clip follow the tables anyway.
 */
function CatalogRows({ products, currencySymbol, onAddToCart }: CatalogShapeProps) {
  return (
    <div className="flex flex-col divide-y divide-[var(--color-outline-gray-1)]">
      {products.map((product) => (
        <button
          key={product.id}
          type="button"
          onClick={() => onAddToCart(product)}
          disabled={product.stock <= 0}
          className={cn(
            'flex w-full cursor-pointer items-center gap-3 px-2 py-1.5 text-left hover:bg-[var(--color-surface-gray-2)]',
            product.stock <= 0 && 'cursor-not-allowed opacity-50 grayscale',
          )}
        >
          <h3 className="min-w-0 flex-1 truncate text-xs font-semibold text-ink-gray-8">{product.name}</h3>
          {/*
            The tile's corner badge, inline — same pill and same tones, red at
            zero and the warning tone below the reorder level, so the cue a
            cashier reads off the tiles is the cue the rows give.
          */}
          <span
            className={cn(
              'shrink-0 rounded-full bg-[var(--color-surface-elevation-1)] px-2 py-0.5 tabular-nums text-2xs font-regular',
              stockFigureClass(product) ?? 'text-ink-gray-6',
            )}
          >
            {product.stock}
          </span>
          {/*
            The unit rides on the price, the way the tile prints it — the
            figure and what it buys are one fact, so they read as one line.
          */}
          <p className="w-24 shrink-0 text-right tabular-nums text-2xs font-medium text-ink-gray-8 xl:text-xs">
            {currencySymbol}{product.price.toFixed(2)}
            <span className="font-medium text-ink-gray-6"> / {product.uom}</span>
          </p>
        </button>
      ))}
      {products.length === 0 && <CatalogEmptyState />}
    </div>
  );
}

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
  /**
   * Which shape the catalogue is drawn in, and the way to change it.
   *
   * The two shapes are the app's shared view vocabulary — `image` is the tile
   * grid this panel has always been, `list` is the dense row picker — so the
   * control is the shared `ViewSelect` every other surface uses, in the same
   * leading position at the head of the filter row. The page owns the value,
   * exactly as it owns the mode and the category; this component only renders
   * the picker and the shape it names.
   */
  view: ViewShape;
  onViewChange: (view: ViewShape) => void;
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
  view,
  onViewChange,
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
          {/*
            The view picker leads the row — left of the category dropdown and
            the search box — the position every other surface gives it (the
            stock list, the design repository), so the established order reads
            view, filter, search. It is the shared `ViewSelect`, so the two
            shapes carry the app's one vocabulary and the trigger names the
            current one; the chevron is what marks it as a control that opens.

            No `useRefocusOnChange` here, unlike those two surfaces: switching
            shape swaps this panel's BODY only, so the trigger the dropdown
            returns focus to is still mounted. That hook exists for toolbars
            that are rebuilt whole when the shape changes.
          */}
          <ViewSelect value={view} onChange={onViewChange} ariaLabel="Catalog view" />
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
        The shape on screen is the catalog's scroll owner, so the search box,
        the category dropdown and the view picker stay put while the items move
        — the controls you reach for most were the ones that used to leave the
        screen first.
      */}
      <CardContent className="scrollbar-thin p-3 xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
        {/*
          One shape at a time, and the loading form matches the one that is
          coming: a wait draws the silhouette of what is about to land, so
          tiles never stand in for rows or the other way round.
        */}
        {showSkeletons ? (
          view === 'list' ? <CatalogRowsSkeleton /> : <CatalogTilesSkeleton />
        ) : view === 'list' ? (
          <CatalogRows products={filteredProducts} currencySymbol={currencySymbol} onAddToCart={onAddToCart} />
        ) : (
          <CatalogTiles products={filteredProducts} currencySymbol={currencySymbol} onAddToCart={onAddToCart} />
        )}
      </CardContent>
    </SurfaceCard>
  );
}
