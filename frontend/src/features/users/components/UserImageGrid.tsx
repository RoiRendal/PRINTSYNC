import type { ReactNode } from 'react';
import { Plus, RefreshCw, Trash2 } from '../../../shared/components/ui/icons';
import { EmptyState } from '../../../shared/components/feedback/EmptyState';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  ImageGrid,
  ImageGridCard,
  SearchInput,
  StatusLabel,
  ViewSelect,
} from '../../../shared/components/ui';
import type { ViewShape } from '../../../shared/components/ui';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../shared/lib/toolbar';
import type { RowSelection } from '../../../shared/hooks/useRowSelection';
import { thumbnailUrl } from '../../../shared/lib/thumbnail';
import type { UserSummary } from '../types';

export interface UserImageGridProps {
  users: UserSummary[];
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  onRefresh: () => void;
  /** See `UserTable` — the page dims the cards; this only guards the button. */
  isRefreshing?: boolean;
  onAddUser: () => void;
  onEditUser: (user: UserSummary) => void;
  onDeleteSelected: () => void;
  selection: RowSelection;
  protectedUserId: string;
  branchName: (branchId: string | null) => string;
  view: ViewShape;
  onViewChange: (view: ViewShape) => void;
  footer?: ReactNode;
}

/**
 * Up to two initials for an account with no photo — "Maria Santos" becomes MS.
 *
 * The same derivation the header avatar uses, so a photo-less account shows the
 * same letters in both places. Empty when the name has no usable characters,
 * which leaves the tile as its plain fill rather than inventing a letter.
 */
export function userInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter((part) => part.length > 0)
    .map((part) => part[0]!)
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

/**
 * The staff directory drawn as a gallery — the Image View of `UserTable`.
 *
 * This is the surface a profile photo was built for. In the table a face beside
 * every name was one small picture repeated down a column, which is decoration
 * on a row that is read as text; here the picture IS the row, at a size worth
 * looking at, and a manager scanning for a person finds them by face.
 *
 * Built from the same parts as the table and as `InventoryImageGrid`: the shared
 * `ImageGrid` track, the shared card, and the same toolbar in the same order —
 * view, search, refresh, delete, add. Switching shapes must not feel like a
 * different screen, so nothing is re-decided here that the table already decided.
 *
 * The photo box is the card's own, and the initials are its `fallbackLabel` — an
 * account with no picture still has to appear, and it shows the same letters the
 * header shows. A card that drew nothing would look broken rather than optional.
 * The 1:1 crop is what makes this box honest: what is stored is already square,
 * so `object-cover` has nothing left to crop away.
 */
export function UserImageGrid({
  users,
  searchTerm,
  onSearchTermChange,
  onRefresh,
  isRefreshing = false,
  onAddUser,
  onEditUser,
  onDeleteSelected,
  selection,
  protectedUserId,
  branchName,
  view,
  onViewChange,
  footer,
}: UserImageGridProps) {
  return (
    <Card padding="none" className="overflow-hidden">
      <CardHeader className="mb-0 border-b p-4">
        <div className={TOOLBAR_ROW_CLASS}>
          <ViewSelect value={view} onChange={onViewChange} ariaLabel="Users view" />
          <SearchInput
            className={TOOLBAR_SEARCH_WIDTH_CLASS}
            value={searchTerm}
            onChange={(e) => onSearchTermChange(e.target.value)}
          />
          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={onRefresh}
            aria-label="Refresh"
            title="Refresh"
            disabled={isRefreshing}
            className="shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            disabled={selection.count === 0}
            onClick={onDeleteSelected}
            aria-label={selection.count > 0 ? `Delete ${selection.count} selected user${selection.count === 1 ? '' : 's'}` : 'Delete selected users'}
            title={selection.count === 0 ? 'Tick the cards you want to delete first.' : `Delete ${selection.count} user${selection.count === 1 ? '' : 's'}`}
            className="shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="primary"
            size="icon"
            onClick={onAddUser}
            aria-label="Add User"
            title="Add User"
            className="shrink-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </CardHeader>

      <CardContent className="p-4">
        {/* See `UserTable` for why a refresh dims rather than replaces. */}
        <div aria-busy={isRefreshing} className={isRefreshing ? 'opacity-60' : undefined}>
          {users.length > 0 ? (
            <ImageGrid>
              {users.map((user) => (
                <ImageGridCard
                  key={user.id}
                  /*
                    The card draws a ~215px photo box, so it asks Storage for a
                    400px copy rather than the original — the same thumbnail
                    rewrite the stock gallery uses. The stored object is
                    untouched; only the URL differs.
                  */
                  imageUrl={thumbnailUrl(user.imageUrl)}
                  imageAlt={user.name}
                  /* The letters the header would show for the same account. */
                  fallbackLabel={userInitials(user.name)}
                  leading={
                    /*
                     * The checkbox takes the top-left corner, exactly as it does
                     * in the stock gallery — it is the only way to reach the bulk
                     * delete, so it wins the corner over anything decorative.
                     *
                     * `onClick` needs stopping because the whole card opens the
                     * edit form; without it, ticking a card would open it too.
                     */
                    <span onClick={(event) => event.stopPropagation()}>
                      <Checkbox
                        checked={selection.has(user.id)}
                        disabled={user.id === protectedUserId}
                        onChange={() => selection.toggle(user.id)}
                        aria-label={`Select ${user.name}`}
                        title={user.id === protectedUserId ? 'The first admin account cannot be deleted.' : undefined}
                      />
                    </span>
                  }
                >
                  <button
                    type="button"
                    className="block w-full cursor-pointer appearance-none rounded-[var(--radius-button)] bg-transparent p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)] focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-zinc-950"
                    onClick={() => onEditUser(user)}
                    aria-label={`Edit ${user.name}`}
                    title={`${user.name} — click to edit`}
                  >
                    {/*
                      Name, position and role on one line, mirroring the stock
                      card's name / SKU / category row. The name leads the
                      identity button; the role badge sits at the trailing edge
                      where the stock card puts its category, so the two cards
                      scan the same way.
                    */}
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-ink-gray-8">{user.name}</span>
                        <span className="mt-1 block truncate text-2xs text-ink-gray-6">{user.position || '—'}</span>
                      </span>
                      <StatusLabel tone={user.role === 'admin' ? 'purple' : 'accent'} className="shrink-0 text-2xs">
                        {user.role}
                      </StatusLabel>
                    </span>
                    {/*
                      Branch on the same divided line the stock card gives its
                      stock figure — the one fact that differs between two
                      same-named staff, and the one the table also reports.
                      The branch stays inside the same edit button as the rest
                      of the profile details, so the whole text area remains a
                      single predictable target.
                    */}
                    <span className="mt-3 flex items-baseline justify-between gap-2 border-t border-[var(--color-outline-gray-1)] pt-2">
                      <span className="truncate text-2xs text-ink-gray-6">
                        {user.email}
                      </span>
                      <span className="shrink-0 text-2xs text-ink-gray-8">
                        {branchName(user.branchId)}
                      </span>
                    </span>
                  </button>
                </ImageGridCard>
              ))}
            </ImageGrid>
          ) : (
            <div className="rounded-[var(--radius-card)] border border-dashed py-20">
              <EmptyState
                title={searchTerm.trim() ? 'No users match your search.' : 'No users to display.'}
                message={searchTerm.trim()
                  ? 'Try a different name, email, phone number, or position.'
                  : 'Create a user account to add staff access.'}
                className="gap-3"
              />
            </div>
          )}
        </div>
      </CardContent>

      {footer ? <div className="border-t px-4 py-3">{footer}</div> : null}
    </Card>
  );
}
