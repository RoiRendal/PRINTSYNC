import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import OrderDetailPage from './OrderDetailPage';
import { makeOrder } from '../../../test/fixtures';
import { ApiError } from '../../../shared/api/errors';
import type { Order } from '../types';

/*
 * The order's own record, at its own address.
 *
 * The dialog's suites pin the console's rules — the edit gate, the change note,
 * the per-line process. Those behaviours now live on this page, so their tests
 * came with them: what is new here is the address itself, which is what the
 * first block is about.
 */

const h = vi.hoisted(() => {
  const refreshOrder = vi.fn();
  const updateOrder = vi.fn();
  const refresh = vi.fn();
  const orders: unknown[] = [];
  /*
   * What the payments client answers. Held outside the `vi.mock` factory so a
   * test can decide what a recorded payment returns and what the history holds.
   *
   * PLAIN functions in the factory, never `vi.fn()`: the runner sets
   * `restoreMocks`, which resets a factory's mocks before every test — a `list`
   * that then resolved to `undefined` would make the panel's own `.then` throw.
   */
  const paymentsList = vi.fn<() => Promise<unknown[]>>(() => Promise.resolve([]));
  const paymentsCreate = vi.fn<() => Promise<unknown>>(() => Promise.resolve({}));
  // The undo on each history row: takes a recorded payment back off the order.
  const paymentsRemove = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve());
  // The customer the order's contact prompt reads, in the same hoisted style:
  // the dialog looks a linked customer up after a phase move.
  const customerGet = vi.fn<() => Promise<unknown>>(() => Promise.resolve({
    id: 'cust-1',
    name: 'Juan dela Cruz',
    phone: '+63 917 555 1234',
    email: 'juan@example.com',
    notes: '',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  }));
  return { refreshOrder, updateOrder, refresh, orders, paymentsList, paymentsCreate, paymentsRemove, customerGet };
});

vi.mock('../../../app/stores/useOrderStore', () => ({
  useOrders: () => ({
    orders: h.orders,
    total: 0,
    page: 1,
    limit: 20,
    isLoading: false,
    error: null,
    refresh: h.refresh,
    goToPage: vi.fn(),
    updateOrder: h.updateOrder,
    deleteOrder: vi.fn(),
    refreshOrder: h.refreshOrder,
    setFilters: vi.fn(),
  }),
}));

vi.mock('../../../app/providers/BusinessBrandingProvider', () => ({
  useBusinessBranding: () => ({
    businessDisplayName: 'PrintSync',
    businessLogoUrl: '',
    currencySymbol: '₱',
    vatRate: 12,
    brandingError: null,
    setBusinessDisplayName: vi.fn(),
    uploadBusinessLogo: vi.fn(),
    setVatRate: vi.fn(),
    setCurrencySymbol: vi.fn(),
  }),
}));

vi.mock('../api/orderPaymentsApi', () => ({
  orderPaymentsApi: {
    list: () => h.paymentsList(),
    create: () => h.paymentsCreate(),
    remove: (id: string) => h.paymentsRemove(id),
  },
}));

vi.mock('../../customers/api/customersApi', () => ({
  customersApi: {
    get: () => h.customerGet(),
  },
}));

vi.mock('../../../app/stores/useDesignStore', () => ({
  useDesigns: () => ({ designs: [] }),
}));

vi.mock('../../../app/stores/useInventoryStore', () => ({
  useInventory: () => ({ items: [] }),
}));

/** What the record the address names resolves to. */
const ORDER = makeOrder({
  id: 'ORD-0007',
  customer: 'Juan dela Cruz',
  item: 'Jersey (Home), Jersey (Away)',
  quantity: 2,
  status: 'In Production',
  date: '2026-10-18',
  dueDate: '2026-10-24',
  notes: 'Names on the back, heat-pressed.',
  isCustom: true,
  amount: 2300,
  totalPaid: 1000,
  balanceDue: 1300,
  // Linked to the customer record the contact prompt reads — the prompt is
  // about the email and phone stored there, not the name typed on the order.
  customerId: 'cust-1',
  lineItems: [
    { name: 'Jersey (Home)', quantity: 1, unitPrice: 1000, printType: 'sublimation' },
    { name: 'Jersey (Away)', quantity: 1, unitPrice: 1000 },
  ],
});

function renderPage(state?: Record<string, unknown>) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/orders/ORD-0007', state }]}>
      <Routes>
        <Route path="/orders/:orderId" element={<OrderDetailPage />} />
        <Route path="/pos" element={<p>the till</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  h.orders.length = 0;
  h.refreshOrder.mockReset();
  h.updateOrder.mockReset();
  h.refresh.mockReset();
  h.paymentsList.mockReset();
  h.paymentsList.mockImplementation(() => Promise.resolve([]));
  h.paymentsCreate.mockReset();
  h.paymentsCreate.mockImplementation(() => Promise.resolve({}));
  h.paymentsRemove.mockReset();
  h.paymentsRemove.mockImplementation(() => Promise.resolve());
  h.customerGet.mockReset();
  h.customerGet.mockImplementation(() => Promise.resolve({
    id: 'cust-1',
    name: 'Juan dela Cruz',
    phone: '+63 917 555 1234',
    email: 'juan@example.com',
    notes: '',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  }));
});

describe('OrderDetailPage — the address is the record', () => {
  it('reads the order the address names and shows it in full', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);

    renderPage();

    // The header: who the job is for, which job it is, and where it stands.
    expect(await screen.findByRole('heading', { name: 'Juan dela Cruz' })).toBeInTheDocument();
    expect(screen.getByText('#ORD-0007')).toBeInTheDocument();
    // Two: the header chip and the one beside the progress bar — the phase is
    // said twice on purpose, and neither may carry a hue (pinned below).
    expect(screen.getAllByText('In Production')).toHaveLength(2);
    expect(screen.getByText(/Order date 2026-10-18/)).toBeInTheDocument();
    expect(screen.getByText(/Due 2026-10-24/)).toBeInTheDocument();

    // The specifications, including a line's own printing process under its name.
    expect(screen.getByRole('button', { name: /Jersey \(Home\)/ })).toHaveTextContent('Sublimation');
    expect(screen.getByRole('button', { name: /Jersey \(Away\)/ })).not.toHaveTextContent('Sublimation');
    expect(screen.getByText('2 Units')).toBeInTheDocument();
    expect(screen.getByText('₱2300.00')).toBeInTheDocument(); // Total Value
    expect(screen.getByText('₱1000.00')).toBeInTheDocument(); // Total Paid
    expect(screen.getByText('₱1300.00')).toBeInTheDocument(); // Balance Due

    // The notes the shop floor needs.
    expect(screen.getByText('“Names on the back, heat-pressed.”')).toBeInTheDocument();

    // The work phase card, with the phase said once and coloured nowhere.
    expect(screen.getByRole('button', { name: 'Print Job Ticket' })).toBeEnabled();

    expect(h.refreshOrder).toHaveBeenCalledWith('ORD-0007');
  });

  it('paints from the list when the row is there, without waiting', async () => {
    h.orders.push(ORDER);
    let release: (order: Order) => void = () => {};
    h.refreshOrder.mockReturnValue(new Promise<Order>((resolve) => { release = resolve; }));

    renderPage();

    // The name is on screen before the server has answered.
    expect(screen.getByRole('heading', { name: 'Juan dela Cruz' })).toBeInTheDocument();
    release(ORDER);
    await screen.findByText('₱2300.00');
  });

  it('names the record it could not read, and offers the way back', async () => {
    h.refreshOrder.mockRejectedValue(new Error('404'));

    renderPage();

    expect(await screen.findByText('That order could not be found.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Juan dela Cruz' })).not.toBeInTheDocument();
  });

  it('returns to the list the reader came from, filters included', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);

    renderPage({ from: '/orders?status=Pending&view=custom' });

    const back = await screen.findByRole('link', { name: 'Back to Orders' });
    expect(back).toHaveAttribute('href', '/orders?status=Pending&view=custom');
  });

  it('returns to the list itself when the address was deep-linked', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);

    renderPage();

    const back = await screen.findByRole('link', { name: 'Back to Orders' });
    expect(back).toHaveAttribute('href', '/orders');
  });
});

/*
 * Every phase wears its own colour — retracted and re-decided on 2026-10-24.
 *
 * This suite used to pin the opposite: from 2026-10-04 a work phase carried no
 * hue at all, because the manager's professor wanted the words alone to name it.
 * The manager reversed that on 2026-10-24 and asked for colour back on a stricter
 * condition — no two phases may share one — so the expectation is now the six
 * pairs below. They are written out rather than imported from the mapping: a test
 * that reads the table it is testing agrees with any table, including a wrong one.
 */
describe('OrderDetailPage — every phase wears its own colour', () => {
  const EXPECTED: ReadonlyArray<[Order['status'], string]> = [
    ['Pending', 'orange'],
    ['In Production', 'yellow'],
    ['Designing', 'purple'],
    ['Ready for Pickup', 'blue'],
    ['Delivered', 'teal'],
    ['Completed', 'green'],
  ];

  /**
   * The family a badge actually wears.
   *
   * Not the first hue in the class string: every `Badge` carries
   * `border-[var(--color-outline-gray-1)]`, so a naive match reads "gray" off the
   * border of all six and the test passes while proving nothing.
   */
  const toneOf = (className: string): string | undefined => {
    const match = /--color-surface-([a-z]+)-\d|text-ink-([a-z]+)-\d/.exec(className);
    return match?.[1] ?? match?.[2];
  };

  it.each(EXPECTED)('draws %s in %s', async (status, family) => {
    h.refreshOrder.mockResolvedValue({ ...ORDER, status });
    renderPage();

    await screen.findByRole('heading', { name: 'Juan dela Cruz' });
    /*
     * Scoped to the phase pill, not every element carrying the word: the page also
     * names phases in muted text (the card's own furniture), and those are not the
     * coloured badge this suite is about.
     */
    const chips = screen
      .getAllByText(status)
      .filter((chip) => chip.className.includes('radius-pill'));
    expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) {
      expect(toneOf(chip.className), `${status} should be ${family}`).toBe(family);
    }
  });
});

/*
 * The page keeps the arrows.
 *
 * The dialog shows the phase as a fact (the Boss's call, 2026-10-20), so this is
 * the only surface that can move a job along the board — and a control that
 * vanished from BOTH screens would leave the board unadvanceable with nothing
 * failing. The two suites pin the pair from either side.
 */
describe('OrderDetailPage — the phase can be moved here', () => {
  it('offers both arrows', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);
    renderPage();

    expect(await screen.findByRole('button', { name: 'Move to the previous phase' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Move to the next phase' })).toBeEnabled();
  });

  it('keeps the verb in its heading, because this card does update', async () => {
    // The card's name follows its nature: the dialog reads "Work Phase" (nothing
    // moves there), this one keeps "Update Work Phase" because its arrows do.
    h.refreshOrder.mockResolvedValue(ORDER);
    renderPage();

    expect(await screen.findByText('Update Work Phase')).toBeInTheDocument();
    expect(screen.queryByText('Work Phase')).not.toBeInTheDocument();
  });

  it('disables the arrow that would leave the board', async () => {
    h.refreshOrder.mockResolvedValue({ ...ORDER, status: 'Pending' });
    renderPage();

    // Nothing comes before Pending.
    expect(await screen.findByRole('button', { name: 'Move to the previous phase' })).toBeDisabled();
  });
});

/*
 * The arrows ask before they write.
 *
 * The Boss's call (2026-10-21): a phase move is the floor's most frequent write,
 * and the arrows sit one mis-tap away from the progress bar — so every move,
 * forward or back, is confirmed in a dialog that names both ends of the move
 * before anything is sent. The professor's balance warning (a job with an
 * unpaid balance does not leave on its own) rides the same dialog now, where it
 * used to be a browser `window.confirm` on the forward arrow alone.
 */
describe('OrderDetailPage — a phase move is confirmed before it is written', () => {
  it('asks the question on the arrow alone, and writes nothing yet', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Move to the next phase' }));

    // The question names both ends of the move — the reader sees where the job
    // stands and where this click would put it.
    expect(await screen.findByRole('dialog', { name: 'Update Work Phase' })).toBeInTheDocument();
    expect(
      screen.getByText('Are you sure you want to move this order from In Production to Designing?'),
    ).toBeInTheDocument();
    // Nothing has been written: the dialog stands between the click and the write.
    expect(h.updateOrder).not.toHaveBeenCalled();
  });

  it('writes the move once the question is answered yes', async () => {
    // The first read is the order as it stands; the read after the write is the
    // board the server now holds. That is the page's contract with the hook.
    h.refreshOrder.mockResolvedValueOnce(ORDER);
    h.refreshOrder.mockResolvedValue({ ...ORDER, status: 'Designing' });
    h.updateOrder.mockResolvedValue({});
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Move to the next phase' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));

    // The write still carries the version — the dialog changes who presses the
    // button, not the contract underneath it.
    expect(h.updateOrder).toHaveBeenCalledWith(
      'ORD-0007',
      { status: 'Designing' },
      ORDER.updatedAt,
    );
    // And the phase on screen follows the server's answer, not the click — the
    // header chip and the card's own badge, the pair the phase is always said in.
    expect(await screen.findAllByText('Designing')).toHaveLength(2);
  });

  it('leaves the phase where it was when the question is answered no', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Move to the next phase' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

    // The question closes, and nothing was written.
    expect(screen.queryByRole('dialog', { name: 'Update Work Phase' })).not.toBeInTheDocument();
    expect(h.updateOrder).not.toHaveBeenCalled();
    // The phase is where it was — the header chip and the card's own badge.
    expect(screen.getAllByText('In Production')).toHaveLength(2);
  });

  it('asks the same question of the arrow backwards', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Move to the previous phase' }));

    expect(
      screen.getByText('Are you sure you want to move this order from In Production to Pending?'),
    ).toBeInTheDocument();
    expect(h.updateOrder).not.toHaveBeenCalled();
  });

  it('says the balance is outstanding when Delivered would hand the goods over', async () => {
    // A custom order with money still owed, at the hand-over phase: the goods
    // would leave with the balance outstanding, so the question says so.
    h.refreshOrder.mockResolvedValue({ ...ORDER, status: 'Ready for Pickup' });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Move to the next phase' }));

    expect(
      screen.getByText('This order has an unpaid balance of ₱1300.00. Proceed to Delivered anyway?'),
    ).toBeInTheDocument();
    expect(h.updateOrder).not.toHaveBeenCalled();
  });
});

describe('OrderDetailPage — the customer is told after a move', () => {
  /*
   * The Boss's call (2026-10-21): the moment a phase moves, someone should be
   * prompted to reach the customer — the shop knows the job advanced and the
   * customer does not. The prompt opens only on a WRITTEN move, and the
   * customer's email and phone come back as `mailto:` / `tel:` links so the
   * floor can act on them immediately.
   */
  it('prompts to tell the customer once the move is written', async () => {
    h.refreshOrder.mockResolvedValueOnce(ORDER);
    h.refreshOrder.mockResolvedValue({ ...ORDER, status: 'Designing' });
    h.updateOrder.mockResolvedValue({});
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Move to the next phase' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));

    const prompt = await screen.findByRole('dialog', { name: 'Contact the Customer' });
    // The prompt names the customer and the phase the job has just reached.
    expect(prompt).toHaveTextContent('Juan dela Cruz');
    expect(prompt).toHaveTextContent(/Let them know/);
    expect(prompt).toHaveTextContent('Designing');
  });

  it('makes the email and phone reachable, not just readable', async () => {
    h.refreshOrder.mockResolvedValueOnce(ORDER);
    h.refreshOrder.mockResolvedValue({ ...ORDER, status: 'Designing' });
    h.updateOrder.mockResolvedValue({});
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Move to the next phase' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));

    // The links are the point: one opens the mail program, one dials. The
    // dialling link strips the display's spacing — a phone with spaces in it
    // is a phone some diallers will not accept.
    const email = await screen.findByRole('link', { name: 'juan@example.com' });
    expect(email).toHaveAttribute('href', 'mailto:juan@example.com');
    const phone = await screen.findByRole('link', { name: '+63 917 555 1234' });
    expect(phone).toHaveAttribute('href', 'tel:+639175551234');
  });

  it('does not prompt before the question is answered', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Move to the next phase' }));

    // The confirm question is up, and the contact prompt is nowhere to be
    // seen: a move that has not been written has nothing to tell the customer.
    expect(await screen.findByRole('dialog', { name: 'Update Work Phase' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Contact the Customer' })).not.toBeInTheDocument();
  });

  it('does not prompt when the question is answered no', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Move to the next phase' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog', { name: 'Contact the Customer' })).not.toBeInTheDocument();
  });

  it('says so plainly when the order has no linked customer', async () => {
    // A job made against a typed name has no customer record to read — the
    // prompt still comes, it just has nothing clickable to offer.
    h.refreshOrder.mockResolvedValueOnce({ ...ORDER, customerId: undefined });
    h.refreshOrder.mockResolvedValue({ ...ORDER, status: 'Designing', customerId: undefined });
    h.updateOrder.mockResolvedValue({});
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Move to the next phase' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));

    const prompt = await screen.findByRole('dialog', { name: 'Contact the Customer' });
    expect(prompt).toHaveTextContent('Juan dela Cruz');
    expect(prompt).toHaveTextContent(/No email or phone number on file/);
    expect(screen.queryByRole('link', { name: 'juan@example.com' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '+63 917 555 1234' })).not.toBeInTheDocument();
    // Nothing to look up means no read at all.
    expect(h.customerGet).not.toHaveBeenCalled();
  });

  it('falls back to the name when the customer read fails', async () => {
    // The customer can be deleted after the order points at it — the prompt
    // still names who the job is for rather than failing the move it follows.
    h.customerGet.mockRejectedValue(new Error('403'));
    h.refreshOrder.mockResolvedValueOnce(ORDER);
    h.refreshOrder.mockResolvedValue({ ...ORDER, status: 'Designing' });
    h.updateOrder.mockResolvedValue({});
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Move to the next phase' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));

    const prompt = await screen.findByRole('dialog', { name: 'Contact the Customer' });
    expect(prompt).toHaveTextContent('Juan dela Cruz');
    /*
     * A wait, not a snapshot: the dialog paints its settled state only after
     * the customer read answers, and the mount frame shows the shape it was
     * about to take. One flushed poll makes the pin deterministic.
     */
    await screen.findByText(/could not be loaded/);
    expect(screen.queryByRole('link', { name: 'juan@example.com' })).not.toBeInTheDocument();
  });
});

describe('OrderDetailPage — Edit Order is the till, and only for Pending', () => {
  it('leaves Edit available while the order is still Pending', async () => {
    h.refreshOrder.mockResolvedValue({ ...ORDER, status: 'Pending' });
    renderPage();

    expect(await screen.findByRole('button', { name: 'Edit Order' })).toBeEnabled();
  });

  it.each<Order['status']>(['In Production', 'Designing', 'Ready for Pickup', 'Delivered', 'Completed'])(
    'locks Edit once the order is %s',
    async (status) => {
      h.refreshOrder.mockResolvedValue({ ...ORDER, status });
      renderPage();

      const edit = await screen.findByRole('button', { name: 'Edit Order' });
      expect(edit).toBeDisabled();
      // The reason is stated on the title — the same place the list tables' delete
      // control puts it, for a button that cannot be pressed.
      expect(edit).toHaveAttribute('title', expect.stringContaining('Only Pending orders can be edited'));
    },
  );

  it('hands the till this page as the place to come back to', async () => {
    h.refreshOrder.mockResolvedValue({ ...ORDER, status: 'Pending' });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Order' }));

    // Leaving for the till means the reader arrives there; the assertion is the
    // navigation itself, not a callback.
    expect(await screen.findByText('the till')).toBeInTheDocument();
  });
});

  /*
   * The in-flight state is a SHAPE, not a sentence.
   *
   * The Boss asked for the "Loading payments..." line to go. It appeared for a
   * beat while the order was already on screen — a sentence that says nothing
   * about what is coming, replaced by rows. The convention ("Loading states — a
   * shape, never a spinner") is the same rule the tables and charts already
   * follow, so the panel now draws two rows of the real row's geometry, with
   * `role="status"` carrying the state for assistive tech.
   */
  it('draws the shape of the history while it is in flight', async () => {
    let release: (rows: unknown[]) => void = () => {};
    h.paymentsList.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    h.refreshOrder.mockResolvedValue(ORDER);

    renderPage();

    // The shape is on screen, and announced; the sentence is gone.
    expect(await screen.findByRole('status', { name: 'Loading payments' })).toBeInTheDocument();
    expect(screen.queryByText('Loading payments...')).not.toBeInTheDocument();

    // And the rows it promised arrive, with no other step in between.
    release([{ id: 'pay-1', orderId: ORDER.id, amount: 1000, method: 'Cash', notes: '', change: 0, createdAt: '2026-10-18T09:00:00.000Z' }]);
    expect(await screen.findByText('₱1000.00')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading payments' })).not.toBeInTheDocument();
  });

describe('OrderDetailPage — the payments behind the figures', () => {
  it('says nothing when the amount tendered is exactly the balance', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);
    renderPage();
    await screen.findByText('No payments recorded yet.');
    /*
     * Settle the panel before typing. `findByText` can resolve between the
     * panel's commit and its passive effects, and the panel's `[order]`
     * effect RESETS the form when it runs — so a keystroke typed before that
     * flush is silently wiped and the change note never appears. CI caught
     * this race once (2026-10-20); locally it reproduces about one run in
     * four. One flushed tick makes it deterministic.
     */
    await act(async () => {});

    fireEvent.change(screen.getByPlaceholderText('Amount tendered'), { target: { value: '1300' } });

    expect(screen.queryByText(/change goes back/i)).not.toBeInTheDocument();
  });

  it('states the change before the payment is recorded, and does not call it an error', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);
    renderPage();
    await screen.findByText('No payments recorded yet.');
    /*
     * Settle the panel before typing. `findByText` can resolve between the
     * panel's commit and its passive effects, and the panel's `[order]`
     * effect RESETS the form when it runs — so a keystroke typed before that
     * flush is silently wiped and the change note never appears. CI caught
     * this race once (2026-10-20); locally it reproduces about one run in
     * four. One flushed tick makes it deterministic.
     */
    await act(async () => {});

    fireEvent.change(screen.getByPlaceholderText('Amount tendered'), { target: { value: '1500' } });

    // A wait, not a snapshot: the panel's own effect resolves asynchronously,
    // and CI has caught this one reading the DOM a frame early (a red run on
    // identical code). The pin is unchanged — the note still has to appear.
    const notice = await screen.findByText(/change goes back/i);
    expect(notice.textContent).toContain('1300.00');
    expect(notice.textContent).toContain('200.00');
  });

  it('measures the change against what is still owed, not the order total', async () => {
    // A ₱2,300 order with ₱1,000 already paid: ₱1,300 is owed, so a ₱2,500 tender
    // gives back ₱1,200. Comparing with the order total would say ₱200 and leave
    // a phantom unpaid balance behind.
    h.refreshOrder.mockResolvedValue(ORDER);
    renderPage();
    await screen.findByText('No payments recorded yet.');
    /*
     * Settle the panel before typing. `findByText` can resolve between the
     * panel's commit and its passive effects, and the panel's `[order]`
     * effect RESETS the form when it runs — so a keystroke typed before that
     * flush is silently wiped and the change note never appears. CI caught
     * this race once (2026-10-20); locally it reproduces about one run in
     * four. One flushed tick makes it deterministic.
     */
    await act(async () => {});

    fireEvent.change(screen.getByPlaceholderText('Amount tendered'), { target: { value: '2500' } });

    const notice = await screen.findByText(/change goes back/i);
    expect(notice.textContent).toContain('1300.00');
    expect(notice.textContent).toContain('1200.00');
  });

  it('shows the note a payment was recorded with', async () => {
    /*
     * The notes field beside "Record Payment" writes to the payment row, and
     * the row comes back through this list — so the note the cashier typed
     * belongs on the row with its money. A payment recorded with nothing typed
     * stores an empty string and renders no line for it; the one below shows a
     * row of each kind.
     */
    h.refreshOrder.mockResolvedValue(ORDER);
    h.paymentsList.mockResolvedValue([
      { id: 'pay-1', orderId: ORDER.id, amount: 1000, method: 'Cash', notes: 'Deposit, ref GC-8817', change: 0, createdAt: '2026-10-18T09:00:00.000Z' },
      { id: 'pay-2', orderId: ORDER.id, amount: 300, method: 'Card', notes: '', change: 0, createdAt: '2026-10-19T09:00:00.000Z' },
    ]);

    renderPage();

    // The note is on screen, once, and the row's own money is right beside it.
    expect(await screen.findByText('Deposit, ref GC-8817')).toBeInTheDocument();
    expect(screen.getAllByText('Deposit, ref GC-8817')).toHaveLength(1);
    // The empty-note row is unaffected — its method and amount still read.
    expect(screen.getByText('₱300.00')).toBeInTheDocument();
  });

  it('closes the payment form once nothing is owed', async () => {
    h.refreshOrder.mockResolvedValue({ ...ORDER, balanceDue: 0, totalPaid: 2300 });
    renderPage();

    expect(await screen.findByRole('button', { name: 'Record Payment' })).toBeDisabled();
    expect(screen.getByText('This order is paid in full.')).toBeInTheDocument();
  });

  it('moves Total Paid and Balance Due the moment the payment is recorded', async () => {
    const settled = { ...ORDER, totalPaid: 2300, balanceDue: 0 };
    /*
     * The first read is the order as it stands; every read after the write is
     * the settled record. That is the page's contract with the panel: record,
     * then re-read, then show the figures the server now holds.
     */
    h.refreshOrder.mockResolvedValueOnce(ORDER);
    h.refreshOrder.mockResolvedValue(settled);

    renderPage();
    await screen.findByText('₱1300.00');
    await act(async () => {}); // same settle as above: the reset must not fire after the keystroke

    fireEvent.change(screen.getByPlaceholderText('Amount tendered'), { target: { value: '1300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record Payment' }));

    expect(await screen.findByText('₱0.00')).toBeInTheDocument();
    expect(screen.queryByText('₱1300.00')).not.toBeInTheDocument();
  });
});

/*
 * The undo on a recorded payment.
 *
 * A payment is a bookkeeping act, and a mistake in one — wrong amount, wrong
 * method, recorded twice — is corrected by taking the money back off the
 * order, not by editing the job. The row carries the control, and the write
 * behind it is confirmed the way every other money move in the app is: a
 * question that names the payment before anything is sent.
 */

describe('OrderDetailPage — a recorded payment can be undone', () => {
  /* The two payments behind part of the order's ₱2,300: a deposit with a note,
     and an exact card payment without one — a row of each kind, so the naming
     is pinned both with and without the note. */
  const HISTORY = [
    { id: 'pay-1', orderId: ORDER.id, amount: 1000, method: 'Cash', notes: 'Deposit, ref GC-8817', change: 0, createdAt: '2026-10-18T09:00:00.000Z' },
    { id: 'pay-2', orderId: ORDER.id, amount: 300, method: 'Card', notes: '', change: 0, createdAt: '2026-10-19T09:00:00.000Z' },
  ];
  /** The history as it stands once the deposit has been taken back off. */
  const REMAINING = HISTORY.slice(1);

  it('offers an undo on every recorded payment, each named for its money', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);
    h.paymentsList.mockResolvedValue(HISTORY);

    renderPage();

    await screen.findByText('Deposit, ref GC-8817');
    // One per payment — there is no single undo for the history — and each
    // names the money and the day so two rows on screen are distinguishable.
    expect(screen.getByRole('button', { name: 'Undo Cash payment of ₱1000.00 on 2026-10-18 (Deposit, ref GC-8817)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo Card payment of ₱300.00 on 2026-10-19' })).toBeInTheDocument();
  });

  it('asks the question first, and writes nothing until it is answered', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);
    h.paymentsList.mockResolvedValue(HISTORY);

    renderPage();
    await screen.findByText('Deposit, ref GC-8817');

    fireEvent.click(screen.getByRole('button', { name: /^Undo Cash payment/ }));

    // The question names the payment the way the row did, and says what
    // happens to the balance. It is not a deletion, so the default warning
    // about permanence is NOT what it says.
    const dialog = screen.getByRole('dialog', { name: 'Undo Recorded Payment' });
    expect(dialog).toHaveTextContent('Cash payment of ₱1000.00 on 2026-10-18 (Deposit, ref GC-8817)');
    expect(dialog).toHaveTextContent('balance due goes back up by ₱1000.00');
    expect(screen.queryByText('This action cannot be undone.')).not.toBeInTheDocument();
    expect(h.paymentsRemove).not.toHaveBeenCalled();
  });

  it('takes the payment off the order and moves the figures back when confirmed', async () => {
    /*
     * The first read is the order as it stands; the read after the undo is the
     * record with the deposit gone — nothing paid, the whole ₱2,300 owed
     * again. The history's second read is the list without that row, and every
     * read after it keeps it off: the panel's effect re-lists once the fresh
     * order lands, the same re-read recording a payment triggers.
     */
    h.refreshOrder.mockResolvedValueOnce(ORDER);
    h.refreshOrder.mockResolvedValue({ ...ORDER, totalPaid: 0, balanceDue: 2300 });
    h.paymentsList.mockResolvedValueOnce(HISTORY).mockResolvedValueOnce(REMAINING);
    h.paymentsList.mockResolvedValue(REMAINING);

    renderPage();
    await screen.findByText('Deposit, ref GC-8817');

    fireEvent.click(screen.getByRole('button', { name: /^Undo Cash payment/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    // The figures the server now holds are on screen, and the server was told
    // exactly which payment to take back.
    expect(await screen.findByText('₱2300.00')).toBeInTheDocument();
    expect(h.paymentsRemove).toHaveBeenCalledWith('pay-1');
    // The deposit has left the history, the other payment stayed, and the
    // question is gone.
    expect(screen.queryByText('Deposit, ref GC-8817')).not.toBeInTheDocument();
    expect(screen.getByText('₱300.00')).toBeInTheDocument();
    expect(screen.queryByText('₱1000.00')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('leaves the payment where it was when the question is answered no', async () => {
    h.refreshOrder.mockResolvedValue(ORDER);
    h.paymentsList.mockResolvedValue(HISTORY);

    renderPage();
    await screen.findByText('Deposit, ref GC-8817');

    fireEvent.click(screen.getByRole('button', { name: /^Undo Cash payment/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(h.paymentsRemove).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Deposit, ref GC-8817')).toBeInTheDocument();
  });

  it('keeps the payment and says why when the undo is refused', async () => {
    // The server's own words, through the panel's own alert: a staff member
    // without `order_payments.delete` is told exactly that, and the row the
    // undo could not take back stays on screen.
    h.refreshOrder.mockResolvedValue(ORDER);
    h.paymentsList.mockResolvedValue(HISTORY);
    h.paymentsRemove.mockRejectedValue(new ApiError('The payment could not be deleted.', 400));

    renderPage();
    await screen.findByText('Deposit, ref GC-8817');

    fireEvent.click(screen.getByRole('button', { name: /^Undo Cash payment/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('The payment could not be deleted.')).toBeInTheDocument();
    expect(screen.getByText('Deposit, ref GC-8817')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
