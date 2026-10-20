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
  const onSeeFull = vi.fn();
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
      onSeeFull={onSeeFull}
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
  return { onEditOrder, onSeeFull, unmount: view.unmount };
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
        onSeeFull={vi.fn()}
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

/*
 * The line's printing process, shown where the line is named.
 *
 * The Boss asked for the print method to be visible on this console: the
 * shop floor works from this screen, and the only place the method a customer
 * wanted was written was the job ticket — a sheet that travels separately, so
 * a worker at the modal could not see how the item in their hands prints.
 *
 * What is pinned: the process rides INSIDE its own item button (the pairing
 * is the name's, every line reports its own, all at once), the words match the
 * picker's label table exactly, and a line with no process says nothing —
 * neither an empty row nor a dash, because a legacy order named as one string
 * has no per-line method to report.
 */
describe('OrderDetailModal — each line shows its printing process', () => {
  async function renderWithLines(lines: Order['lineItems']) {
    render(
      <OrderDetailModal
        order={makeOrder({ status: 'Pending', isCustom: true, lineItems: lines })}
        onClose={vi.fn()}
        onEditOrder={vi.fn()}
        onAdvancePhase={vi.fn()}
        onRefreshOrder={vi.fn()}
        onSeeFull={vi.fn()}
      />,
    );
    await screen.findByText('No payments recorded yet.');
  }

  it('names the process under each item, in the picker\'s own words', async () => {
    await renderWithLines([
      { name: 'Jersey (Home)', quantity: 1, unitPrice: 500, printType: 'sublimation' },
      { name: 'Jersey (Away)', quantity: 1, unitPrice: 500, printType: 'dtf' },
    ]);

    // Both processes are on screen together — a cashier at the till sees the
    // whole job's methods without selecting lines one by one.
    expect(screen.getByText('Sublimation')).toBeInTheDocument();
    expect(screen.getByText('DTF')).toBeInTheDocument();
  });

  it('keeps each process with its own line, not just the selected one', async () => {
    await renderWithLines([
      { name: 'Jersey (Home)', quantity: 1, unitPrice: 500, printType: 'sublimation' },
      { name: 'Jersey (Away)', quantity: 1, unitPrice: 500 },
    ]);

    // The printed line carries its process inside its own button; the
    // unprinted one names itself and reports nothing — no empty row, no dash.
    const home = screen.getByRole('button', { name: /Jersey \(Home\)/ });
    expect(home).toHaveTextContent('Sublimation');

    const away = screen.getByRole('button', { name: /Jersey \(Away\)/ });
    expect(away).toHaveTextContent('Jersey (Away)');
    expect(away).not.toHaveTextContent('Sublimation');
    expect(away).not.toHaveTextContent('DTF');
  });

  it('reports no process on a legacy order named as one string', async () => {
    // No lineItems at all: the modal falls back to splitting `order.item`,
    // and those lines carry no per-line fields — so no method to show.
    await renderWithLines([]);

    expect(screen.queryByText('Sublimation')).not.toBeInTheDocument();
    expect(screen.queryByText('DTF')).not.toBeInTheDocument();
  });
});

/*
 * The way to the whole record.
 *
 * The dialog is a quick look and the page at `/orders/<id>` is the record, so
 * this button is the one route between them. It hands the order over as it
 * stands rather than an id to look up again: the page already holds the row and
 * must not flash an empty screen on the way in.
 */
describe('OrderDetailModal — the way to the whole record', () => {
  it('hands the open order to See Full Details', async () => {
    const { onSeeFull } = await renderModal('Pending');

    fireEvent.click(screen.getByRole('button', { name: 'See Full Details' }));

    expect(onSeeFull).toHaveBeenCalledTimes(1);
    expect(onSeeFull.mock.calls[0][0].id).toBe('order-1');
  });
});
