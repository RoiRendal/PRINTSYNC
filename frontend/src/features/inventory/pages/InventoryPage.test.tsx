import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import InventoryPage from './InventoryPage';
import type { InventoryItem } from '../types';

// Store mocked so the test proves the page's URL wiring without a backend.
const h = vi.hoisted(() => {
  const setFilters = vi.fn();
  /**
   * Mutable store state, so a test can put the page into its loading or
   * refreshing condition without a server. `state` is what the mocked hook
   * returns; tests reassign its fields and re-render.
   */
  const state: {
    items: { id: string }[];
    isLoading: boolean;
    error: string | null;
    refresh: ReturnType<typeof vi.fn>;
  } = { items: [], isLoading: false, error: null, refresh: vi.fn() };
  return { setFilters, state };
});

vi.mock('../../../app/stores/useInventoryStore', () => ({
  useInventory: () => ({
    items: h.state.items,
    total: 0,
    page: 1,
    limit: 20,
    isLoading: h.state.isLoading,
    error: h.state.error,
    refresh: h.state.refresh,
    goToPage: vi.fn(),
    addItem: vi.fn(),
    updateItem: vi.fn(),
    deleteItem: vi.fn(),
    setFilters: h.setFilters,
  }),
}));

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <InventoryPage />
    </MemoryRouter>,
  );
}

/** Put the mocked store back to a clean, loaded, idle state. */
function resetStore() {
  h.state.items = [];
  h.state.isLoading = false;
  h.state.error = null;
  h.state.refresh = vi.fn();
}

/**
 * A row with every field the page actually reads.
 *
 * The filter hook lower-cases `name`, `sku` and `id`, so a stub of `{ id }`
 * reaches it as `undefined.toLowerCase()` — the stub has to be a real item or
 * the test fails for a reason that has nothing to do with what it asserts.
 */
function stockItem(id: string): InventoryItem {
  return {
    id,
    sku: `SKU-${id}`,
    name: `${id} material`,
    category: 'T-shirt',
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

beforeEach(resetStore);

/*
 * The low-stock filter is a dropdown in the table's toolbar (the Audit Log's
 * control, moved up from the pill that used to sit above the card). What is
 * pinned here is unchanged: the URL is the source of truth and the store is
 * driven from it.
 */
describe('InventoryPage — URL lowStock filter', () => {
  const stockLevelFilter = () => screen.getByRole('combobox', { name: 'Filter by stock level' });

  it('seeds the server-side low-stock filter from the URL on arrival', () => {
    h.setFilters.mockClear();
    renderAt('/inventory?lowStock=1');
    expect(h.setFilters).toHaveBeenCalledWith({ lowStock: 1 });
  });

  it('shows the low-stock option as selected when the URL asks for it', () => {
    renderAt('/inventory?lowStock=1');
    expect(stockLevelFilter()).toHaveValue('low');
  });

  it('toggles low stock on and off, driving the store each time', () => {
    h.setFilters.mockClear();
    renderAt('/inventory');

    fireEvent.change(stockLevelFilter(), { target: { value: 'low' } });
    expect(h.setFilters).toHaveBeenLastCalledWith({ lowStock: 1 });

    fireEvent.change(stockLevelFilter(), { target: { value: 'all' } });
    expect(h.setFilters).toHaveBeenLastCalledWith({});
  });

  it('renders the low-stock filter in the inventory view', () => {
    renderAt('/inventory');
    expect(stockLevelFilter()).toBeInTheDocument();
  });
});

/*
 * The SURFACE — stock list vs design repository.
 *
 * This is in the URL because nothing downstream of it is shareable otherwise:
 * the design repo's own `?designView=list` is meaningless unless the surface
 * that reads it is the one on screen. Before this moved out of `useState`, a
 * refresh from the repository dropped you back on the stock list.
 */
describe('InventoryPage — surface in the URL', () => {
  const stockLevelFilter = () => screen.queryByRole('combobox', { name: 'Filter by stock level' });

  it('opens the stock list by default', () => {
    renderAt('/inventory');
    expect(stockLevelFilter()).toBeInTheDocument();
  });

  it('opens the design repository when the URL asks for it', () => {
    renderAt('/inventory?surface=designs');
    expect(stockLevelFilter()).toBeNull();
    expect(screen.getByRole('button', { name: 'Design view' })).toBeInTheDocument();
  });

  it('falls back to the stock list for a value it does not recognise', () => {
    renderAt('/inventory?surface=artwork');
    expect(stockLevelFilter()).toBeInTheDocument();
  });

  it('the two surfaces read their own view param and ignore the other', () => {
    // A stock view param must not confuse the repository, and vice versa: each
    // surface owns its own control, named for the surface it belongs to.
    renderAt('/inventory?surface=designs&stockView=image');
    expect(screen.getByRole('button', { name: 'Design view' })).toHaveTextContent('Image View');
    expect(screen.queryByRole('button', { name: 'Stock view' })).toBeNull();
  });
});

/*
 * The stock view picker, pinned at the page level.
 *
 * These assertions are about WHERE the choice is kept — the URL — not about how
 * the gallery looks. The URL is the part a refresh, a Back press and a shared
 * link all depend on, and it is the part that silently breaks: a picker wired to
 * `useState` passes every visual review and loses the choice on reload.
 *
 * The control itself is scaffolding and is replaced in P5 by the ERPNext-style
 * dropdown; these tests name the buttons by their label so that swap changes the
 * implementation under them rather than the expectations.
 */
describe('InventoryPage — stock view in the URL', () => {
  const trigger = () => screen.getByRole('button', { name: 'Stock view' });

  it('shows the list view as current by default', () => {
    renderAt('/inventory');
    expect(trigger()).toHaveTextContent('List View');
  });

  it('is a menu button, not a pair of pressed buttons', () => {
    renderAt('/inventory');
    expect(trigger()).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows the image view as current when the URL asks for it', () => {
    renderAt('/inventory?stockView=image');
    expect(trigger()).toHaveTextContent('Image View');
  });

  it('falls back to the list for a value it does not recognise', () => {
    renderAt('/inventory?stockView=gallery');
    expect(trigger()).toHaveTextContent('List View');
  });

  it('the menu lists both views, in order, marking the current one', () => {
    renderAt('/inventory');
    fireEvent.click(trigger());
    const options = screen.getAllByRole('menuitemradio');
    expect(options.map((option) => option.textContent)).toEqual(['List View', 'Image View']);
    expect(options[0]).toHaveAttribute('aria-checked', 'true');
    expect(options[1]).toHaveAttribute('aria-checked', 'false');
  });

  it('choosing the other view makes it current and closes the menu', () => {
    renderAt('/inventory');
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Image View' }));
    expect(trigger()).toHaveTextContent('Image View');
    expect(screen.queryByRole('menuitemradio')).toBeNull();
  });
});

/*
 * A refresh must not throw away the screen.
 *
 * The reported bug: pressing Refresh on the stock table blanked the whole
 * content area — low-stock chip, search box, view picker, pager and all — and
 * rebuilt it once the fetch settled. The cause was the page's loading guard
 * testing `isLoading`, which `refresh()` also sets, and returning a bare
 * skeleton in place of the entire page.
 *
 * These tests pin the distinction the fix rests on: `isLoading` with nothing to
 * show is a FIRST LOAD and still gets the skeleton; `isLoading` with rows on
 * screen is a REFRESH and must keep everything the user was looking at.
 */
describe('InventoryPage — a refresh keeps the screen', () => {
  const stockLevelFilter = () => screen.queryByRole('combobox', { name: 'Filter by stock level' });

  it('shows the skeleton when there is nothing to show yet', () => {
    h.state.isLoading = true;
    h.state.items = [];
    renderAt('/inventory');
    expect(stockLevelFilter()).toBeNull();
  });

  it('keeps the toolbar, the filter and the rows while refreshing', () => {
    h.state.isLoading = true;
    h.state.items = [stockItem('i1'), stockItem('i2')];
    renderAt('/inventory');

    // The controls that used to be destroyed by the skeleton are still here...
    expect(screen.getByRole('button', { name: 'Stock view' })).toBeInTheDocument();
    expect(stockLevelFilter()).not.toBeNull();
    expect(screen.getByLabelText('Refresh')).toBeInTheDocument();

    // ...the stale rows are deliberately still on offer...
    expect(screen.getAllByRole('row').length).toBeGreaterThan(1);

    // ...and the busy state is reported by dimming, not by replacement.
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('marks the rows busy and disables Refresh so a second fetch cannot stack', () => {
    h.state.isLoading = true;
    h.state.items = [stockItem('i1')];
    renderAt('/inventory');

    expect(screen.getByLabelText('Refresh')).toBeDisabled();
    const busy = document.querySelector('[aria-busy="true"]');
    expect(busy).not.toBeNull();
    expect(busy).toHaveClass('opacity-60');
  });

  it('dims nothing and enables Refresh once the fetch has settled', () => {
    h.state.isLoading = false;
    h.state.items = [stockItem('i1')];
    renderAt('/inventory');

    expect(screen.getByLabelText('Refresh')).toBeEnabled();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('still offers Refresh as the retry when there are no rows to dim', () => {
    // With an empty list the error state is the only thing worth showing, so it
    // takes the content area — but its Retry must reach the store's refresh.
    h.state.error = 'Inventory unavailable.';
    h.state.items = [];
    renderAt('/inventory');

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(h.state.refresh).toHaveBeenCalled();
  });
});
