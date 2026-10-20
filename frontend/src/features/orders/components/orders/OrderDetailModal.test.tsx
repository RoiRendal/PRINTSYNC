import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { OrderDetailModal } from './OrderDetailModal';
import { makeOrder } from '../../../../test/fixtures';
import type { Order } from '../../types';

/*
 * The quick look.
 *
 * This dialog is what a row click opens over the list: enough to decide what to
 * do next, and no more. The behaviours that used to be pinned here — the edit
 * gate, the change note on an over-tender, a payment landing on the figures —
 * moved with the code to `OrderDetailPage.test.tsx`, where those actions live
 * now.
 *
 * What is left to pin is the shape of the thing: the glance it must always
 * afford, and the console it must never quietly become again. The last suite is
 * the absence test — it fails the moment someone writes a payment form back in.
 */

vi.mock('../../../../app/providers/BusinessBrandingProvider', () => ({
  useBusinessBranding: () => ({ currencySymbol: '₱' }),
}));

async function renderModal(overrides: Partial<Order> = {}) {
  const onSeeFull = vi.fn();
  const view = render(
    <OrderDetailModal
      // `isCustom: true` because the specifications card only shows the money
      // rows — and the balance alert only fires — for a custom order.
      order={makeOrder({ isCustom: true, ...overrides })}
      onClose={vi.fn()}
      onSeeFull={onSeeFull}
    />,
  );
  // `unmount` is handed back for the tests that render more than once; the
  // global cleanup only covers the last render of a test.
  return { onSeeFull, unmount: view.unmount };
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
      const { unmount } = await renderModal({ status });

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
 * The line's printing process, shown where the line is named.
 *
 * The shop floor works from this console, so the method a customer wanted has to
 * be visible on it. What is pinned: the process rides INSIDE its own item button
 * (the pairing is the name's, every line reports its own, all at once), the words
 * match the picker's label table exactly, and a line with no process says
 * nothing — neither an empty row nor a dash, because a legacy order named as one
 * string has no per-line method to report.
 */
describe('OrderDetailModal — each line shows its printing process', () => {
  it('names the process under each item, in the picker\'s own words', async () => {
    await renderModal({
      lineItems: [
        { name: 'Jersey (Home)', quantity: 1, unitPrice: 500, printType: 'sublimation' },
        { name: 'Jersey (Away)', quantity: 1, unitPrice: 500, printType: 'dtf' },
      ],
    });

    // Both processes are on screen together — a glance at the dialog sees the
    // whole job's methods without selecting lines one by one.
    expect(screen.getByText('Sublimation')).toBeInTheDocument();
    expect(screen.getByText('DTF')).toBeInTheDocument();
  });

  it('keeps each process with its own line, not just the selected one', async () => {
    await renderModal({
      lineItems: [
        { name: 'Jersey (Home)', quantity: 1, unitPrice: 500, printType: 'sublimation' },
        { name: 'Jersey (Away)', quantity: 1, unitPrice: 500 },
      ],
    });

    const home = screen.getByRole('button', { name: /Jersey \(Home\)/ });
    expect(home).toHaveTextContent('Sublimation');

    const away = screen.getByRole('button', { name: /Jersey \(Away\)/ });
    expect(away).toHaveTextContent('Jersey (Away)');
    expect(away).not.toHaveTextContent('Sublimation');
    expect(away).not.toHaveTextContent('DTF');
  });

  it('reports no process on a legacy order named as one string', async () => {
    await renderModal({ lineItems: [] });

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
    const { onSeeFull } = await renderModal({ id: 'order-1' });

    fireEvent.click(screen.getByRole('button', { name: 'See Full Details' }));

    expect(onSeeFull).toHaveBeenCalledTimes(1);
    expect(onSeeFull.mock.calls[0][0].id).toBe('order-1');
  });
});

/*
 * The quick look stays a quick look.
 *
 * Every line here is an ABSENCE test, on purpose: this dialog used to carry the
 * production notes, the product and artwork images, the payment history and the
 * record-payment form, the job ticket and the Edit Order button. Each of those
 * has a home on the order's page now, and a dialog that quietly grows them back
 * is a failure nobody notices in review — so it is pinned by what is NOT on
 * screen. The inventory-export test that pins the missing image column is the
 * precedent.
 */
describe('OrderDetailModal — the quick look stays a quick look', () => {
  it('shows none of the pages\'s own content', async () => {
    await renderModal({ notes: 'Names on the back, heat-pressed.' });

    // The record's explanations, images and money history live on the page.
    expect(screen.queryByText('Production Notes')).not.toBeInTheDocument();
    expect(screen.queryByText('Names on the back, heat-pressed.')).not.toBeInTheDocument();
    expect(screen.queryByText('Visual Assets')).not.toBeInTheDocument();
    expect(screen.queryByText('Custom design')).not.toBeInTheDocument();
    expect(screen.queryByText('Payment History')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Amount tendered')).not.toBeInTheDocument();

    // And so do the actions that belong to the whole record.
    expect(screen.queryByRole('button', { name: 'Print Job Ticket' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Order' })).not.toBeInTheDocument();
  });

  it('still affords the glance the row click promises', async () => {
    await renderModal();

    // Who the job is for, and what it is.
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Glossy Paper A4/ })).toBeInTheDocument();
    // What it is worth and what is still owed.
    expect(screen.getByText('Total Value')).toBeInTheDocument();
    expect(screen.getByText('Balance Due')).toBeInTheDocument();
    // Where it stands in production — read-only here, so the card is named for
    // what it is rather than for what the page's arrows do.
    expect(screen.getByText('Work Phase')).toBeInTheDocument();
    // The phrase it must NOT read: nothing on this card updates anything.
    expect(screen.queryByText('Update Work Phase')).not.toBeInTheDocument();
    // And the way to the rest of the record.
    expect(screen.getByRole('button', { name: 'See Full Details' })).toBeEnabled();
  });

  /*
   * The Boss's call (2026-10-20): the phase card reads as a fact here.
   *
   * The dialog is a glance, so the card shows the progress bar and the phase
   * words and nothing that can move them. The arrows live on the order's page —
   * pinned from the other side in `OrderDetailPage.test.tsx`, because a control
   * that quietly disappears from both surfaces is the failure this pair exists
   * to catch.
   */
  it('shows the phase but no arrows to move it', async () => {
    await renderModal({ status: 'In Production' });

    // Named "Work Phase" — the Boss's word — because a card with no arrows does
    // not update anything. The page's card keeps the verb.
    expect(screen.getByText('Work Phase')).toBeInTheDocument();
    expect(screen.queryByText('Update Work Phase')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move to the previous phase' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move to the next phase' })).not.toBeInTheDocument();
  });

  it('opens at the narrow width the Boss locked for the quick look', async () => {
    await renderModal();

    // D5 of the plan: `max-w-2xl`, down from the 1024px it opened at while it
    // held the whole record. The class is the pin because the width is the claim.
    expect(screen.getByRole('dialog').className).toContain('max-w-2xl');
  });
});
