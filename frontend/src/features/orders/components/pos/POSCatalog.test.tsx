import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { POSCatalog } from './POSCatalog';
import { ALL_CATEGORIES } from '../../hooks/useFilteredProducts';
import type { InventoryItem } from '../../../inventory/types';

/*
 * The catalog's category filter, pinned at the component level.
 *
 * The filter used to be a row of pill buttons that scrolled horizontally in
 * this panel's header; the Boss asked for it as a dropdown, like the Audit
 * Log's, and it moved to the leading edge of the header beside the search box.
 * These tests pin what the dropdown is handed and what it reports back — the
 * page owns the state (as it always did), so the contract that matters is the
 * options in and the chosen value out.
 *
 * The view picker and the two shapes it chooses between are pinned here too.
 * The picker is the shared `ViewSelect` at the head of the filter row, and the
 * list shape must keep the picker's contract — a click still adds to the cart,
 * an item with no stock is still refused — because a shape that lost either
 * would still render and still look plausible.
 */

function item(id: string, category: string): InventoryItem {
  return {
    id,
    sku: `SKU-${id}`,
    name: `${id} material`,
    category,
    stock: 20,
    reorderLevel: 5,
    price: 250,
    costPrice: 120,
    uom: 'pc',
    imageUrl: null,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  };
}

/** Stands in for `POSPage`, which owns the category state exactly as before. */
function renderCatalog(props: Partial<React.ComponentProps<typeof POSCatalog>> = {}) {
  const handlers = {
    onSearchChange: vi.fn(),
    onCategoryChange: vi.fn(),
    onAddToCart: vi.fn(),
    onSelectMode: vi.fn(),
    onViewChange: vi.fn(),
  };
  render(
    <POSCatalog
      inventory={[item('i1', 'T-shirt'), item('i2', 'Banners')]}
      filteredProducts={[item('i1', 'T-shirt')]}
      categories={[ALL_CATEGORIES, 'T-shirt', 'Banners']}
      searchTerm=""
      activeCategory={ALL_CATEGORIES}
      currencySymbol="₱"
      posMode="retail"
      view="image"
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

const categoryFilter = () => screen.getByRole('combobox', { name: 'Filter by category' });

/*
 * The tiles fill the panel they sit in.
 *
 * jsdom does not lay out, so the height itself is proven in the browser pass —
 * what is pinned here is the contract that produces it, because every part of it
 * is a class that looks harmless to delete:
 *
 *   - `auto-rows-fr` on the grid, or the rows keep their content height and the
 *     panel shows dead space under the last row (measured: ~560px at a
 *     3200×1800 viewport, which is a 1080-tall window at 60% zoom);
 *   - `min-h-full` on the grid, or the rows have nothing to share when the
 *     catalogue is shorter than the panel;
 *   - `flex-1` on the photo box, or the spare height lands under the price
 *     instead of in the picture, and the tile grows a gap rather than a photo.
 *
 * The tile also has a ceiling. Without it a shop with three items on a tall
 * screen gets three 1500px tiles, because equal rows divide the panel by the
 * number of rows and three is a very small number.
 */
describe('POSCatalog — the tiles fill the panel', () => {
  const grid = () => screen.getByRole('button', { name: /material/i }).parentElement!;
  const photoBox = () => screen.getByRole('button', { name: /material/i }).firstElementChild!;

  it('gives the rows the panel\u2019s height instead of their own', () => {
    renderCatalog();
    expect(grid().className).toContain('auto-rows-fr');
    expect(grid().className).toContain('min-h-full');
  });

  it('puts the spare height in the photo, not under the price', () => {
    renderCatalog();
    expect(photoBox().className).toContain('flex-1');
    /* A fixed height here would defeat `flex-1`: the box would stop growing. */
    expect(photoBox().className).toContain('min-h-[7rem]');
    expect(photoBox().className).not.toMatch(/\bh-28\b/);
  });

  it('caps how far one row can stretch', () => {
    renderCatalog();
    expect(screen.getByRole('button', { name: /material/i }).className).toContain('max-h-[26rem]');
  });

  it('keeps the loading form on the same track and the same silhouette', () => {
    const { unmount } = render(
      <POSCatalog
        inventory={[]}
        filteredProducts={[]}
        categories={[ALL_CATEGORIES]}
        searchTerm=""
        activeCategory={ALL_CATEGORIES}
        currencySymbol="\u20b1"
        posMode="retail"
        view="image"
        isLoading
        onSearchChange={vi.fn()}
        onCategoryChange={vi.fn()}
        onAddToCart={vi.fn()}
        onSelectMode={vi.fn()}
        onViewChange={vi.fn()}
      />,
    );
    const placeholderGrid = screen.getByRole('status', { name: 'Loading catalog items' });
    expect(placeholderGrid.className).toContain('auto-rows-fr');
    expect(placeholderGrid.className).toContain('min-h-full');
    unmount();
    cleanup();
  });
});

describe('POSCatalog — the category dropdown', () => {
  it('lists every category the page passed, the sentinel first and worded', () => {
    renderCatalog();
    const options = Array.from(categoryFilter().querySelectorAll('option')).map((option) => option.textContent);
    expect(options).toEqual(['All categories', 'T-shirt', 'Banners']);
  });

  it('shows the active category as selected', () => {
    renderCatalog({ activeCategory: 'Banners' });
    expect(categoryFilter()).toHaveValue('Banners');
  });

  it('hands the chosen category back to the page', () => {
    const handlers = renderCatalog();
    fireEvent.change(categoryFilter(), { target: { value: 'T-shirt' } });
    expect(handlers.onCategoryChange).toHaveBeenCalledWith('T-shirt');
  });

  it('reports the sentinel — not a bare string — when "All categories" is chosen', () => {
    const handlers = renderCatalog({ activeCategory: 'T-shirt' });
    fireEvent.change(categoryFilter(), { target: { value: ALL_CATEGORIES } });
    expect(handlers.onCategoryChange).toHaveBeenCalledWith(ALL_CATEGORIES);
  });

  it('keeps the pill strip out of the filter row — the view trigger is its only button', () => {
    renderCatalog();
    // The strip was a row of pill buttons in the header; a leftover one would
    // read as a second, conflicting way to filter the same list. The row now
    // carries exactly one button — the view picker's trigger — so a surviving
    // pill would be a second one and this fails.
    const row = categoryFilter().parentElement;
    const buttons = Array.from(row?.querySelectorAll('button') ?? []);
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAttribute('aria-label', 'Catalog view');
  });
});

/*
 * The Retail/Custom switch, and where it sits.
 *
 * It used to be in the page's top bar. The Boss asked for it in the catalog's
 * toolbar — the till's own list — in a row of its own above the category filter
 * and search box. Both halves are pinned here because either can be lost without
 * anything failing: a switch that still works but sits beside the filter row, or
 * one in the right place wired to nothing.
 */
describe('POSCatalog — the order mode switch', () => {
  it('renders both modes, marking the page\u2019s current one', () => {
    renderCatalog({ posMode: 'custom' });

    const radios = screen.getAllByRole('radio');
    expect(radios.map((radio) => radio.textContent)).toEqual(['Retail', 'Custom']);
    expect(screen.getByRole('radio', { name: 'Custom' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Retail' })).toHaveAttribute('aria-checked', 'false');
  });

  it('hands the chosen mode back to the page', () => {
    const handlers = renderCatalog();
    fireEvent.click(screen.getByRole('radio', { name: 'Custom' }));
    expect(handlers.onSelectMode).toHaveBeenCalledWith('custom');
  });

  it('sits in a row of its own, above the filter row', () => {
    renderCatalog();

    const group = screen.getByRole('radiogroup', { name: 'Order mode' });
    // The category dropdown's parent is the row it shares with the search box.
    const filterRow = categoryFilter().parentElement;

    // Both are children of the header, the switch first: stacked, not side by
    // side. Asserted on DOM order because jsdom applies no stylesheet.
    expect(group.parentElement).toBe(filterRow?.parentElement);
    expect(group.nextElementSibling).toBe(filterRow);
  });
});

/*
 * The loading form.
 *
 * The till reads its whole catalogue when the page opens, so the grid can be
 * empty for a moment before that read lands. The failure this pins is the
 * panel claiming "No catalog items found" during that window — an answer about
 * the cashier's search that is really an answer about a request still in
 * flight. The empty state itself must survive: a search that genuinely matches
 * nothing is a real result and still needs saying.
 */
describe('POSCatalog — the loading form', () => {
  it('shows placeholder tiles, not the empty state, while the catalogue is still arriving', () => {
    renderCatalog({ isLoading: true, filteredProducts: [] });

    const status = screen.getByRole('status', { name: 'Loading catalog items' });
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('No catalog items found')).not.toBeInTheDocument();
  });

  it('keeps the tiles on screen when a refresh runs behind them', () => {
    // A background refresh must never blank a catalogue the cashier is selling
    // from — the skeleton is for the first read only.
    renderCatalog({
      isLoading: true,
      filteredProducts: [item('i1', 'T-shirt')],
    });

    expect(screen.getByText('i1 material')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading catalog items' })).not.toBeInTheDocument();
  });

  it('still shows the empty state when nothing is loading and nothing matches', () => {
    renderCatalog({ filteredProducts: [] });

    expect(screen.getByText('No catalog items found')).toBeInTheDocument();
  });
});

/*
 * The view picker, and where it sits.
 *
 * The Boss's standing call is dropdowns, never switchers, so the shapes are
 * chosen through the shared `ViewSelect` — the same control the stock list
 * and the design repository use — and it leads the filter row the way it
 * leads theirs. Both halves are pinned because either can be lost without
 * anything failing: a picker that still works but sits beside the mode
 * switch, or one in the right place wired to nothing.
 */
describe('POSCatalog — the view picker', () => {
  const viewTrigger = () => screen.getByRole('button', { name: 'Catalog view' });

  it('leads the filter row, left of the category dropdown', () => {
    renderCatalog();

    // Both live in the row the category dropdown shares with the search box,
    // the picker first. Asserted on DOM order because jsdom applies no
    // stylesheet, so layout is not observable here.
    const row = categoryFilter().parentElement;
    expect(viewTrigger().parentElement).toBe(row);
    expect(row?.firstElementChild).toBe(viewTrigger());
  });

  it('shows the tiles as the current shape by default', () => {
    renderCatalog({ view: 'image' });
    expect(viewTrigger()).toHaveTextContent('Image View');
  });

  it('shows the rows as the current shape when the page is in the list', () => {
    renderCatalog({ view: 'list' });
    expect(viewTrigger()).toHaveTextContent('List View');
  });

  it('offers the shared two views, in reading order, and hands the choice back to the page', () => {
    const handlers = renderCatalog();

    fireEvent.click(viewTrigger());
    expect(screen.getAllByRole('menuitemradio').map((option) => option.textContent)).toEqual(['List View', 'Image View']);

    fireEvent.click(screen.getByRole('menuitemradio', { name: 'List View' }));
    expect(handlers.onViewChange).toHaveBeenCalledWith('list');
  });
});

/*
 * The list shape.
 *
 * A row is the tile's contract at row scale: the whole row is the button, so
 * the picker behaves the same in either shape and a cashier never has to
 * learn a second way to add an item. What is pinned here is exactly that —
 * the shape must not quietly become a display-only list — plus the row
 * renderer's own signature, so the grid cannot stand in for the rows and
 * still pass: a row carries no picture at all, so the tile's "No image"
 * caption cannot appear in one.
 */
describe('POSCatalog — the list shape', () => {
  /** A row is a button whose name carries the item's own heading. */
  const row = (name: string | RegExp) => screen.getByRole('button', { name });

  /** A row carries no picture, so the tile's caption cannot appear — proof the row renderer drew. */
  const expectRowShape = () => {
    expect(screen.queryByText('No image')).not.toBeInTheDocument();
  };

  it('carries no picture in a row, though the grid still shows one', () => {
    const photo = { ...item('i1', 'T-shirt'), imageUrl: 'https://example.test/i1.png' };

    renderCatalog({ view: 'list', filteredProducts: [photo] });
    // The Boss's call: a row is words and figures only.
    expect(screen.queryByRole('img')).not.toBeInTheDocument();

    // Control: the same item DOES carry its picture on a tile, so the
    // assertion above is about the shape, not about a fixture with no image.
    cleanup();
    renderCatalog({ view: 'image', filteredProducts: [photo] });
    expect(screen.getByRole('img')).toBeInTheDocument();
  });

  it('adds to the cart when a row is clicked', () => {
    const handlers = renderCatalog({ view: 'list' });

    expectRowShape();
    fireEvent.click(row(/i1 material/));
    expect(handlers.onAddToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'i1' }));
  });

  it('still refuses an item with no stock', () => {
    renderCatalog({ view: 'list', filteredProducts: [{ ...item('i1', 'T-shirt'), stock: 0 }] });

    expectRowShape();
    expect(row(/i1 material/)).toBeDisabled();
  });

  it('still says so when the filter matches nothing', () => {
    renderCatalog({ view: 'list', filteredProducts: [] });

    expect(screen.getByText('No catalog items found')).toBeInTheDocument();
  });

  it('shows placeholder rows, not the empty state, while the catalogue is still arriving', () => {
    renderCatalog({ view: 'list', isLoading: true, filteredProducts: [] });

    // The same status region the grid's loading form announces — the wait is
    // the panel's, not the shape's.
    expect(screen.getByRole('status', { name: 'Loading catalog items' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('No catalog items found')).not.toBeInTheDocument();
  });
});
