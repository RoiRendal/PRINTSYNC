import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { UserImageGrid, userInitials } from './UserImageGrid';
import type { UserSummary } from '../types';
import type { RowSelection } from '../../../shared/hooks/useRowSelection';

/*
 * The staff gallery's contract — and the surface the profile photo was built for.
 *
 * Two risks are pinned here.
 *
 * The first is the nesting one the stock gallery guards too: the checkbox sits
 * INSIDE the card, and the card is the edit target. A box that does not stop
 * propagation opens the edit form every time somebody ticks a card.
 *
 * The second is the double-render trap this component was actually born with. A
 * card that takes an `imageUrl` already draws a photo; an `Avatar` in the body
 * draws a SECOND one, and the result is two pictures of the same person stacked
 * in one tile. It looks deliberate enough to survive review, so the single-image
 * assertion below is the thing that catches it.
 */

function user(overrides: Partial<UserSummary> = {}): UserSummary {
  return {
    id: 'u1',
    name: 'Maria Santos',
    email: 'maria@printsync.test',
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

const branchName = (branchId: string | null) => (branchId === 'b1' ? 'Nasugbu' : '—');

/** A selection stub — the real hook's behaviour is covered by its own test. */
function selection(overrides: Partial<RowSelection> = {}): RowSelection {
  return {
    selectedIds: new Set<string>(),
    count: 0,
    has: () => false,
    toggle: vi.fn(),
    toggleAll: vi.fn(),
    clear: vi.fn(),
    allSelected: false,
    isIndeterminate: false,
    ...overrides,
  };
}

function renderGrid(props: Partial<React.ComponentProps<typeof UserImageGrid>> = {}) {
  const handlers = {
    onSearchTermChange: vi.fn(),
    onRefresh: vi.fn(),
    onAddUser: vi.fn(),
    onEditUser: vi.fn(),
    onDeleteSelected: vi.fn(),
    onViewChange: vi.fn(),
  };
  const result = render(
    <UserImageGrid
      users={[user()]}
      searchTerm=""
      selection={selection()}
      protectedUserId="u1"
      branchName={branchName}
      view="image"
      {...handlers}
      {...props}
    />,
  );
  return { ...result, handlers };
}

describe('userInitials', () => {
  it('takes the first letter of the first two words', () => {
    expect(userInitials('Maria Santos')).toBe('MS');
    expect(userInitials('Andres Bonifacio y de Castro')).toBe('AB');
  });

  it('handles a single word', () => {
    expect(userInitials('Maria')).toBe('M');
  });

  it('uppercases, so one account reads the same however it was typed', () => {
    expect(userInitials('maria santos')).toBe('MS');
  });

  it('returns nothing for a name with no usable characters', () => {
    // Empty, not a guessed letter — the tile keeps its plain fill instead.
    expect(userInitials('   ')).toBe('');
  });
});

describe('UserImageGrid — the card', () => {
  it('shows the name, position, role, email and branch', () => {
    renderGrid();
    expect(screen.getByText('Maria Santos')).toBeInTheDocument();
    expect(screen.getByText('Printer Operator')).toBeInTheDocument();
    expect(screen.getByText('staff')).toBeInTheDocument();
    expect(screen.getByText('maria@printsync.test')).toBeInTheDocument();
    expect(screen.getByText('Nasugbu')).toBeInTheDocument();
  });

  it('falls back to an em dash when the account has no position', () => {
    renderGrid({ users: [user({ position: '' })] });
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('wears purple for an admin and the accent tint for staff', () => {
    renderGrid({ users: [user({ role: 'admin' })] });
    expect(screen.getByText('admin').className).toContain('purple');
  });

  it('opens the edit form when the card body is clicked', () => {
    const { handlers } = renderGrid();
    fireEvent.click(screen.getByText('Maria Santos'));
    expect(handlers.onEditUser).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }));
  });

  it('does NOT open the edit form when the checkbox is clicked', () => {
    const toggle = vi.fn();
    const { handlers } = renderGrid({ selection: selection({ toggle }) });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Maria Santos' }));
    expect(toggle).toHaveBeenCalled();
    expect(handlers.onEditUser).not.toHaveBeenCalled();
  });

  it('disables the box on the account that cannot be deleted', () => {
    // `protectedUserId` is the signed-in admin's own row.
    renderGrid({ users: [user({ id: 'u9', name: 'Grantly Cruz' })], protectedUserId: 'u9' });
    expect(screen.getByRole('checkbox', { name: 'Select Grantly Cruz' })).toBeDisabled();
  });
});

describe('UserImageGrid — the photo', () => {
  it('shows the fallback initials when there is no photo', () => {
    renderGrid();
    expect(screen.getByText('MS')).toBeInTheDocument();
    expect(screen.queryByAltText('Maria Santos')).toBeNull();
  });

  it('renders the photo, and no initials, when there is one', () => {
    renderGrid({ users: [user({ imageUrl: 'https://example.test/m.png' })] });
    expect(screen.getByAltText('Maria Santos')).toBeInTheDocument();
    expect(screen.queryByText('MS')).toBeNull();
  });

  /*
   * ⚠ The double-render this component was actually born with.
   *
   * `ImageGridCard` draws the photo from `imageUrl`; an `Avatar` in the body
   * would draw a second copy of the same face. Exactly one image per card.
   */
  it('draws exactly ONE image per card — the card owns the photo, not the body', () => {
    renderGrid({ users: [user({ imageUrl: 'https://example.test/m.png' })] });
    expect(screen.getAllByAltText('Maria Santos')).toHaveLength(1);
  });

  /*
   * The gallery draws a ~215px box, so it must ask Storage for a resized copy
   * rather than the original. Pinned because the rewrite is invisible: the card
   * looks identical whether it loads 34 KB or 963 KB, and nothing else fails.
   */
  it('asks Storage for a thumbnail, not the full-size original', () => {
    const original = 'https://proj.supabase.co/storage/v1/object/public/profile-assets/photo.webp';
    renderGrid({ users: [user({ imageUrl: original })] });
    const src = screen.getByAltText('Maria Santos').getAttribute('src') ?? '';
    expect(src).toContain('/storage/v1/render/image/public/');
    expect(src).toContain('width=400');
    expect(src).not.toContain('/object/public/');
  });

  it('leaves a photo that is not in Storage exactly as it is', () => {
    // A rewrite that touches URLs it does not understand produces broken images
    // that are indistinguishable from missing files.
    renderGrid({ users: [user({ imageUrl: 'https://example.test/photo.png' })] });
    expect(screen.getByAltText('Maria Santos').getAttribute('src')).toBe('https://example.test/photo.png');
  });
});

describe('UserImageGrid — the toolbar and the empty state', () => {
  it('uses the same toolbar order as the table: view, search, refresh, delete, add', () => {
    renderGrid();
    const search = screen.getByPlaceholderText('Search...');
    const row = search.parentElement;
    if (!row) throw new Error('the search box has no toolbar row');
    const order = Array.from(row.children).map((child) => {
      if (child.tagName === 'INPUT') return 'search';
      if (child.tagName === 'BUTTON') return child.getAttribute('aria-label') ?? 'button';
      const inner = child.querySelector('button');
      return inner?.getAttribute('aria-label') ?? child.tagName;
    });

    expect(order).toHaveLength(5);
    expect(order[0]).toBe('Users view');
    expect(order[1]).toBe('search');
    expect(order[2]).toBe('Refresh');
    expect(order[3]).toMatch(/^Delete/);
    expect(order[4]).toBe('Add User');
  });

  it('hands the chosen view back to the page', () => {
    const { handlers } = renderGrid();
    fireEvent.click(screen.getByRole('button', { name: 'Users view' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'List View' }));
    expect(handlers.onViewChange).toHaveBeenCalledWith('list');
  });

  it('disables the delete square until something is ticked', () => {
    renderGrid();
    expect(screen.getByRole('button', { name: /delete selected users/i })).toBeDisabled();
  });

  it('enables the delete square once something is ticked', () => {
    renderGrid({ selection: selection({ count: 2 }) });
    expect(screen.getByRole('button', { name: /delete 2 selected users/i })).toBeEnabled();
  });

  it('shows the empty state, not a grid, when there are no users', () => {
    renderGrid({ users: [] });
    expect(screen.getByText('No users found')).toBeInTheDocument();
  });

  it('renders the pager only when the caller passes one', () => {
    const { rerender } = renderGrid();
    expect(screen.queryByText('Pager')).toBeNull();
    rerender(
      <UserImageGrid
        users={[user()]}
        searchTerm=""
        selection={selection()}
        protectedUserId="u1"
        branchName={branchName}
        view="image"
        onViewChange={vi.fn()}
        onSearchTermChange={vi.fn()}
        onRefresh={vi.fn()}
        onAddUser={vi.fn()}
        onEditUser={vi.fn()}
        onDeleteSelected={vi.fn()}
        footer={<span>Pager</span>}
      />,
    );
    expect(screen.getByText('Pager')).toBeInTheDocument();
  });
});
