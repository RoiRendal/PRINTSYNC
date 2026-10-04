import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
function Harness({ orders }: { orders: Order[] }) {
  const selection = useRowSelection(orders.map((entry) => entry.id));
  return (
    <OrdersTable
      orders={orders}
      searchTerm=""
      onSearchTermChange={vi.fn()}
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

    for (const phase of PHASES) {
      // The phase appears once per row: the Work Phase cell's own text node.
      expect(screen.getByText(phase).className).not.toMatch(HUE);
    }
  });
});
