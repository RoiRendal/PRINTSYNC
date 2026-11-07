import type { ReactNode } from 'react';
import { Plus, RefreshCw, Trash2 } from '../../../shared/components/ui/icons';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  SearchInput,
  StatusLabel,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  TableRecordButton,
  TableSelectCell,
  TableSelectHead,
  ViewSelect,
  cellTitle,
} from '../../../shared/components/ui';
import type { ViewShape } from '../../../shared/components/ui';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../shared/lib/toolbar';
import type { RowSelection } from '../../../shared/hooks/useRowSelection';
import { formatSelectedCount } from '../../../shared/lib/selectionLabels';
import type { UserSummary } from '../types';

export interface UserTableProps {
  users: UserSummary[];
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  onRefresh: () => void;
  /** See `InventoryTable` — the page dims the rows; this only guards the button. */
  isRefreshing?: boolean;
  onAddUser: () => void;
  onEditUser: (user: UserSummary) => void;
  onDeleteSelected: () => void;
  selection: RowSelection;
  /** The signed-in admin's own row, which is never offered for deletion. */
  protectedUserId: string;
  /** A branch id as its display name. */
  branchName: (branchId: string | null) => string;
  /** Which shape this list is currently drawn in. */
  view: ViewShape;
  onViewChange: (view: ViewShape) => void;
  footer?: ReactNode;
}

/**
 * The staff directory as a table — the List View of the users surface.
 *
 * Extracted from `UserManagementPage` when the Image View arrived, for the same
 * reason `InventoryTable` is its own file: the page owns the store and the
 * dialogs, and the two shapes are two components it swaps between. Both receive
 * the same props, so switching cannot drop a search term, reset a tick or change
 * which page is showing.
 *
 * The name is the whole identity cell. A face sat there briefly — see the
 * colgroup note — and was removed in favour of the Image View, which is where a
 * picture belongs: a table row is read as text, and the picture is now one
 * keystroke away rather than repeated eighty times down a column.
 */
export function UserTable({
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
}: UserTableProps) {
  return (
    <Card padding="none" className="overflow-hidden">
      <CardHeader className="mb-0 border-b p-4">
        {/*
          One row, the same controls in the same order both shapes use — search,
          refresh, delete, add — with the view picker at the leading edge. The
          gallery's toolbar is this one; a manager switching views should not
          have to find the delete square in a second place.
        */}
        <div className={TOOLBAR_ROW_CLASS}>
          <ViewSelect value={view} onChange={onViewChange} ariaLabel="Users view" />
          <SearchInput
            className={TOOLBAR_SEARCH_WIDTH_CLASS}
            value={searchTerm}
            onChange={(e) => onSearchTermChange(e.target.value)}
          />
          {/*
            Re-reads the list. To the LEFT of delete — the rule for every
            table that has one — so the toolbar reads view, search, refresh,
            delete, add.
          */}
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
          {/*
            The table's only delete control. Icon-only and gray (the same
            tone as Cancel) so it does not advertise itself as destructive
            at a glance — the confirmation modal does that work.
          */}
          <Button
            type="button"
            variant="secondary"
            size="icon"
            disabled={selection.count === 0}
            onClick={onDeleteSelected}
            aria-label={selection.count > 0 ? `Delete ${selection.count} selected user${selection.count === 1 ? '' : 's'}` : 'Delete selected users'}
            title={selection.count === 0 ? 'Tick the rows you want to delete first.' : `Delete ${selection.count} user${selection.count === 1 ? '' : 's'}`}
            className="shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {/*
            "Add User" as a bare plus, to the right of delete — the same pair
            the Inventory table shows. The words live in the accessible name
            now; the primary fill stays, because adding a user is still this
            screen's one dominant action (R23).
          */}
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

      <CardContent>
        {/* A refresh dims the rows rather than deleting the card. */}
        <div aria-busy={isRefreshing} className={isRefreshing ? 'opacity-60' : undefined}>
          <TableContainer className="rounded-none border-0 bg-transparent">
            <Table compact>
              {/*
                Seven columns: the tick box and six data columns. "Date
                Created" was cut — an account's creation date is trivia in a
                staff list nobody sorts by it, and the six that remain are
                the ones an administrator actually reads to decide who
                someone is and what they may do.

                Branch arrived after that cut, in the same pass that made
                PrintSync branch-aware, and came in through the body only:
                the cell rendered, but its label and its `<col>` did not. An
                unlabelled column is worse than a narrow one — a manager sees
                "Nasugbu" under an empty header and cannot tell whether it is
                a shop, a position or a role.

                The five survivors were re-proportioned to pay for it, so the
                sum stays at 1144px and this table's footprint is unchanged.
                That sum is a FLOOR, not a preference: `table-fixed` will not
                shrink below it, so bolting on a 150px column without taking
                150px back would have made this the widest table in the app
                (Orders is 1084) and put a horizontal scrollbar under the
                directory at 1280 — where it has never had one.

                A profile photo briefly took 20px out of Email to sit beside the
                name. The face moved to the Image View, so those 20px went back
                exactly where they came from: Staff Identity is 200 again and
                Email 260, and the sum is still 1144. If a column is ever added,
                take the width back from another one here — the number is what
                keeps the scrollbar away.
              */}
              <colgroup>
                <col style={{ width: '44px' }} />
                <col style={{ width: '200px' }} />
                <col style={{ width: '260px' }} />
                <col style={{ width: '150px' }} />
                <col style={{ width: '140px' }} />
                <col style={{ width: 'min(200px, 17.14%)' }} />
                <col style={{ width: 'min(150px, 12.85%)' }} />
              </colgroup>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableSelectHead>
                    <Checkbox
                      checked={selection.allSelected}
                      indeterminate={selection.isIndeterminate}
                      /*
                        Nothing to tick, so the box is not offered — the same
                        guard `InventoryTable` puts on its own header box. It
                        also stops a click on an empty header turning into a
                        no-op that looks like a failure.
                      */
                      disabled={users.length === 0}
                      onChange={selection.toggleAll}
                      aria-label="Select all users on this page"
                    />
                  </TableSelectHead>
                  {/*
                    When rows are ticked the whole header collapses to just the
                    "# items selected" message (ERPNext item-list behaviour);
                    every column label disappears. The span is every data
                    column — the select cell above is outside it.
                  */}
                  {selection.count === 0 ? (
                    <>
                      <TableHead>Staff Identity</TableHead>
                      <TableHead>Email</TableHead>
                      <TableHead>Phone</TableHead>
                      <TableHead>RBAC Role</TableHead>
                      <TableHead>Position</TableHead>
                      <TableHead>Branch</TableHead>
                    </>
                  ) : (
                    <TableHead colSpan={6} className="!font-medium">
                      {formatSelectedCount(selection.count)}
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((user) => (
                  <TableRow key={user.id} className="cursor-pointer" onClick={() => onEditUser(user)}>
                    <TableSelectCell onClick={(event) => event.stopPropagation()}>
                      {/*
                        The signed-in admin cannot be deleted, so the row is not
                        offered for selection at all. A tick that the server
                        would refuse is worse than no tick: it would let the
                        count beside the button promise something it cannot do.
                      */}
                      <Checkbox
                        checked={selection.has(user.id)}
                        disabled={user.id === protectedUserId}
                        onChange={() => selection.toggle(user.id)}
                        aria-label={`Select ${user.name}`}
                        title={user.id === protectedUserId ? 'The first admin account cannot be deleted.' : undefined}
                      />
                    </TableSelectCell>
                    <TableCell recordLabel="Staff Identity" recordPrimary title={cellTitle('Staff Identity', user.name)}>
                      <TableRecordButton className="text-ink-gray-8" onClick={() => onEditUser(user)}>{user.name}</TableRecordButton>
                    </TableCell>
                    <TableCell recordLabel="Email" title={cellTitle('Email', user.email)}>{user.email}</TableCell>
                    <TableCell recordLabel="Phone" title={cellTitle('Phone', user.phone)}>{user.phone}</TableCell>
                    <TableCell recordLabel="RBAC Role" title={cellTitle('RBAC Role', user.role)}><StatusLabel tone={user.role === 'admin' ? 'purple' : 'accent'}>{user.role}</StatusLabel></TableCell>
                    <TableCell className="text-ink-gray-8" recordLabel="Position" title={cellTitle('Position', user.position)}>{user.position}</TableCell>
                    <TableCell className="text-ink-gray-8" recordLabel="Branch" title={cellTitle('Branch', branchName(user.branchId))}>{branchName(user.branchId)}</TableCell>
                  </TableRow>
                ))}
                {users.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={7} className="whitespace-normal py-10 text-center text-sm text-ink-gray-6">
                      {searchTerm.trim() ? 'No users match your search.' : 'No users to display.'}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </div>
      </CardContent>

      {footer ? <div className="border-t px-4 py-3">{footer}</div> : null}
    </Card>
  );
}
