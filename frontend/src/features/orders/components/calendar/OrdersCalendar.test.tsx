import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Order, OrderCalendar, OrderCalendarEvent, OrderStatus } from '@printsync/shared-types';
import { ApiError } from '../../../../shared/api/errors';
import { emitDataChange } from '../../../../shared/store/dataEvents';
import { OrdersCalendar } from './OrdersCalendar';
import { ordersApi } from '../../api/ordersApi';

vi.mock('../../api/ordersApi', () => ({
  ordersApi: { calendar: vi.fn(), get: vi.fn(), update: vi.fn() },
}));

/*
 * The day dialog and the day cells read the shop's currency from branding.
 *
 * One stable object, not a fresh one per call: the hook now runs in every day cell
 * — forty-two of them in a month grid — so a factory that rebuilt the object (and
 * four new `vi.fn()`s) on each call cost this file about a second of its runtime.
 * Nothing here changes, so neither should the reference. The setters are plain
 * no-ops because no test in this file asserts on them.
 */
const mockBranding = vi.hoisted(() => ({
  businessDisplayName: 'PrintSync',
  businessLogoUrl: '',
  currencySymbol: '₱',
  vatRate: 12,
  brandingError: null,
  setBusinessDisplayName: () => {},
  uploadBusinessLogo: () => {},
  setVatRate: () => {},
  setCurrencySymbol: () => {},
}));

vi.mock('../../../../app/providers/BusinessBrandingProvider', () => ({
  useBusinessBranding: () => mockBranding,
}));

/*
 * The calendar as a screen, not as arithmetic.
 *
 * What is pinned here is what a person would notice if it broke: a job landing
 * on the wrong day, a month that cannot be paged, a late job that does not read
 * as late, and — the quiet one — a job with no due date that simply vanishes.
 *
 * The clock is faked to 23 October 2026 so "today" and "overdue" mean the same
 * thing on every machine. Only `Date` is faked, so `waitFor` still runs on real
 * timers.
 */

const CURSOR = new Date(2026, 9, 23);

function event(overrides: Partial<OrderCalendarEvent> = {}): OrderCalendarEvent {
  return {
    id: 'order-1',
    customer: 'Acme Print Co',
    status: 'In Production',
    dueDate: '2026-10-28',
    date: '2026-10-24',
    amount: 1250.5,
    isCustom: true,
    updatedAt: '2026-10-24T05:00:00.000Z',
    ...overrides,
  };
}

function answer(overrides: Partial<OrderCalendar> = {}): OrderCalendar {
  return {
    from: '2026-09-27',
    to: '2026-11-07',
    anchor: 'due',
    events: [],
    undated: { count: 0, events: [] },
    ...overrides,
  };
}

function renderCalendar(overrides: Partial<Parameters<typeof OrdersCalendar>[0]> = {}) {
  const props = {
    layout: 'month' as const,
    onLayoutChange: vi.fn(),
    listView: 'custom' as const,
    onListViewChange: vi.fn(),
    cursor: CURSOR,
    onCursorChange: vi.fn(),
    anchor: 'due' as const,
    onAnchorChange: vi.fn(),
    searchTerm: '',
    onSearchTermChange: vi.fn(),
    statusFilter: 'All' as const,
    onStatusFilterChange: vi.fn(),
    unpaidOnly: false,
    onUnpaidOnlyChange: vi.fn(),
    scheduleFilter: 'all' as const,
    onScheduleFilterChange: vi.fn(),
    onOpenEvent: vi.fn(),
    ...overrides,
  };
  return { ...render(<OrdersCalendar {...props} />), props };
}

/** The cell for one day, so an assertion cannot pass by finding the chip elsewhere. */
function dayCell(key: string): HTMLElement {
  const cell = document.querySelector<HTMLElement>(`[data-date="${key}"]`);
  if (!cell) throw new Error(`no cell for ${key}`);
  return cell;
}

/**
 * jsdom has no `DataTransfer`, so a drag carries a stand-in that really stores.
 *
 * Module-level because two drag sources use it now — a chip in a cell and a chip in
 * the undated rail — and a second copy is a second thing to keep in step.
 */
function dataTransfer() {
  const held = new Map<string, string>();
  return {
    setData: (key: string, value: string) => held.set(key, value),
    getData: (key: string) => held.get(key) ?? '',
    dropEffect: 'none',
    effectAllowed: 'none',
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 23, 10, 0, 0));
  vi.mocked(ordersApi.calendar).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('OrdersCalendar — the grid', () => {
  it('draws six weeks and puts each job in the day it is due', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [event()] }));

    renderCalendar();

    expect(await screen.findByText('Acme Print Co')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-date]')).toHaveLength(42);
    // The chip is in the 28th, not merely somewhere on the page.
    expect(within(dayCell('2026-10-28')).getByText('Acme Print Co')).toBeInTheDocument();
  });

  it('names the month it is drawing', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar();
    expect(screen.getByText('October 2026')).toBeInTheDocument();
  });

  it('asks for the visible grid, not the month', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar();

    await waitFor(() => expect(ordersApi.calendar).toHaveBeenCalled());
    // 1 October 2026 is a Thursday, so October's grid opens on 27 September —
    // and a job due that week is on screen, so it has to be in the read.
    expect(ordersApi.calendar).toHaveBeenCalledWith(
      expect.objectContaining({ from: '2026-09-27', to: '2026-11-07', anchor: 'due' }),
    );
  });

  /*
   * The schedule control is shared with the list view, and the calendar is a second
   * drawing of the same board — so it has to send the filter the page is on, not
   * merely show the dropdown.
   */
  it('sends the scheduling filter the page is on', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar({ scheduleFilter: 'overdue' });

    await waitFor(() => expect(ordersApi.calendar).toHaveBeenCalled());
    expect(ordersApi.calendar).toHaveBeenCalledWith(
      expect.objectContaining({ dueToday: false, overdue: true, openOnly: false }),
    );
  });

  it('sends no scheduling filter when the control is off', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar();

    await waitFor(() => expect(ordersApi.calendar).toHaveBeenCalled());
    // All three false, never `undefined` — `ordersApi.calendar` translates these
    // into literal tokens, and the shape has to be complete for that to be safe.
    expect(ordersApi.calendar).toHaveBeenCalledWith(
      expect.objectContaining({ dueToday: false, overdue: false, openOnly: false }),
    );
  });

  it('opens the job when its chip is pressed', async () => {
    const due = event();
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [due] }));
    const { props } = renderCalendar();

    fireEvent.click(await screen.findByText('Acme Print Co'));

    // The whole chip is the button, so the click carries the event the page
    // needs to fetch the record behind it.
    expect(props.onOpenEvent).toHaveBeenCalledWith(due);
  });
});

describe('OrdersCalendar — the tone', () => {
  it('marks a job whose promise date has passed, without repainting its phase', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ events: [event({ dueDate: '2026-10-20' })] }),
    );
    renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    /*
     * Two channels, and the fill is not one of them. A late job is still a job
     * In Production, so the chip keeps its phase colour — "late AND still on the
     * press" is the combination the shop needs to see, and painting the whole
     * chip red would throw the second half away.
     */
    expect(chip?.className).toContain('text-ink-yellow-8');
    // Lateness is the bar: red, and only red.
    const bar = chip?.querySelector('[aria-hidden="true"]');
    expect(bar).not.toBeNull();
    expect(bar?.className).toContain('bg-ink-red-8');
    // And it is in words for anyone who cannot see the bar.
    expect(chip).toHaveAttribute('aria-label', 'Acme Print Co, In Production, overdue');
  });

  it('does not call a finished job late, however old its promise', async () => {
    // The same rule the table's Due Date column applies: a Delivered job is not
    // overdue, it is done.
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ events: [event({ dueDate: '2026-10-20', status: 'Delivered' })] }),
    );
    renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    expect(chip?.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(chip).toHaveAttribute('aria-label', 'Acme Print Co, Delivered');
  });

  it('names the due date in words, not as a key', async () => {
    /*
     * The tooltip is the last place the wire format reached a person: it said
     * "due 2026-10-28", which is a key, not a date anyone reads back to a
     * customer. The weekday is the part a promise is actually made in, and the
     * raw form threw it away.
     */
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ events: [event({ dueDate: '2026-10-28' })] }),
    );
    renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    expect(chip).toHaveAttribute('title', expect.stringContaining('due Wednesday, 28 October 2026'));
    expect(chip).not.toHaveAttribute('title', expect.stringContaining('2026-10-28'));
  });
});

/*
 * The phase colours, pinned as an ANSWER rather than read back off the mapping.
 *
 * Importing `PHASE_FAMILY` here would make the test tautological — it would agree
 * with any table, including a wrong one. The six pairs below are the decision, so
 * a colour can only change by changing this list too.
 */
const EXPECTED_PHASE_COLOURS: ReadonlyArray<[OrderStatus, string]> = [
  ['Pending', 'orange'],
  ['Designing', 'purple'],
  ['In Production', 'yellow'],
  ['Ready for Pickup', 'blue'],
  ['Completed', 'green'],
  ['Delivered', 'teal'],
];

describe('OrdersCalendar — the phase colours', () => {
  function renderOneOfEach() {
    // One job per phase, on its own day, so each chip can be found by its name.
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({
        events: EXPECTED_PHASE_COLOURS.map(([status], index) =>
          event({
            id: `order-${index}`,
            customer: `Co ${status}`,
            status,
            dueDate: `2026-10-${String(5 + index).padStart(2, '0')}`,
          }),
        ),
      }),
    );
    return renderCalendar();
  }

  it('gives every phase its own colour', async () => {
    renderOneOfEach();

    for (const [status, family] of EXPECTED_PHASE_COLOURS) {
      const chip = (await screen.findByText(`Co ${status}`)).closest('button');
      expect(chip?.className, `${status} should be ${family}`).toContain(`text-ink-${family}-`);
    }
  });

  it('never paints a phase red, because red means late', async () => {
    renderOneOfEach();

    for (const [status] of EXPECTED_PHASE_COLOURS) {
      const chip = (await screen.findByText(`Co ${status}`)).closest('button');
      // No phase may borrow the lateness colour; a red chip would make the
      // overdue bar meaningless the first time it appeared next to one.
      expect(chip?.className, `${status} must not be red`).not.toContain('text-ink-red');
    }
  });

  it('spells the colours out in a legend, so the grid is not colour-only', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar();

    const legend = await screen.findByRole('list', { name: 'Work phase colours' });
    for (const [status] of EXPECTED_PHASE_COLOURS) {
      expect(within(legend).getByText(status)).toBeInTheDocument();
    }
  });
});

describe('OrdersCalendar — paging', () => {
  it('steps a month at a time and reports the new period upward', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    const { props } = renderCalendar();

    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(props.onCursorChange).toHaveBeenCalledWith(new Date(2026, 10, 23));

    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(props.onCursorChange).toHaveBeenCalledWith(new Date(2026, 8, 23));
  });

  it('will not offer Today while this month is already on screen', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar();
    expect(screen.getByRole('button', { name: 'Today' })).toBeDisabled();
  });

  it('offers Today once the reader has paged away', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    const { props } = renderCalendar({ cursor: new Date(2026, 7, 15) });

    const today = screen.getByRole('button', { name: 'Today' });
    expect(today).toBeEnabled();

    fireEvent.click(today);
    expect(props.onCursorChange).toHaveBeenCalledWith(CURSOR);
  });
});

/*
 * Jumping to a month that is not one arrow away.
 *
 * The arrows are right for reading forwards and useless for getting to a job
 * promised in March: from October that was five presses and a good memory. The
 * title is the trigger now, and what is pinned here is only what a reader would
 * notice — that it opens, that picking a month moves the calendar there, that the
 * year can be stepped without a second grid, and that the month already on screen
 * says so.
 *
 * The picker is a dialog rather than a popover on the title (ERPNext hangs an
 * air-datepicker there), because the app has no generic popover primitive and
 * `Modal` already owns focus, Escape and the scrim. Its placement is the part
 * jsdom cannot verify, which is one more reason not to hand-roll it.
 */
describe('OrdersCalendar — jumping to a month', () => {
  /** The title, which is the picker's trigger. */
  const trigger = () => screen.getByRole('button', { name: /jump to a month/i });

  it('opens a picker from the title, listing a year of months', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar();

    fireEvent.click(trigger());

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Jump to a month')).toBeInTheDocument();
    // Twelve, not eleven or thirteen: the year stepper moves the set, it does not
    // change its size.
    expect(within(dialog).getAllByRole('button', { name: /^[A-Z][a-z]+ 2026$/ })).toHaveLength(12);
  });

  it('moves the calendar to the month that was picked, and closes', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    const { props } = renderCalendar();

    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('button', { name: 'March 2026' }));

    // The 1st, so the cursor names a day inside the month and the grid follows.
    expect(props.onCursorChange).toHaveBeenCalledWith(new Date(2026, 2, 1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('steps a year at a time rather than paging twelve months', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    const { props } = renderCalendar();

    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('button', { name: 'Next year' }));
    fireEvent.click(screen.getByRole('button', { name: 'March 2027' }));

    expect(props.onCursorChange).toHaveBeenCalledWith(new Date(2027, 2, 1));
  });

  it('marks the month already on screen, and picking it moves nothing', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    const { props } = renderCalendar();

    fireEvent.click(trigger());

    const current = screen.getByRole('button', { name: 'October 2026' });
    expect(current).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'September 2026' })).not.toHaveAttribute(
      'aria-current',
    );

    // The period on screen already — not a jump, and not worth a URL param.
    fireEvent.click(current);
    expect(props.onCursorChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('is offered on the week too', async () => {
    // The same trigger, and the same landing: the week containing the 1st, which
    // the week's own title then states outright.
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    const { props } = renderCalendar({ layout: 'week' });

    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('button', { name: 'March 2026' }));

    expect(props.onCursorChange).toHaveBeenCalledWith(new Date(2026, 2, 1));
  });
});

/*
 * How much work a day holds.
 *
 * A cell used to answer "which jobs" and nothing else, so "is Thursday
 * overloaded?" could only be answered by counting chips by eye across six rows.
 * The total is already in the payload — `amount` was read by the day dialog alone
 * — so this adds a fact without a request and without a row.
 *
 * Two things are pinned beyond the arithmetic: a day with no work says nothing
 * (an empty cell keeps its exact shape), and the figure counts the search
 * matches, because a filter that narrowed the chips but not the number beside
 * them would make the two disagree on one screen.
 */
describe('OrdersCalendar — how much work a day holds', () => {
  it('counts the day and adds up what it is worth', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({
        events: [
          event({ id: 'a', customer: 'Acme Print Co', dueDate: '2026-10-28', amount: 1250.5 }),
          event({ id: 'b', customer: 'Bayan Press', dueDate: '2026-10-28', amount: 744.5 }),
        ],
      }),
    );
    renderCalendar();

    await screen.findByText('Acme Print Co');
    // Count first, then the money — four jobs is four set-ups whatever they cost.
    expect(within(dayCell('2026-10-28')).getByText('2 · ₱1,995')).toBeInTheDocument();
  });

  it('says nothing on a day with no work', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ events: [event({ dueDate: '2026-10-28' })] }),
    );
    renderCalendar();

    await screen.findByText('Acme Print Co');
    expect(within(dayCell('2026-10-27')).queryByText(/· ₱/)).not.toBeInTheDocument();
  });

  it('totals what the search kept, not the whole day', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({
        events: [
          event({ id: 'a', customer: 'Acme Print Co', dueDate: '2026-10-28', amount: 1000 }),
          event({ id: 'b', customer: 'Bayan Press', dueDate: '2026-10-28', amount: 500 }),
        ],
      }),
    );
    renderCalendar({ searchTerm: 'acme' });

    await screen.findByText('Acme Print Co');
    // The same rule `+N more` follows: what is drawn is what is counted.
    expect(within(dayCell('2026-10-28')).getByText('1 · ₱1,000')).toBeInTheDocument();
  });

  it('totals each column of the week too, in its header', async () => {
    // The header, not the body: a figure that scrolled with the chips would leave
    // the reader unable to compare seven columns at once. The 22nd, because the
    // week on screen around the 23rd runs from the 18th to the 24th.
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ events: [event({ dueDate: '2026-10-22', amount: 1250.5 })] }),
    );
    renderCalendar({ layout: 'week' });

    const header = await screen.findByRole('columnheader', { name: /Thu/ });
    expect(header).toHaveTextContent('1 · ₱1,251');
  });
});

/*
 * The jobs a due-date calendar cannot place — the rail.
 *
 * This used to be one sentence and a "Show them" button that opened a dialog:
 * honest, and a dead end. The reader could see that three jobs had no promise date
 * and still had no way to give them one from this screen. The rail is that tail as
 * real chips, so the shop's actual move — "this one is due Thursday" — is a drag,
 * and it reuses the confirm dialog the grid already asks with.
 *
 * What is pinned: the chips are there and are the same chip a cell draws, a drop
 * resolves the job from the TAIL (which is in no window, so it is the one kind of
 * chip that arrives from outside `events`), clicking one opens it, and the count
 * still cannot contradict the list when the search narrows it.
 */
describe('OrdersCalendar — the undated tail', () => {
  /** Three undated jobs, as the server sends them. */
  function tail() {
    return {
      count: 3,
      events: [
        event({ id: 'u1', customer: 'Acme Print Co', dueDate: undefined }),
        event({ id: 'u2', customer: 'Bayan Press', dueDate: undefined }),
        event({ id: 'u3', customer: 'Cebu Signs', dueDate: undefined }),
      ],
    };
  }

  it('lists the jobs the grid cannot place, as chips', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ undated: tail() }));
    renderCalendar();

    // All three, not a count of them: the rail IS the tail.
    expect(await screen.findByText('Acme Print Co')).toBeInTheDocument();
    expect(screen.getByText('Bayan Press')).toBeInTheDocument();
    expect(screen.getByText('Cebu Signs')).toBeInTheDocument();
    expect(screen.getByText(/^3 orders · drag one onto a day/)).toBeInTheDocument();
    // The old sentence said they were missing. They are not.
    expect(screen.queryByText(/not shown here/)).not.toBeInTheDocument();
  });

  it('says nothing when there is nothing to say', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar();

    await waitFor(() => expect(ordersApi.calendar).toHaveBeenCalled());
    expect(screen.queryByText('No due date')).not.toBeInTheDocument();
  });

  it('opens the job when its rail chip is pressed', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ undated: tail() }));
    const { props } = renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    if (!chip) throw new Error('no chip');
    fireEvent.click(chip);

    expect(props.onOpenEvent).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }));
  });

  it('schedules a job dragged from the rail onto a day', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ undated: tail() }));
    renderCalendar();

    const chip = (await screen.findByText('Bayan Press')).closest('button');
    if (!chip) throw new Error('no chip');
    const carried = dataTransfer();
    fireEvent.dragStart(chip, { dataTransfer: carried });
    fireEvent.dragOver(dayCell('2026-11-02'), { dataTransfer: carried });
    fireEvent.drop(dayCell('2026-11-02'), { dataTransfer: carried });

    // The same question the grid asks — the job is resolved from the TAIL, which
    // is the part that would silently fail if the drop only searched the window.
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Bayan Press/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('New promise date')).toHaveValue('2026-11-02');
    expect(ordersApi.update).not.toHaveBeenCalled();
  });

  it('narrows the rail by the search, and counts what it actually lists', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ undated: tail() }));
    renderCalendar({ searchTerm: 'acme' });

    // The total stays visible; the matching figure is what is in the rail.
    expect(await screen.findByText(/3 orders · 1 matching “acme”/)).toBeInTheDocument();
    expect(screen.getByText('Acme Print Co')).toBeInTheDocument();
    expect(screen.queryByText('Bayan Press')).not.toBeInTheDocument();
  });

  it('does not offer a list it already knows will be empty', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ undated: tail() }));
    renderCalendar({ searchTerm: 'nothing matches this' });

    expect(await screen.findByText(/3 orders · none matching “nothing matches this”/)).toBeInTheDocument();
    // A button that opens an empty dialog is the same non-answer as a wrong count.
    expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();
  });

  it('shows the first few, and a way to see the rest', async () => {
    const many = Array.from({ length: 10 }, (_, index) =>
      event({ id: `u${index}`, customer: `Job ${index}`, dueDate: undefined }),
    );
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ undated: { count: 10, events: many } }),
    );
    renderCalendar();

    // Eight fit; the rail is a work surface, not a list, so it does not grow to the
    // length of the tail and push the grid off the screen.
    await screen.findByText('Job 0');
    expect(screen.queryByText('Job 8')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show all 10' }));
    expect(within(screen.getByRole('dialog')).getByText('Job 9')).toBeInTheDocument();
  });

  it('admits when it is only showing a page of the tail', async () => {
    // The preview is capped at 100 rows, so a longer tail has to say so rather
    // than letting the dialog look like the whole set.
    const firstHundred = Array.from({ length: 100 }, (_, index) =>
      event({ id: `u${index}`, customer: `Job ${index}`, dueDate: undefined }),
    );
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ undated: { count: 120, events: firstHundred } }),
    );
    renderCalendar();

    fireEvent.click(await screen.findByRole('button', { name: 'Show all 100' }));
    expect(
      within(screen.getByRole('dialog')).getByText('Showing the first 100 of 120.'),
    ).toBeInTheDocument();
  });
});

/*
 * A change made somewhere else.
 *
 * The calendar reads its own window rather than the orders store, so before this
 * it had no way to hear that the board had moved: a colleague advancing a job to
 * Delivered left the chip saying "In Production" until the reader paged or
 * remounted. `dataEvents` is the bus that exists for exactly this reader.
 */
describe('OrdersCalendar — a change made elsewhere', () => {
  it('re-reads the window when the board is announced as changed', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [event()] }));
    renderCalendar();
    await screen.findByText('Acme Print Co');
    expect(ordersApi.calendar).toHaveBeenCalledTimes(1);

    act(() => emitDataChange('orders'));

    await waitFor(() => expect(ordersApi.calendar).toHaveBeenCalledTimes(2));
  });

  it('ignores a domain that cannot put a job on another day', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [event()] }));
    renderCalendar();
    await screen.findByText('Acme Print Co');

    act(() => emitDataChange('inventory'));

    // A stock level moving does not move a promise date.
    expect(ordersApi.calendar).toHaveBeenCalledTimes(1);
  });
});

describe('OrdersCalendar — a failed read', () => {
  it('says so instead of showing an empty month', async () => {
    vi.mocked(ordersApi.calendar).mockRejectedValue(new Error('offline'));
    renderCalendar();

    // An empty grid and an unread grid look identical, and only one of them
    // means "nothing is due".
    expect(await screen.findByText('The calendar could not be loaded')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-date]')).toHaveLength(0);
  });

  it('reads again when the reader asks it to', async () => {
    vi.mocked(ordersApi.calendar)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(answer({ events: [event()] }));

    renderCalendar();
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Acme Print Co')).toBeInTheDocument();
  });
});

/*
 * P2: the week, the anchor, the overflow and the filters.
 *
 * The filters are the part worth a comment. A calendar that applies the board's
 * status filter while showing no control for it is a screen that lies about what
 * it is showing — the list is the same list, so the ways of narrowing it have to
 * be visible here too.
 */
describe('OrdersCalendar — the week', () => {
  it('draws seven days, not forty-two', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar({ layout: 'week' });

    await waitFor(() => expect(ordersApi.calendar).toHaveBeenCalled());
    expect(document.querySelectorAll('[data-date]')).toHaveLength(7);
  });

  it('names the week it is drawing', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar({ layout: 'week' });
    // 23 October 2026 is a Friday, so the week runs Sunday 18 to Saturday 24.
    expect(screen.getByText('Oct 18 – 24, 2026')).toBeInTheDocument();
  });

  it('steps a week at a time', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    const { props } = renderCalendar({ layout: 'week' });

    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(props.onCursorChange).toHaveBeenCalledWith(new Date(2026, 9, 30));

    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(props.onCursorChange).toHaveBeenCalledWith(new Date(2026, 9, 16));
  });
});

describe('OrdersCalendar — the anchor', () => {
  it('shows which date is placing the jobs, and reports a change', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    const { props } = renderCalendar();

    const trigger = screen.getByRole('button', { name: 'Place orders by' });
    expect(trigger).toHaveTextContent('By due date');

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'By order date' }));
    expect(props.onAnchorChange).toHaveBeenCalledWith('created');
  });

  it('asks the server for the other column when the anchor moves', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ anchor: 'created' }));
    renderCalendar({ anchor: 'created' });

    await waitFor(() => expect(ordersApi.calendar).toHaveBeenCalled());
    expect(ordersApi.calendar).toHaveBeenCalledWith(expect.objectContaining({ anchor: 'created' }));
  });

  it('shows no undated rail when jobs are placed by order date', async () => {
    // Every order has the day it was taken, so there is no invisible tail to show
    // — and a rail claiming otherwise would invent a problem.
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ anchor: 'created', undated: { count: 3, events: [] } }),
    );
    renderCalendar({ anchor: 'created' });

    await waitFor(() => expect(ordersApi.calendar).toHaveBeenCalled());
    expect(screen.queryByText('No due date')).not.toBeInTheDocument();
  });
});

describe('OrdersCalendar — a day with more than a cell can hold', () => {
  const busy = ['a', 'b', 'c', 'd'].map((id, index) =>
    event({ id, customer: `Customer ${id}`, dueDate: '2026-10-28', amount: index * 10 }),
  );

  it('shows three and counts the rest', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: busy }));
    renderCalendar();

    await screen.findByText('Customer a');
    const cell = within(dayCell('2026-10-28'));
    expect(cell.getByText('Customer c')).toBeInTheDocument();
    // The fourth is not silently dropped — it is counted, and one click away.
    expect(cell.queryByText('Customer d')).not.toBeInTheDocument();
    expect(cell.getByText('+1 more')).toBeInTheDocument();
  });

  it('opens the whole day when the overflow is pressed', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: busy }));
    renderCalendar();

    fireEvent.click(await screen.findByRole('button', { name: 'Show all 4 orders on 2026-10-28' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Wednesday, 28 October 2026')).toBeInTheDocument();
    expect(within(dialog).getByText('Customer d')).toBeInTheDocument();
  });

  /*
   * This used to pin "the footnote offers a way to see the undated jobs". The
   * footnote is gone: the rail lists them outright, and the tail's own suite
   * (`the undated tail`, below) pins that more strongly — the chips are visible,
   * draggable, and the dialog is still reachable when the tail is longer than the
   * rail. A second copy here would only re-test the same wiring.
   */
});

describe('OrdersCalendar — narrowing the list', () => {
  it('offers the same status and payment filters the table does', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar();

    // Without these the board's filters would still apply — the page passes them
    // through — while nothing on screen said so.
    expect(screen.getByRole('combobox', { name: 'Filter by status' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter by payment' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search...')).toBeInTheDocument();
  });

  it('sends the chosen status to the server with the window', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar({ statusFilter: 'In Production' });

    await waitFor(() => expect(ordersApi.calendar).toHaveBeenCalled());
    expect(ordersApi.calendar).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'In Production' }),
    );
  });

  it('narrows the grid to what the search matches', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({
        events: [
          event({ id: 'order-1', customer: 'Acme Print Co' }),
          event({ id: 'order-2', customer: 'Beta Signs' }),
        ],
      }),
    );
    renderCalendar({ searchTerm: 'acme' });

    expect(await screen.findByText('Acme Print Co')).toBeInTheDocument();
    expect(screen.queryByText('Beta Signs')).not.toBeInTheDocument();
  });

  it('counts the overflow against the MATCHES, not the whole day', async () => {
    // Four jobs on the day, one of which matches. A "+3 more" here would send the
    // reader to a list of three jobs the search had already excluded.
    const day = [
      event({ id: 'order-1', customer: 'Acme Print Co', dueDate: '2026-10-28' }),
      event({ id: 'order-2', customer: 'Beta Signs', dueDate: '2026-10-28' }),
      event({ id: 'order-3', customer: 'Gamma Ltd', dueDate: '2026-10-28' }),
      event({ id: 'order-4', customer: 'Delta Co', dueDate: '2026-10-28' }),
    ];
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: day }));
    renderCalendar({ searchTerm: 'acme' });

    expect(await screen.findByText('Acme Print Co')).toBeInTheDocument();
    expect(within(dayCell('2026-10-28')).queryByText(/more/)).not.toBeInTheDocument();
  });
});

/*
 * Rescheduling by drag.
 *
 * The gesture is the easy part; what these pin is that it never writes on its
 * own. A drop only ever PROPOSES a move — the dialog is asked, and the version
 * the grid was drawn from travels with the answer, so a drag that lands on top of
 * someone else's edit is refused rather than silently overwriting it.
 */
describe('OrdersCalendar — rescheduling by drag', () => {
  const job = event({ id: 'order-1', customer: 'Acme Print Co', dueDate: '2026-10-28' });

  async function dragTo(dayKey: string) {
    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    if (!chip) throw new Error('no chip');
    const carried = dataTransfer();
    fireEvent.dragStart(chip, { dataTransfer: carried });
    fireEvent.dragOver(dayCell(dayKey), { dataTransfer: carried });
    fireEvent.drop(dayCell(dayKey), { dataTransfer: carried });
  }

  it('asks before writing, and names both days in full', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [job] }));
    renderCalendar();

    await dragTo('2026-11-02');

    const dialog = screen.getByRole('dialog');
    // Spelled out, not a bare key: the weekday is what the reader is checking.
    expect(within(dialog).getByText(/Currently due Wednesday, 28 October 2026/)).toBeInTheDocument();
    // The dropped day arrives in the field, so it can be corrected before writing.
    expect(within(dialog).getByLabelText('New promise date')).toHaveValue('2026-11-02');
    expect(ordersApi.update).not.toHaveBeenCalled();
  });

  it('writes the date with the version the grid was drawn from', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [job] }));
    vi.mocked(ordersApi.update).mockResolvedValue({ id: 'order-1' } as Order);
    renderCalendar();

    await dragTo('2026-11-02');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move job' }));

    await waitFor(() => expect(ordersApi.update).toHaveBeenCalled());
    // `{ dueDate }` and nothing else: a request carrying content would be a content
    // edit, and would be refused on any job the floor has started.
    expect(ordersApi.update).toHaveBeenCalledWith(
      'order-1',
      { dueDate: '2026-11-02' },
      '2026-10-24T05:00:00.000Z',
    );
  });

  it('keeps the question open with the server’s own words when the move is refused', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [job] }));
    vi.mocked(ordersApi.update).mockRejectedValue(
      new ApiError('This order changed while you were looking at it. Reload and try again.', 409),
    );
    renderCalendar();

    await dragTo('2026-11-02');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move job' }));

    expect(await screen.findByText(/changed while you were looking at it/)).toBeInTheDocument();
    // Still open: the cashier has to be able to read what happened.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('does not ask when a job is dropped back on its own day', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [job] }));
    renderCalendar();

    await dragTo('2026-10-28');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('offers no drag at all when the board is plotted by order date', async () => {
    // Dropping there would claim the job was TAKEN on that day, and the one field a
    // drop can honestly change is the promise date.
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ anchor: 'created', events: [job] }));
    renderCalendar({ anchor: 'created' });

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    expect(chip).not.toHaveAttribute('draggable', 'true');
  });

  it('offers no drag on a job whose promise has already been kept', async () => {
    /*
     * The server would accept this write — since 2026-10-23 a due date is
     * scheduling, not content, so a `{ dueDate }`-only PATCH passes the phase gate
     * at every phase. That is exactly why the board has to refuse: a Delivered
     * job's promise is in the past tense, and moving it would rewrite history
     * rather than schedule anything.
     */
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ events: [event({ status: 'Delivered' })] }),
    );
    renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    expect(chip).not.toHaveAttribute('draggable', 'true');
    // The keyboard path is the same affordance, so it goes with it.
    expect(chip).not.toHaveAttribute('aria-keyshortcuts');
  });
});

/*
 * The keyboard path.
 *
 * A drag is pointer-only, so without this the feature is unusable to anyone who
 * cannot drag — and the dialog is the same one, with the date in a field, so
 * there is no second write path to keep in step.
 */
describe('OrdersCalendar — rescheduling from the keyboard', () => {
  const job = event({ id: 'order-1', customer: 'Acme Print Co', dueDate: '2026-10-28' });

  it('opens the same question on M, on the date the job already has', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [job] }));
    renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    if (!chip) throw new Error('no chip');
    fireEvent.keyDown(chip, { key: 'm' });

    const dialog = screen.getByRole('dialog');
    // Opens on the CURRENT date, not today: the reader is moving a promise, not
    // setting one from scratch.
    expect(within(dialog).getByLabelText('New promise date')).toHaveValue('2026-10-28');
    expect(ordersApi.update).not.toHaveBeenCalled();
  });

  it('writes the date that was typed', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [job] }));
    vi.mocked(ordersApi.update).mockResolvedValue({ id: 'order-1' } as Order);
    renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    if (!chip) throw new Error('no chip');
    fireEvent.keyDown(chip, { key: 'm' });

    const field = within(screen.getByRole('dialog')).getByLabelText('New promise date');
    fireEvent.change(field, { target: { value: '2026-11-09' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move job' }));

    await waitFor(() => expect(ordersApi.update).toHaveBeenCalled());
    expect(ordersApi.update).toHaveBeenCalledWith(
      'order-1',
      { dueDate: '2026-11-09' },
      '2026-10-24T05:00:00.000Z',
    );
  });

  it('will not write a date the job already has', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [job] }));
    renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    if (!chip) throw new Error('no chip');
    fireEvent.keyDown(chip, { key: 'm' });

    // The field opens on the current date, so the primary action starts dead —
    // there is nothing to confirm until something changes.
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move job' })).toBeDisabled();
  });

  it('ignores M with a modifier held, so browser shortcuts still work', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [job] }));
    renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    if (!chip) throw new Error('no chip');
    fireEvent.keyDown(chip, { key: 'm', ctrlKey: true });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('will not open the question for a job that is already finished', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ events: [event({ status: 'Completed' })] }),
    );
    renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    if (!chip) throw new Error('no chip');
    fireEvent.keyDown(chip, { key: 'm' });

    // No drag, so no keyboard twin of it either — the same rule, one affordance.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

/*
 * Moving a job without dragging it.
 *
 * HTML5 drag-and-drop does not fire on touch at all, so on a tablet a chip could be
 * tapped but never carried — and the keyboard's `M` needs a keyboard, which a
 * tablet does not have. The tap path is: tap a day to open its list, tap Move on
 * the row, pick the date. Same `OrderDueDateConfirmDialog`, same write, one tap
 * more than a drag.
 *
 * A cell is a pointer convenience, not a control: it is not focusable and claims
 * no role, so the 42-cell grid gains no tab stops, and every job inside is still
 * reachable by keyboard through its own chip. What is pinned here is that the tap
 * lands on the right thing (a chip still opens the job, not the day), that the
 * row's action goes through the one gate a move has to pass, and that it is not
 * offered where a move would be dishonest.
 */
describe('OrdersCalendar — moving without a drag', () => {
  const job = event({ id: 'order-1', customer: 'Acme Print Co', dueDate: '2026-10-28' });
  const moveButton = (name = 'Acme Print Co') =>
    screen.queryByRole('button', { name: `Move ${name} to another day` });

  it('opens the day when its cell is tapped, with a Move on the row', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [job] }));
    renderCalendar();

    await screen.findByText('Acme Print Co');
    fireEvent.click(dayCell('2026-10-28'));

    const dialog = screen.getByRole('dialog');
    // The day, spelled out — the reader has to know which day they tapped.
    expect(within(dialog).getByText('Wednesday, 28 October 2026')).toBeInTheDocument();
    expect(moveButton()).toBeInTheDocument();
  });

  it('opens the job when the tap lands on a chip, not the day', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [job] }));
    const { props } = renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    if (!chip) throw new Error('no chip');
    fireEvent.click(chip);

    expect(props.onOpenEvent).toHaveBeenCalledWith(expect.objectContaining({ id: 'order-1' }));
    // The click bubbled to the cell, and the cell left it alone.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('moves the job from the day list, through the same question a drag asks', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [job] }));
    renderCalendar();

    await screen.findByText('Acme Print Co');
    fireEvent.click(dayCell('2026-10-28'));
    fireEvent.click(moveButton() as HTMLElement);

    // The list closed and the confirm dialog took over, on the date the job has —
    // so the tap path and the drag path cannot drift apart.
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Currently due Wednesday, 28 October 2026/)).toBeInTheDocument();
    expect(ordersApi.update).not.toHaveBeenCalled();
  });

  it('does the same from a week column', async () => {
    // The week around the 23rd runs from the 18th to the 24th.
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ events: [event({ customer: 'Bayan Press', dueDate: '2026-10-22' })] }),
    );
    renderCalendar({ layout: 'week' });

    await screen.findByText('Bayan Press');
    fireEvent.click(dayCell('2026-10-22'));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(moveButton('Bayan Press')).toBeInTheDocument();
  });

  it('offers no move on a board plotted by order date', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ anchor: 'created', events: [job] }));
    renderCalendar({ anchor: 'created' });

    await screen.findByText('Acme Print Co');
    fireEvent.click(dayCell('2026-10-28'));

    // The day still opens — knowing what is in a day is always worth a tap.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(moveButton()).not.toBeInTheDocument();
  });

  it('offers no move on a job whose promise has been kept', async () => {
    // The same gate the chip applies. A second surface onto an action is exactly
    // where its gate gets forgotten, so this one asks `canReschedule` itself.
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ events: [event({ status: 'Delivered', dueDate: '2026-10-28' })] }),
    );
    renderCalendar();

    await screen.findByText('Acme Print Co');
    fireEvent.click(dayCell('2026-10-28'));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(moveButton()).not.toBeInTheDocument();
  });
});

describe('OrdersCalendar — a period with nothing in it', () => {
  it('says the period is empty rather than leaving the grid to imply it', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar();

    expect(await screen.findByText('No orders are due in this period.')).toBeInTheDocument();
  });

  it('says the search found nothing, and quotes what was searched for', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar({ searchTerm: 'acme' });

    expect(await screen.findByText(/No orders match “acme” in this period\./)).toBeInTheDocument();
  });

  it('says nothing of the sort while there is still work on screen', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer({ events: [event()] }));
    renderCalendar();

    await screen.findByText('Acme Print Co');
    expect(screen.queryByText(/in this period/)).not.toBeInTheDocument();
  });
});
