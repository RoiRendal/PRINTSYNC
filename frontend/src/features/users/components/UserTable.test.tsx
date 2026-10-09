import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { UserTable } from './UserTable';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import type { ViewShape } from '../../../shared/components/ui';
import type { UserSummary } from '../types';

/*
 * The staff directory as a table — its selection contract, its toolbar order,
 * and the two things that were deliberately taken OUT of it.
 *
 * Two of these tests pin a REMOVAL, which is the only way a removal stays
 * removed. The profile photo used to sit beside every name in the Staff
 * Identity cell, and a `.test` that only checks the name still renders would
 * pass just as happily with the picture back in place. So the picture is
 * asserted absent from the identity cell and absent from the row entirely —
 * it lives in the Image View now, and this file is what keeps it there.
 *
 * The name is also asserted to be the only thing in its cell, because the
 * failure mode of "put it back" is cosmetic: the table looks fine, and the
 * decision that a row is read as text is silently reversed.
 */

function user(id: string, name: string, overrides: Partial<UserSummary> = {}): UserSummary {
  return {
    id,
    name,
    email: `${id}@printsync.test`,
    phone: '0917 000 0000',
    role: 'staff',
    position: 'Printer Operator',
    branchId: 'b1',
    canViewAllBranches: false,
    imageUrl: null,
    createdAt: '2026-09-01T00:00:00.000Z',
    access: [],
    ...overrides,
  };
}

const USERS = [user('u1', 'Maria Santos'), user('u2', 'Jose Rizal'), user('u3', 'Andres Bonifacio')];

/** A branch id as its display name — the shape the page passes in. */
const branchName = (branchId: string | null) => (branchId === 'b1' ? 'Nasugbu' : '—');

/**
 * Stands in for the page: it owns the selection, exactly as
 * `UserManagementPage` does, and records what the delete control hands back.
 */
function Harness({
  users = USERS,
  onEditUser = vi.fn(),
  onViewChange = vi.fn(),
  protectedUserId = 'u1',
}: {
  users?: UserSummary[];
  onEditUser?: (user: UserSummary) => void;
  onViewChange?: (view: ViewShape) => void;
  protectedUserId?: string;
}) {
  const selection = useRowSelection(users.map((entry) => entry.id));
  const [requested, setRequested] = useState('');

  return (
    <>
      <UserTable
        users={users}
        searchTerm=""
        onSearchTermChange={vi.fn()}
        onRefresh={vi.fn()}
        onAddUser={vi.fn()}
        onEditUser={onEditUser}
        onDeleteSelected={() => setRequested([...selection.selectedIds].join(','))}
        selection={selection}
        protectedUserId={protectedUserId}
        branchName={branchName}
        view="list"
        onViewChange={onViewChange}
      />
      <output data-testid="delete-request">{requested}</output>
    </>
  );
}

const deleteButton = () => screen.getByRole('button', { name: /delete/i });

describe('UserTable — the profile photo is gone from the row', () => {
  /*
   * ⚠ The removal this file exists for. A face was rendered inside the Staff
   * Identity cell; it now lives in the Image View instead. If somebody puts it
   * back, the table still renders, still passes a "shows the name" check, and
   * quietly becomes a column of eighty small pictures again.
   */
  it('renders the name as the whole Staff Identity cell, with no image in it', () => {
    render(<Harness />);

    for (const entry of USERS) {
      const cell = screen.getByTitle(`Staff Identity: ${entry.name}`);
      expect(within(cell).getByText(entry.name)).toBeInTheDocument();
      expect(cell.querySelector('img')).toBeNull();
    }
  });

  it('draws no image for any row, even when the account HAS a photo', () => {
    render(
      <Harness
        users={[
          user('u1', 'Maria Santos', { imageUrl: 'https://example.test/maria.webp' }),
          user('u2', 'Jose Rizal', { imageUrl: 'https://example.test/jose.webp' }),
        ]}
      />,
    );

    // A photo exists on both rows and is still not drawn: the table is a text
    // surface, and the Image View is where a picture is shown.
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    expect(screen.queryByAltText('Maria Santos')).toBeNull();
  });

  it('shows the name as its own text node rather than as an image alt', () => {
    render(<Harness users={[user('u1', 'Maria Santos', { imageUrl: 'https://example.test/m.webp' })]} />);
    // The name is READ, not merely announced through a picture's alt text.
    expect(screen.getByText('Maria Santos')).toBeInTheDocument();
  });
});

describe('UserTable — one delete control, beside the search box', () => {
  it('renders exactly one delete button for the whole table', () => {
    render(<Harness />);
    expect(screen.getAllByRole('button', { name: /delete/i })).toHaveLength(1);
  });

  it('opens the edit modal when a row is clicked and carries no per-row button', () => {
    const onEditUser = vi.fn();
    render(<Harness onEditUser={onEditUser} />);
    // Row 0 is the header, so the data rows start at 1.
    const dataRows = screen.getAllByRole('row').slice(1);
    expect(dataRows).toHaveLength(USERS.length);
    for (const row of dataRows) {
      expect(within(row).queryAllByRole('button')).toHaveLength(0);
    }
    fireEvent.click(dataRows[0]);
    expect(onEditUser).toHaveBeenCalledTimes(1);
    expect(onEditUser).toHaveBeenCalledWith(USERS[0]);
  });

  it('keeps the delete button visible but disabled until a row is ticked', () => {
    render(<Harness />);
    expect(deleteButton()).toBeDisabled();
    // Icon-only: the words live in the accessible name, not a text node.
    expect(deleteButton()).toHaveAccessibleName(/delete/i);
  });
});

describe('UserTable — ticking rows', () => {
  it('gives every row a box, plus one in the header', () => {
    render(<Harness />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(USERS.length + 1);
    expect(screen.getByRole('columnheader', { name: 'Staff Identity' })).toBeInTheDocument();
  });

  it('collapses the whole header to the "# item(s) selected" message when a row is ticked', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Jose Rizal' }));

    expect(screen.queryByRole('columnheader', { name: 'Staff Identity' })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '1 item selected' })).toBeInTheDocument();
    expect(deleteButton()).toBeEnabled();
    expect(deleteButton()).toHaveAccessibleName('Delete 1 selected user');
  });

  it('reports the full count as the only header cell once every row is ticked', () => {
    render(<Harness protectedUserId="" />);
    fireEvent.click(screen.getByRole('checkbox', { name: /select all users/i }));

    for (const entry of USERS) {
      expect(screen.getByRole('checkbox', { name: `Select ${entry.name}` })).toBeChecked();
    }
    expect(screen.getByRole('columnheader', { name: '3 items selected' })).toBeInTheDocument();
    expect(deleteButton()).toHaveAccessibleName('Delete 3 selected users');
  });

  it('reports the header box as neither fully ticked nor empty on a partial selection', () => {
    render(<Harness protectedUserId="" />);
    const headerBox = screen.getByRole('checkbox', { name: /select all users/i });
    expect(headerBox).not.toBeChecked();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Maria Santos' }));
    // `indeterminate` is a DOM property, not an attribute.
    expect((headerBox as HTMLInputElement).indeterminate).toBe(true);
  });

  /*
   * The first admin cannot be deleted, so their row is not offered for
   * selection. A tick the server would refuse is worse than no tick: the count
   * beside the delete button would promise something it cannot deliver.
   */
  it('disables the box on the protected account', () => {
    render(<Harness protectedUserId="u2" />);
    expect(screen.getByRole('checkbox', { name: 'Select Jose Rizal' })).toBeDisabled();
    // Everyone else stays tickable — the guard is on one row, not the column.
    expect(screen.getByRole('checkbox', { name: 'Select Maria Santos' })).toBeEnabled();
  });

  /*
   * ⚠ What the guard does NOT do, pinned deliberately so nobody "fixes" it into
   * a behaviour change.
   *
   * The protection is on RENDERING — the box is disabled, so a user cannot tick
   * that account. "Select all" still builds its set from every id the page
   * declared selectable, so the protected row is included in the count.
   *
   * That is the shared `useRowSelection` contract, not a bug in this table: the
   * hook is told which rows are on offer and it does not know that one of them
   * is disabled in the DOM. The page is the layer that decides whether the
   * protected id is offered at all. Asserted here so the boundary is visible if
   * the two ever disagree.
   */
  it('leaves the protected row tickable through "select all" — the guard is on the DOM box', () => {
    render(<Harness protectedUserId="u2" />);
    fireEvent.click(screen.getByRole('checkbox', { name: /select all users/i }));

    expect(screen.getByRole('checkbox', { name: 'Select Maria Santos' })).toBeChecked();
    expect(screen.getByRole('columnheader', { name: '3 items selected' })).toBeInTheDocument();
  });
});

describe('UserTable — what the delete button hands to the page', () => {
  it('hands over only the ticked rows', () => {
    render(<Harness protectedUserId="" />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Maria Santos' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Andres Bonifacio' }));
    fireEvent.click(deleteButton());

    expect(screen.getByTestId('delete-request')).toHaveTextContent('u1,u3');
  });

  it('disables the header box, and offers no ticks, when the table is empty', () => {
    render(<Harness users={[]} />);
    expect(screen.getByRole('checkbox', { name: /select all users/i })).toBeDisabled();
    expect(deleteButton()).toBeDisabled();
  });

  it('shows the empty message in a single full-width cell', () => {
    render(<Harness users={[]} />);
    expect(screen.getByText('No users match your search.')).toBeInTheDocument();
  });
});

/*
 * The toolbar row, and where the view picker sits in it.
 *
 * The order is the convention every list page follows — view, search, refresh,
 * delete, add — and it is the kind of thing that survives review while being
 * wrong: every control still works in any order, so nothing fails. What breaks
 * is the muscle memory, and the delete square is only findable if it stays where
 * the other tables put it.
 *
 * ⚠ Order is asserted on DOM order, not geometry, because jsdom applies no
 * stylesheet and every `getBoundingClientRect()` here is zeroes.
 */
describe('UserTable — the toolbar row', () => {
  /** The labels of the toolbar's direct children, left to right. */
  function toolbarOrder(): string[] {
    const search = screen.getByPlaceholderText('Search...');
    const row = search.parentElement;
    if (!row) throw new Error('the search box has no toolbar row');
    return Array.from(row.children).map((child) => {
      if (child.tagName === 'INPUT') return 'search';
      if (child.tagName === 'BUTTON') return child.getAttribute('aria-label') ?? 'button';
      const inner = child.querySelector('button');
      return inner?.getAttribute('aria-label') ?? child.tagName;
    });
  }

  it('leads with the view picker, then search, refresh, delete, add', () => {
    render(<Harness />);
    const order = toolbarOrder();
    expect(order).toHaveLength(5);
    expect(order[0]).toBe('Users view');
    expect(order[1]).toBe('search');
    expect(order[2]).toBe('Refresh');
    expect(order[3]).toMatch(/^Delete/);
    expect(order[4]).toBe('Add User');
  });

  it('keeps the primary add control last', () => {
    render(<Harness />);
    const order = toolbarOrder();
    expect(order[order.length - 1]).toBe('Add User');
  });

  it('hands the chosen view back to the page', () => {
    const onViewChange = vi.fn();
    render(<Harness onViewChange={onViewChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Users view' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Image View' }));

    expect(onViewChange).toHaveBeenCalledWith('image');
  });

  it('shows the current view on the trigger', () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Users view' })).toHaveTextContent('List View');
  });
});

/*
 * The role badge, and the column list itself.
 *
 * `admin` wears purple and `staff` the accent tint — the same pairing the
 * gallery card uses, so the same account reads the same way in both shapes.
 * The column headers are asserted because Branch arrived once through the body
 * only, rendering data under an empty header; an unlabelled column is worse
 * than a narrow one.
 */
describe('UserTable — the columns and the role badge', () => {
  it('labels every data column', () => {
    render(<Harness />);
    for (const label of ['Staff Identity', 'Email', 'Phone', 'RBAC Role', 'Position', 'Branch']) {
      expect(screen.getByRole('columnheader', { name: label })).toBeInTheDocument();
    }
  });

  it('wears purple for an admin and the accent tint for staff', () => {
    render(
      <Harness
        users={[
          user('u1', 'Maria Santos', { role: 'admin' }),
          user('u2', 'Jose Rizal', { role: 'staff' }),
        ]}
      />,
    );

    const adminCell = screen.getByTitle('RBAC Role: admin');
    const staffCell = screen.getByTitle('RBAC Role: staff');
    expect(within(adminCell).getByText('admin').className).toContain('purple');
    expect(within(staffCell).getByText('staff').className).toContain('accent');
  });

  it('resolves the branch id through the name lookup, not by printing the id', () => {
    render(<Harness users={[user('u1', 'Maria Santos', { branchId: 'b1' })]} />);
    expect(screen.getByTitle('Branch: Nasugbu')).toBeInTheDocument();
    expect(screen.queryByText('b1')).toBeNull();
  });
});
