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
  };
  render(
    <POSCatalog
      inventory={[item('i1', 'T-shirt'), item('i2', 'Banners')]}
      filteredProducts={[item('i1', 'T-shirt')]}
      categories={[ALL_CATEGORIES, 'T-shirt', 'Banners']}
      searchTerm=""
      activeCategory={ALL_CATEGORIES}
      currencySymbol="₱"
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
