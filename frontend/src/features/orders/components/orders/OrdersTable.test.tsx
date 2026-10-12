import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { OrdersTable } from './OrdersTable';
import { useRowSelection } from '../../../../shared/hooks/useRowSelection';
import { makeOrder } from '../../../../test/fixtures';
import type { Order, OrderStatus } from '../../types';

/*
 * Regression cover for "a work phase carries no colour".
 *
 * The manager's professor reported the phases were colour-coded — green for
 * Ready / Completed / Delivered, orange for Pending — and asked for the hues to
 * go, on the grounds that the words already say which phase a job is in. The
 * status-to-colour helper was deleted, so nothing can colour a phase by
 * accident; this test is the guard against someone writing one back in by hand.
 *
 * A colourless failure would be invisible in review: a green "Delivered" looks
 * perfectly reasonable on its own.
 */

// The table reads the currency symbol from branding context.
vi.mock('../../../../app/providers/BusinessBrandingProvider', () => ({
  useBusinessBranding: () => ({ currencySymbol: '₱' }),
}));

const PHASES: OrderStatus[] = [
  'Pending',
  'In Production',
  'Designing',
  'Ready for Pickup',
  'Delivered',
  'Completed',
];

/** Any Tailwind hue utility, or one of the tinted `--app-tint-<hue>` fills. */
const HUE = /green|red|orange|purple|amber|violet|yellow/;

/** Stands in for the page, which owns the tick state — as `OrdersPage` does. */
function Harness({
  orders,
  onStatusFilterChange = vi.fn(),
  onUnpaidOnlyChange = vi.fn(),
}: {
  orders: Order[];
  onStatusFilterChange?: (value: OrderStatus | 'All') => void;
  onUnpaidOnlyChange?: (unpaidOnly: boolean) => void;
}) {
  const selection = useRowSelection(orders.map((entry) => entry.id));
  return (
    <OrdersTable
      orders={orders}
      searchTerm=""
      onSearchTermChange={vi.fn()}
      statusFilter="All"
      onStatusFilterChange={onStatusFilterChange}
      unpaidOnly={false}
      onUnpaidOnlyChange={onUnpaidOnlyChange}
      onSelectOrder={vi.fn()}
      onNewOrder={vi.fn()}
      onRefresh={vi.fn()}
      onDeleteSelected={vi.fn()}
      selection={selection}
      pendingOrderIds={new Set<string>()}
    />
  );
}

describe('OrdersTable — the work phase carries no colour', () => {
  it('renders every phase as plain uncoloured text', () => {
    render(<Harness orders={PHASES.map((phase) => makeOrder({ id: `ORD-${phase}`, status: phase }))} />);

    /*
      Scoped to the table's rows. The status dropdown in the toolbar carries
      the same words as its options, so a whole-document query would find the
      phases twice — once as a row's own text and once as a native `<option>`
      the stylesheet never reaches. The row's cell is what is being pinned.
    */
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    for (const [index, phase] of PHASES.entries()) {
      // The phase appears once per row: the Work Phase cell's own text node.
      expect(within(rows[index + 1]!).getByText(phase).className).not.toMatch(HUE);
    }
  });
});

/*
 * The filter dropdowns, pinned at the component level.
 *
 * The page tests prove the URL and the store are kept in step; these prove the
 * toolbar's dropdowns are actually wired to the page's callbacks — a control
 * that renders but reports nothing would pass every page test above it.
 */
describe('OrdersTable — the filter dropdowns report the choice', () => {
  it('hands the chosen status and payment filter back to the page', () => {
    const onStatusFilterChange = vi.fn();
    const onUnpaidOnlyChange = vi.fn();
    render(
      <Harness
        orders={[]}
        onStatusFilterChange={onStatusFilterChange}
        onUnpaidOnlyChange={onUnpaidOnlyChange}
      />,
    );

    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by status' }), { target: { value: 'Designing' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by payment' }), { target: { value: 'unpaid' } });

    expect(onStatusFilterChange).toHaveBeenCalledWith('Designing');
    expect(onUnpaidOnlyChange).toHaveBeenCalledWith(true);
  });

  it('reports the payment filter as off when "All orders" is chosen', () => {
    const onUnpaidOnlyChange = vi.fn();
    render(<Harness orders={[]} onUnpaidOnlyChange={onUnpaidOnlyChange} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by payment' }), { target: { value: 'all' } });

    expect(onUnpaidOnlyChange).toHaveBeenCalledWith(false);
  });
});
