import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { OrderDetailModal } from './OrderDetailModal';
import type { Order } from '../../types';

/*
 * Regression cover for the phase gate on "Edit Order".
 *
 * The manager's professor reported the button was still clickable once a job
 * had left Pending: the shop floor works to the printed ticket, so an edit from
 * here would leave the record and the floor disagreeing about the same job.
 * Only a Pending order may be edited, so these tests pin BOTH ends of the
 * boundary — the one phase that is editable, and the first that is not — rather
 * than trusting the single case that happened to be reported.
 */

vi.mock('../../../../app/stores/useInventoryStore', () => ({
  useInventory: () => ({ items: [] }),
}));

vi.mock('../../../../app/stores/useDesignStore', () => ({
  useDesigns: () => ({ designs: [] }),
}));

vi.mock('../../../../app/providers/BusinessBrandingProvider', () => ({
  useBusinessBranding: () => ({ currencySymbol: '₱' }),
}));

/*
 * Plain functions rather than `vi.fn()`: the runner is configured with
 * `restoreMocks`, which resets every mock before each test — including the ones
 * a `vi.mock` factory returns — and a `list` that resolved to `undefined` would
 * make the modal's own `.then` throw.
 */
vi.mock('../../api/orderPaymentsApi', () => ({
  orderPaymentsApi: {
    list: () => Promise.resolve([]),
    create: () => Promise.resolve({}),
  },
}));

function makeOrder(status: Order['status']): Order {
  return {
    id: 'ORD-0001',
    customer: 'Pinoy Builders Cooperative',
    item: 'Premium Cotton T-shirt (Black)',
    lineItems: [{ name: 'Premium Cotton T-shirt (Black)', quantity: 2, unitPrice: 250 }],
    quantity: 2,
    status,
    date: '2026-10-01',
    updatedAt: '2026-10-01T00:00:00.000Z',
    amount: 500,
    totalPaid: 0,
    balanceDue: 500,
    notes: '',
    isCustom: true,
  };
}

async function renderModal(status: Order['status']) {
  const onEditOrder = vi.fn();
  const view = render(
    <OrderDetailModal
      order={makeOrder(status)}
      onClose={vi.fn()}
      onEditOrder={onEditOrder}
      onAdvancePhase={vi.fn()}
      onRefreshOrder={vi.fn()}
    />,
  );
  /*
   * Let the payment fetch settle inside the test. The modal resolves a promise
   * in an effect and then sets state; if the test finishes first, React reports
   * that update as un-acted. The empty-history line is the settled state.
   */
  await screen.findByText('No payments recorded yet.');
  // `unmount` is handed back for the tests that render more than once; the
  // global cleanup only covers the last render of a test.
  return { onEditOrder, unmount: view.unmount };
}

/** Every phase the app can show, in the order the production board runs them. */
const PHASES: Order['status'][] = [
  'Pending',
  'In Production',
  'Designing',
  'Ready for Pickup',
  'Delivered',
  'Completed',
];

/** Any Tailwind hue utility, or one of the tinted `--app-tint-<hue>` fills. */
const HUE = /green|red|orange|purple|amber|violet|yellow/;

describe('OrderDetailModal — the Edit Order phase gate', () => {
  it('leaves Edit Order available while the order is still Pending', async () => {
    await renderModal('Pending');
    expect(screen.getByRole('button', { name: 'Edit Order' })).toBeEnabled();
  });

  it.each<Order['status']>(['In Production', 'Designing', 'Ready for Pickup', 'Delivered', 'Completed'])(
    'locks Edit Order once the order is %s',
    async (status) => {
      await renderModal(status);
      const edit = screen.getByRole('button', { name: 'Edit Order' });
      expect(edit).toBeDisabled();
      // The reason is stated on the title, which is the place the list tables'
      // delete control already puts it for a button that cannot be pressed.
      expect(edit).toHaveAttribute('title', expect.stringContaining('Only Pending orders can be edited'));
    },
  );

  it('does not open the till when the locked button is clicked', async () => {
    const { onEditOrder } = await renderModal('In Production');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Order' }));
    expect(onEditOrder).not.toHaveBeenCalled();
  });
});

/*
 * "A work phase carries no colour."
 *
 * The manager's professor asked for the phase hues to go — the words already say
 * which phase a job is in. The dialog draws the phase twice (the chip in the
 * header, and the one under the progress bar), so both are checked, and every
 * phase is: a colourless failure is invisible in review, because a green
 * "Delivered" looks perfectly reasonable on its own.
 */
describe('OrderDetailModal — the work phase carries no colour', () => {
  it('draws the phase with no hue at all, whichever phase it is', async () => {
    for (const status of PHASES) {
      const { unmount } = await renderModal(status);

      const chips = screen.getAllByText(status);
      // Two: the header chip and the one beside the progress bar.
      expect(chips).toHaveLength(2);
      for (const chip of chips) {
        expect(chip.className).not.toMatch(HUE);
      }

      unmount();
    }
  });
});
