import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { InventoryTable } from './InventoryTable';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import type { ViewShape } from '../../../shared/components/ui';
import type { InventoryItem } from '../types';

/*
 * The table's selection contract, pinned at the component level.
 *
 * The design being verified: a table has exactly **one** delete control, it lives
 * beside the search box rather than in every row, and it acts on whatever is
 * ticked. These tests exist because the failure mode is silent — a leftover
 * per-row delete would look perfectly fine and would quietly delete a single row
 * while the header button says "Delete (3)".
 */

function item(id: string, sku: string, overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id,
    sku,
    name: `${sku} material`,
    category: 'T-shirt',
    stock: 20,
    reorderLevel: 5,
    price: 250,
    costPrice: 120,
    uom: 'pc',
    imageUrl: null,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...overrides,
  };
}

const ITEMS = [item('i1', 'SKU-1'), item('i2', 'SKU-2'), item('i3', 'SKU-3')];

/**
 * Stands in for the page: it owns the selection, exactly as `InventoryPage` does,
 * and records what the delete control hands back.
 */
function Harness({
  items = ITEMS,
  onEditItem = vi.fn(),
  onLowStockOnlyChange = vi.fn(),
  onViewChange = vi.fn(),
  onSurfaceChange = vi.fn(),
  surface = 'inventory',
}: {
  items?: InventoryItem[];
  onEditItem?: (item: InventoryItem) => void;
  onLowStockOnlyChange?: (lowStockOnly: boolean) => void;
  onViewChange?: (view: ViewShape) => void;
  onSurfaceChange?: (surface: 'inventory' | 'designs') => void;
  surface?: 'inventory' | 'designs';
}) {
  const selection = useRowSelection(items.map((entry) => entry.id));
  const [requested, setRequested] = useState('');

  return (
    <>
      <InventoryTable
        items={items}
        surface={surface}
        onSurfaceChange={onSurfaceChange}
        searchTerm=""
        onRefresh={vi.fn()}
        onSearchTermChange={vi.fn()}
        lowStockOnly={false}
        onLowStockOnlyChange={onLowStockOnlyChange}
        onAddItem={vi.fn()}
        onEditItem={onEditItem}
        onDeleteSelected={() => setRequested([...selection.selectedIds].join(','))}
        selection={selection}
        view="list"
        onViewChange={onViewChange}
      />
      <output data-testid="delete-request">{requested}</output>
    </>
  );
}

const deleteButton = () => screen.getByRole('button', { name: /delete/i });

describe('InventoryTable — one delete control, beside the search box', () => {
  it('renders exactly one delete button for the whole table', () => {
    render(<Harness />);
    expect(screen.getAllByRole('button', { name: /delete/i })).toHaveLength(1);
  });

  it('opens the edit modal when a row is clicked and carries no per-row button', () => {
    const onEditItem = vi.fn();
    render(<Harness onEditItem={onEditItem} />);
    // Row 0 is the header, so the data rows start at 1.
    const dataRows = screen.getAllByRole('row').slice(1);
    expect(dataRows).toHaveLength(ITEMS.length);
    // The edit affordance is now the whole row; no button lives inside it.
    for (const row of dataRows) {
      expect(within(row).queryAllByRole('button')).toHaveLength(0);
    }
    // Clicking a row opens the edit modal for that exact item.
    fireEvent.click(dataRows[0]);
    expect(onEditItem).toHaveBeenCalledTimes(1);
    expect(onEditItem).toHaveBeenCalledWith(ITEMS[0]);
  });

  it('keeps the delete button visible but disabled until a row is ticked', () => {
    render(<Harness />);
    expect(deleteButton()).toBeDisabled();
    // Icon-only button: the "Delete" label lives in the aria-label, not in any
    // visible text node — `toHaveAccessibleName` is the test that matches the
    // contract the screen reader reads.
    expect(deleteButton()).toHaveAccessibleName(/delete/i);
  });
});

describe('InventoryTable — ticking rows', () => {
  it('gives every row a box, plus one in the header', () => {
    render(<Harness />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(ITEMS.length + 1);
    // With nothing ticked the normal column labels are shown.
    expect(screen.getByRole('columnheader', { name: 'SKU' })).toBeInTheDocument();
  });

  it('collapses the whole header to the "# item(s) selected" message when a row is ticked', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select SKU-2' }));

    // Every column label disappears; only the message is left in the header
    // (ERPNext item-list behaviour). The button no longer carries the count.
    expect(screen.queryByRole('columnheader', { name: 'SKU' })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '1 item selected' })).toBeInTheDocument();
    expect(deleteButton()).toBeEnabled();
    expect(deleteButton()).toHaveAccessibleName('Delete 1 selected stock item');
  });

  it('reports the full count as the only header cell once every row is ticked', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('checkbox', { name: /select all stock items/i }));

    for (const entry of ITEMS) {
      expect(screen.getByRole('checkbox', { name: `Select ${entry.sku}` })).toBeChecked();
    }
    expect(screen.queryByRole('columnheader', { name: 'SKU' })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '3 items selected' })).toBeInTheDocument();
    expect(deleteButton()).toHaveAccessibleName('Delete 3 selected stock items');
  });

  it('reports the header box as neither fully ticked nor empty on a partial selection', () => {
    render(<Harness />);
    const headerBox = screen.getByRole('checkbox', { name: /select all stock items/i });
    expect(headerBox).not.toBeChecked();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select SKU-1' }));
    // `indeterminate` is a DOM property, not an attribute — this is the state the
    // user actually sees, so assert the property itself.
    expect((headerBox as HTMLInputElement).indeterminate).toBe(true);
  });

  it('unticking the header box clears the whole selection', () => {
    render(<Harness />);
    const headerBox = screen.getByRole('checkbox', { name: /select all stock items/i });

    fireEvent.click(headerBox);
    fireEvent.click(headerBox);

    expect(deleteButton()).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Select SKU-1' })).not.toBeChecked();
  });
});

describe('InventoryTable — what the delete button hands to the page', () => {
  it('hands over only the ticked rows', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select SKU-1' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select SKU-3' }));
    fireEvent.click(deleteButton());

    expect(screen.getByTestId('delete-request')).toHaveTextContent('i1,i3');
  });

  it('disables the header box, and offers no ticks, when the table is empty', () => {
    render(<Harness items={[]} />);
    expect(screen.getByRole('checkbox', { name: /select all stock items/i })).toBeDisabled();
    expect(deleteButton()).toBeDisabled();
  });
});

/*
 * The toolbar row, and where the view picker sits in it.
 *
 * The order is the convention every list page follows — view, search, refresh,
 * delete, add — and it is the kind of thing that survives review while being
 * wrong: the controls all still work in any order, so nothing fails. What breaks
 * is the muscle memory, and the delete square is only findable if it stays where
 * the other tables put it.
 *
 * Asserted on DOM order rather than geometry, because jsdom applies no
 * stylesheet and every `getBoundingClientRect()` here is zeroes.
 */
describe('InventoryTable — the toolbar row', () => {
  /** The labels of the toolbar's direct children, left to right. */
  function toolbarOrder(): string[] {
    const search = screen.getByPlaceholderText('Search...');
    const row = search.parentElement;
    if (!row) throw new Error('the search box has no toolbar row');
    return Array.from(row.children).map((child) => {
      if (child.tagName === 'INPUT') return 'search';
      if (child.tagName === 'BUTTON') return child.getAttribute('aria-label') ?? 'button';
      // A dropdown is its own control, not a wrapper around one: its accessible
      // name sits on the `<select>` itself.
      if (child.tagName === 'SELECT') return child.getAttribute('aria-label') ?? 'select';
      const inner = child.querySelector('button');
      return inner?.getAttribute('aria-label') ?? child.tagName;
    });
  }

  it('leads with the view picker, then the filter, search, refresh, delete, add', () => {
    render(<Harness />);
    const order = toolbarOrder();
    expect(order).toHaveLength(6);
    expect(order[0]).toBe('Stock view');
    expect(order[1]).toBe('Filter by stock level');
    expect(order[2]).toBe('search');
    expect(order[3]).toBe('Refresh');
    expect(order[4]).toMatch(/^Delete/);
    expect(order[5]).toBe('Add Stock');
  });

  it('puts the view picker to the LEFT of the search box', () => {
    render(<Harness />);
    const order = toolbarOrder();
    expect(order.indexOf('Stock view')).toBeLessThan(order.indexOf('search'));
  });

  it('keeps the primary add control last', () => {
    render(<Harness />);
    const order = toolbarOrder();
    expect(order[order.length - 1]).toBe('Add Stock');
  });

  it('hands the chosen view back to the page', () => {
    const onViewChange = vi.fn();
    render(<Harness onViewChange={onViewChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Stock view' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Image View' }));

    expect(onViewChange).toHaveBeenCalledWith('image');
  });

  /*
    The low-stock dropdown, pinned at the component level.
   *
   * The page tests prove the URL and the store are kept in step; this proves the
   * toolbar's dropdown is actually wired to the page's callback — a control
   * that renders but reports nothing would pass every page test above it.
   */
  it('hands the low-stock choice back to the page', () => {
    const onLowStockOnlyChange = vi.fn();
    render(<Harness onLowStockOnlyChange={onLowStockOnlyChange} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by stock level' }), { target: { value: 'low' } });

    expect(onLowStockOnlyChange).toHaveBeenCalledWith(true);
  });

  it('shows the current view on the trigger', () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Stock view' })).toHaveTextContent('List View');
  });
});

/*
 * The Stocks/Designs switch, and where it sits.
 *
 * It used to be a row of its own on the page, above the card. The Boss asked
 * for it in the table's toolbar — in its own row there, above the search /
 * refresh / delete / add row. Both halves are pinned here because either one
 * can be lost without anything failing: a switch that still works but sits
 * beside the toolbar row, or one in the right place wired to nothing.
 */
describe('InventoryTable — the surface switch', () => {
  it('renders both surfaces, marking the one on screen', () => {
    render(<Harness surface="designs" />);

    const radios = screen.getAllByRole('radio');
    expect(radios.map((radio) => radio.textContent)).toEqual(['Stocks', 'Designs']);
    expect(screen.getByRole('radio', { name: 'Designs' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Stocks' })).toHaveAttribute('aria-checked', 'false');
  });

  it('hands the chosen surface back to the page', () => {
    const onSurfaceChange = vi.fn();
    render(<Harness onSurfaceChange={onSurfaceChange} />);

    fireEvent.click(screen.getByRole('radio', { name: 'Designs' }));

    expect(onSurfaceChange).toHaveBeenCalledWith('designs');
  });

  it('sits in a row of its own, above the toolbar row', () => {
    render(<Harness />);

    const group = screen.getByRole('radiogroup', { name: 'Inventory view' });
    // The search box's parent is the toolbar row — the same row the refresh,
    // delete and add squares share.
    const toolbarRow = screen.getByPlaceholderText('Search...').parentElement;

    // Both are children of the header, the switch first: stacked, not side by
    // side. Asserted on DOM order because jsdom applies no stylesheet.
    expect(group.parentElement).toBe(toolbarRow?.parentElement);
    expect(group.nextElementSibling).toBe(toolbarRow);
  });
});

/*
 * The stock figure's colour and shape.
 *
 * Red is reserved for "there is none left"; an item that is merely at or below
 * its reorder level wears amber. Both come from `stockPillClass`, so this pins
 * the table's own rendering of the rule — the rule itself is covered by
 * `stockLevel.test.ts`.
 *
 * ⚠ The table draws a PILL now (2026-10-08), not the bare text it used to. Ask
 * the manager's question when changing this: a figure you can see from across
 * the room, or a number that quietly changes colour where nobody notices.
 */
describe('InventoryTable — the stock figure treatment', () => {
  /** The figure inside the cell the table titles "Stock: N". */
  function stockFigure(stock: number): HTMLElement {
    const cell = screen.getByTitle(`Stock: ${stock}`);
    const figure = cell.querySelector('span');
    if (!figure) throw new Error('the stock cell has no figure in it');
    return figure;
  }

  it('draws every level as a pill, the healthy one included', () => {
    render(
      <Harness
        items={[
          item('i1', 'SKU-1', { stock: 20, reorderLevel: 5 }),
          item('i2', 'SKU-2', { stock: 5, reorderLevel: 5 }),
          item('i3', 'SKU-3', { stock: 0, reorderLevel: 5 }),
        ]}
      />,
    );
    for (const stock of [20, 5, 0]) {
      expect(stockFigure(stock).className).toContain('rounded-[var(--radius-pill)]');
    }
  });

  it('leaves a healthy figure in ink on the raised surface', () => {
    render(<Harness items={[item('i1', 'SKU-1', { stock: 20, reorderLevel: 5 })]} />);
    const figure = stockFigure(20).className;
    expect(figure).toContain('text-ink-gray-8');
    // ⚠ Not the row's own background — on the row the pill would vanish.
    expect(figure).toContain('bg-[var(--color-surface-elevation-1)]');
  });

  it('fills a figure at or below the reorder level with amber', () => {
    render(<Harness items={[item('i1', 'SKU-1', { stock: 5, reorderLevel: 5 })]} />);
    const figure = stockFigure(5).className;
    expect(figure).toContain('bg-app-low-stock');
    // Dark ink on the amber. Amber TYPE is what the manager rejected earlier.
    expect(figure).toContain('text-app-low-stock-ink');
    expect(figure).not.toContain('bg-red-600');
  });

  it('marks an out-of-stock figure as a filled red pill', () => {
    render(<Harness items={[item('i1', 'SKU-1', { stock: 0, reorderLevel: 5 })]} />);
    const figure = stockFigure(0).className;
    expect(figure).toContain('bg-red-600');
    expect(figure).toContain('text-white');
  });
});
