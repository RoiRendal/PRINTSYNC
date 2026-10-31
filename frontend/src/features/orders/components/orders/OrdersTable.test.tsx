import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { OrdersTable } from './OrdersTable';
import { useRowSelection } from '../../../../shared/hooks/useRowSelection';
import type { ViewShape } from '../../../../shared/components/ui';
import { makeOrder } from '../../../../test/fixtures';
import type { Order, OrderStatus } from '../../types';
import type { Branch } from '@printsync/shared-types';

/*
 * Regression cover for "every phase wears its own colour, and no two agree".
 *
 * This file has now pinned the opposite of what it pins, so the history is worth
 * keeping. From 2026-10-04 to 2026-10-24 a work phase deliberately carried **no**
 * colour: the manager's professor had asked for the words alone to name the
 * phase, the status-to-colour helper was deleted, and this test existed to catch
 * someone writing a hue back in by hand.
 *
 * On 2026-10-24 the manager retracted that rule and asked for colour back — with
 * a condition stricter than the original: *every* phase gets a *different*
 * colour, and no two may share one. So the guard changed with the rule. It no
 * longer asserts "no hue"; it asserts six phases resolve to six distinct hues,
 * which is a stronger claim and the one the decision actually makes.
 *
 * Red is excluded on purpose: it is the board's lateness signal, and the Due Date
 * cell in the very next column spends it on that. A phase painted red would make
 * "late" and "Designing" the same colour, and the colour would stop meaning
 * either.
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
/*
 * Every family a phase may wear, plus the ones it may not — the pattern is used
 * to read a tone back off a class name, so it has to cover the whole vocabulary
 * rather than only the six in use. A phase that quietly gained `red` would then
 * be caught rather than silently unmatched.
 */
/**
 * The colour family a pill actually wears.
 *
 * Not the first hue in the class string: every `Badge` carries
 * `border-[var(--color-outline-gray-1)]`, so a naive match reads "gray" off the
 * border of all six and the distinctness assertion below passes while proving
 * nothing. The tint or the ink is the only honest place to read it from.
 */
const TONE = /--color-surface-([a-z]+)-\d|text-ink-([a-z]+)-\d/;

function toneOf(className: string): string | undefined {
  const match = TONE.exec(className);
  return match?.[1] ?? match?.[2];
}

/** Stands in for the page, which owns the tick state — as `OrdersPage` does. */
function Harness({
  orders,
  onStatusFilterChange = vi.fn(),
  onUnpaidOnlyChange = vi.fn(),
  onDateFromChange = vi.fn(),
  onDateToChange = vi.fn(),
  onListViewChange = vi.fn(),
  onLayoutChange = vi.fn(),
  onDeleteSelected = vi.fn(),
  onArchiveSelected = vi.fn(),
  listView = 'custom',
  dateFrom = '',
  dateTo = '',
  branchControl,
}: {
  orders: Order[];
  onStatusFilterChange?: (value: OrderStatus | 'All') => void;
  onUnpaidOnlyChange?: (unpaidOnly: boolean) => void;
  onDateFromChange?: (value: string) => void;
  onDateToChange?: (value: string) => void;
  onListViewChange?: (view: 'custom' | 'retail' | 'archived') => void;
  onLayoutChange?: (shape: ViewShape) => void;
  onDeleteSelected?: () => void;
  onArchiveSelected?: () => void;
  listView?: 'custom' | 'retail' | 'archived';
  dateFrom?: string;
  dateTo?: string;
  branchControl?: {
    value: string | undefined;
    onChange: (value: string | undefined) => void;
    branches: readonly Branch[];
    ownBranchId: string | null;
  };
}) {
  const selection = useRowSelection(orders.map((entry) => entry.id));
  return (
    <OrdersTable
      orders={orders}
      listView={listView}
      onListViewChange={onListViewChange}
      layout="list"
      onLayoutChange={onLayoutChange}
      searchTerm=""
      onSearchTermChange={vi.fn()}
      statusFilter="All"
      onStatusFilterChange={onStatusFilterChange}
      unpaidOnly={false}
      onUnpaidOnlyChange={onUnpaidOnlyChange}
      scheduleFilter="all"
      onScheduleFilterChange={vi.fn()}
      branchControl={branchControl}
      dateFrom={dateFrom}
      onDateFromChange={onDateFromChange}
      dateTo={dateTo}
      onDateToChange={onDateToChange}
      onSelectOrder={vi.fn()}
      onNewOrder={vi.fn()}
      onRefresh={vi.fn()}
      onDeleteSelected={onDeleteSelected}
      onArchiveSelected={onArchiveSelected}
      selection={selection}
    />
  );
}

describe('OrdersTable — every phase wears its own colour, as a pill', () => {
  it('gives the six phases six different tones, none of them red', () => {
    render(<Harness orders={PHASES.map((phase) => makeOrder({ id: `ORD-${phase}`, status: phase }))} />);

    /*
      Scoped to the table's rows. The status dropdown in the toolbar carries
      the same words as its options, so a whole-document query would find the
      phases twice — once as a row's own text and once as a native `<option>`
      the stylesheet never reaches. The row's cell is what is being pinned.
    */
    const rows = within(screen.getByRole('table')).getAllByRole('row');

    const tones = PHASES.map((phase, index) => {
      const pill = within(rows[index + 1]!).getByText(phase);
      const tone = toneOf(pill.className);
      // Named in the failure: "expected undefined to be truthy" would not say
      // which phase lost its colour.
      expect(tone, `${phase} renders with no colour at all`).toBeTruthy();
      return tone;
    });

    // The manager's condition, not a matter of taste: six phases, six colours.
    expect(new Set(tones).size).toBe(PHASES.length);
    // Red is lateness on this board, and no phase may borrow it.
    expect(tones).not.toContain('red');
  });

  it('draws the phase as a pill, the way the production detail does', () => {
    /*
      The manager's ask of 2026-10-24: the table's phase should look like the one
      on the order's own record. So the shape is pinned as well as the colour — a
      regression to plain coloured text would still pass the distinctness check
      above, because text can be six distinct hues too.
    */
    render(<Harness orders={[makeOrder({ id: 'ORD-1', status: 'In Production' })]} />);

    // Scoped to the table: the status dropdown carries the same words as an
    // `<option>`, which the stylesheet never reaches.
    const pill = within(screen.getByRole('table')).getByText('In Production');
    expect(pill.className).toContain('rounded-[var(--radius-pill)]');
    // And the phase's own family, which the manager set on the same day:
    // `In Production` is yellow, and `Pending` took over its orange.
    expect(pill.className).toContain('--color-surface-yellow-2');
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
    fireEvent.click(screen.getByRole('button', { name: /More filters/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by payment' }), { target: { value: 'unpaid' } });

    expect(onStatusFilterChange).toHaveBeenCalledWith('Designing');
    expect(onUnpaidOnlyChange).toHaveBeenCalledWith(true);
  });

  it('reports the payment filter as off when "All orders" is chosen', () => {
    const onUnpaidOnlyChange = vi.fn();
    render(<Harness orders={[]} onUnpaidOnlyChange={onUnpaidOnlyChange} />);

    fireEvent.click(screen.getByRole('button', { name: /More filters/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by payment' }), { target: { value: 'all' } });

    expect(onUnpaidOnlyChange).toHaveBeenCalledWith(false);
  });
});

/*
 * The date range, pinned at the component level.
 *
 * The pair used to sit in a row of its own above the card; it now renders in
 * the toolbar beside the search box, so what these guard is that the move kept
 * the wiring: the fields report whole dates to the page, the clear control
 * only appears once a date is set, and clearing empties BOTH ends rather than
 * the one that happened to be focused.
 */
describe('OrdersTable — the date range reports its changes', () => {
  it('hands a typed date in each field back to the page', () => {
    const onDateFromChange = vi.fn();
    const onDateToChange = vi.fn();
    render(<Harness orders={[]} onDateFromChange={onDateFromChange} onDateToChange={onDateToChange} />);

    fireEvent.click(screen.getByRole('button', { name: /More filters/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Date from' }), { target: { value: '2026-10-01' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Date to' }), { target: { value: '2026-10-31' } });

    expect(onDateFromChange).toHaveBeenCalledWith('2026-10-01');
    expect(onDateToChange).toHaveBeenCalledWith('2026-10-31');
  });

  it('clears both ends when "Clear dates" is chosen and offers it only when a date is set', () => {
    const onDateFromChange = vi.fn();
    const onDateToChange = vi.fn();
    const { rerender } = render(<Harness orders={[]} />);

    // Nothing set — nothing to clear, so the control stays off the toolbar.
    expect(screen.queryByRole('button', { name: 'Clear dates' })).not.toBeInTheDocument();

    rerender(
      <Harness
        orders={[]}
        dateFrom="2026-10-01"
        onDateFromChange={onDateFromChange}
        onDateToChange={onDateToChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /More filters/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear dates' }));

    expect(onDateFromChange).toHaveBeenCalledWith('');
    expect(onDateToChange).toHaveBeenCalledWith('');
  });
});

/*
 * The list switch, and where it sits.
 *
 * It used to be a row of its own on the page, above the card. The Boss asked
 * for it in the table's toolbar — and in its own row there, above the search /
 * refresh / delete / add row. Both halves are pinned here because either one
 * can be lost without anything failing: a switch that still works but sits
 * beside the toolbar row, or one in the right place wired to nothing.
 */
describe('OrdersTable — the list switch', () => {
  it('renders the three lists, marking the one on screen', () => {
    render(<Harness orders={[]} listView="retail" />);

    const radios = screen.getAllByRole('radio');
    expect(radios.map((radio) => radio.textContent)).toEqual(['Custom Orders', 'Retail Sales', 'Archived']);
    expect(screen.getByRole('radio', { name: 'Retail Sales' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Custom Orders' })).toHaveAttribute('aria-checked', 'false');
  });

  it('hands the chosen list back to the page', () => {
    const onListViewChange = vi.fn();
    render(<Harness orders={[]} onListViewChange={onListViewChange} />);

    fireEvent.click(screen.getByRole('radio', { name: 'Archived' }));

    expect(onListViewChange).toHaveBeenCalledWith('archived');
  });

  it('sits in a row of its own, above the toolbar row', () => {
    render(<Harness orders={[]} />);

    const group = screen.getByRole('radiogroup', { name: 'Order list' });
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
 * The archive square, pinned at the component level.
 *
 * The Boss asked for it when the Retail Sales list stopped carrying custom
 * orders: archiving a job had nowhere left to happen, and a finished job the
 * shop wants off the board had no affordance anywhere. What is pinned here is
 * the affordance's discipline — dead until something is ticked, renamed for
 * the count, and its own call rather than the delete's — because a square that
 * fired on zero or two rows would archive the wrong rows, and a square that
 * shared a handler with delete would eventually be wired to the wrong one.
 */
describe('OrdersTable — the archive square takes the ticked orders off the board', () => {
  it('stays dead until an order is ticked, then reports the count', () => {
    render(<Harness orders={[makeOrder({ id: 'ORD-0001' }), makeOrder({ id: 'ORD-0002' })]} />);

    expect(screen.queryByRole('button', { name: 'Archive selected orders' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select order ORD-0001' }));

    expect(screen.getByRole('button', { name: 'Archive 1 selected order' })).toBeEnabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select order ORD-0002' }));
    expect(screen.getByRole('button', { name: 'Archive 2 selected orders' })).toBeEnabled();
  });

  it('hands the ticked orders to the page, and never to the delete handler', () => {
    const onArchiveSelected = vi.fn();
    const onDeleteSelected = vi.fn();
    render(<Harness orders={[makeOrder({ id: 'ORD-0001' })]} onArchiveSelected={onArchiveSelected} onDeleteSelected={onDeleteSelected} />);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select order ORD-0001' }));
    fireEvent.click(screen.getByRole('button', { name: 'Archive 1 selected order' }));

    expect(onArchiveSelected).toHaveBeenCalledTimes(1);
    // The two squares sit side by side and do different things — one destroys,
    // one moves nothing — so a click on one must not reach the other.
    expect(onDeleteSelected).not.toHaveBeenCalled();
  });

  it('offers the branch picker only to an account that may cross branches', () => {
    // The Workspace's tiles link here with `?branch=all`, so this list can open on
    // two shops' work. The control is how the reader sees why — and a staff account
    // never gets one, because the server would refuse the parameter anyway.
    const branches: Branch[] = [
      { id: 'branch-balayan', code: 'BAL', name: 'Balayan', address: '', timeZone: 'Asia/Manila', isActive: true },
      { id: 'branch-nasugbu', code: 'NAS', name: 'Nasugbu', address: '', timeZone: 'Asia/Manila', isActive: true },
    ];

    const { unmount } = render(
      <Harness
        orders={[makeOrder()]}
        branchControl={{
          value: 'all',
          onChange: vi.fn(),
          branches,
          ownBranchId: 'branch-balayan',
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /More filters/ }));
    const picker = screen.getByLabelText('Filter by branch') as HTMLSelectElement;
    expect(picker.value).toBe('all');
    expect(within(picker).getByRole('option', { name: 'All branches' })).toBeInTheDocument();
    expect(within(picker).getByRole('option', { name: 'Balayan (mine)' })).toBeInTheDocument();
    unmount();

    render(<Harness orders={[makeOrder()]} />);
    expect(screen.queryByLabelText('Filter by branch')).not.toBeInTheDocument();
  });
});

it('keeps secondary controls disclosed only on request', () => {
  render(<Harness orders={[]} />);
  const toggle = screen.getByRole('button', { name: 'More filters' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('combobox', { name: 'Filter by payment' })).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(screen.getByRole('combobox', { name: 'Filter by payment' })).toBeVisible();
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(toggle);
  expect(screen.queryByRole('combobox', { name: 'Filter by payment' })).not.toBeInTheDocument();
});
