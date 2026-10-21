import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

const categoryFilter = () => screen.getByRole('combobox', { name: 'Filter by category' });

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

  it('renders no pill buttons where the scrolling strip used to be', () => {
    renderCatalog();
    // The strip was a row of pill buttons in the header; a leftover one would
    // read as a second, conflicting way to filter the same list.
    const header = categoryFilter().closest('div');
    expect(header?.querySelectorAll('button')).toHaveLength(0);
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
