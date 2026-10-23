import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { OrderCalendar, OrderCalendarEvent } from '@printsync/shared-types';
import { OrdersCalendar } from './OrdersCalendar';
import { ordersApi } from '../../api/ordersApi';

vi.mock('../../api/ordersApi', () => ({
  ordersApi: { calendar: vi.fn(), get: vi.fn() },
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
    unpaid: false,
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
  it('marks a job whose promise date has passed', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ events: [event({ dueDate: '2026-10-20' })] }),
    );
    renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    expect(chip?.className).toContain('text-ink-red-8');
    // Hue alone is not the signal: a 2px bar carries it too.
    expect(chip?.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('leaves a finished job quiet, however late it was', async () => {
    // The same rule the table's Due Date column applies: a Delivered job is not
    // overdue, it is done.
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ events: [event({ dueDate: '2026-10-20', status: 'Delivered' })] }),
    );
    renderCalendar();

    const chip = (await screen.findByText('Acme Print Co')).closest('button');
    expect(chip?.className).not.toContain('text-ink-red-8');
    expect(chip?.querySelector('[aria-hidden="true"]')).toBeNull();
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

describe('OrdersCalendar — the undated tail', () => {
  it('says how many jobs the grid cannot place', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(
      answer({ undated: { count: 3, events: [event({ id: 'u1', dueDate: undefined })] } }),
    );
    renderCalendar();

    expect(
      await screen.findByText('3 orders have no due date and are not shown here.'),
    ).toBeInTheDocument();
  });

  it('says nothing when there is nothing to say', async () => {
    vi.mocked(ordersApi.calendar).mockResolvedValue(answer());
    renderCalendar();

    await waitFor(() => expect(ordersApi.calendar).toHaveBeenCalled());
    expect(screen.queryByText(/have no due date/)).not.toBeInTheDocument();
    expect(screen.queryByText(/has no due date/)).not.toBeInTheDocument();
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
