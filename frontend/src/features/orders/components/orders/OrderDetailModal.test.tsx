import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { OrderDetailModal } from './OrderDetailModal';
import { makeOrder } from '../../../../test/fixtures';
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

async function renderModal(status: Order['status']) {
  const onEditOrder = vi.fn();
  const view = render(
    <OrderDetailModal
      /*
       * `isCustom: true` because the dialog only renders its Payment History
       * card for a custom order, and that card's settled state is the marker the
       * tests below wait on.
       */
      order={makeOrder({ status, isCustom: true })}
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

/*
 * Change on an over-tender.
 *
 * The form field takes what the customer *hands over*, not what they owe. When
 * the two differ the difference is change — money that came back over the
 * counter — and the form has to say so before the payment is recorded, because
 * the cashier is the only person who can confirm the split. The recorded amount
 * stays the balance; the change never reaches the ledger, which is why the
 * message is a statement of what will happen rather than a validation error.
 */
describe('OrderDetailModal — change on an over-tender', () => {
  async function renderWithBalance(amount: number, balanceDue: number) {
    const onRefreshOrder = vi.fn();
    render(
      <OrderDetailModal
        order={makeOrder({ status: 'Pending', isCustom: true, amount, totalPaid: amount - balanceDue, balanceDue })}
        onClose={vi.fn()}
        onEditOrder={vi.fn()}
        onAdvancePhase={vi.fn()}
        onRefreshOrder={onRefreshOrder}
      />,
    );
    await screen.findByText('No payments recorded yet.');
    return { onRefreshOrder };
  }

  it('says nothing when the amount tendered is exactly the balance', async () => {
    await renderWithBalance(2300, 2300);
    fireEvent.change(screen.getByPlaceholderText('Amount tendered'), { target: { value: '2300' } });

    expect(screen.queryByText(/change goes back/i)).not.toBeInTheDocument();
  });

  it('states the change before the payment is recorded, and does not call it an error', async () => {
    await renderWithBalance(2300, 2300);
    fireEvent.change(screen.getByPlaceholderText('Amount tendered'), { target: { value: '2500' } });

    const notice = screen.getByText(/change goes back/i);
    expect(notice.textContent).toContain('2300.00');
    expect(notice.textContent).toContain('200.00');
  });

  it('measures the change against what is still owed, not the order total', async () => {
    // ₱2,300 order with ₱1,000 already paid: ₱1,300 is owed, so a ₱2,500 tender
    // gives back ₱1,200. Comparing with the order total would say ₱200 and leave
    // a phantom unpaid balance behind.
    await renderWithBalance(2300, 1300);
    fireEvent.change(screen.getByPlaceholderText('Amount tendered'), { target: { value: '2500' } });

    const notice = screen.getByText(/change goes back/i);
    expect(notice.textContent).toContain('1300.00');
    expect(notice.textContent).toContain('1200.00');
  });

  it('closes the payment form once nothing is owed', async () => {
    await renderWithBalance(2300, 0);

    expect(screen.getByRole('button', { name: 'Record Payment' })).toBeDisabled();
    expect(screen.getByText('This order is paid in full.')).toBeInTheDocument();
  });
});
