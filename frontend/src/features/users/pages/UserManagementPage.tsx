import React, { useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, Trash2 } from '../../../shared/components/ui/icons';

import { ADMIN_PAGE_ACCESS, NAV_ITEMS, PageAccessKey, STAFF_PAGE_ACCESS } from '../../../shared/constants/navigation';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import {
  Avatar,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  DeleteConfirmModal,
  SurfaceCard,
  Input,
  Label,
  Modal,
  Pagination,
  SearchInput,
  Select,
  StatusLabel,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  TableSelectCell,
  TableSelectHead,
  cellTitle,
  DateField,
} from '../../../shared/components/ui';
import { describeApiError } from '../../../shared/api/errors';
import { readFileAsDataUrl } from '../../../shared/lib/readFileAsDataUrl';
import { useUserContext } from '../../../app/stores/useUserStore';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { formatSelectedCount } from '../../../shared/lib/selectionLabels';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../shared/lib/toolbar';
import type { RbacRole, UserSummary } from '../types';
import { useBranches } from '../hooks/useBranches';
import { isAdminTier, normalizeAccess } from '../utils/access';
import { PROFILE_PHOTO_CONTENT_TYPES, profilePhotoFileProblem } from '../utils/profilePhoto';
import {
  PASSWORD_HINT_CREATE,
  PASSWORD_HINT_EDIT,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  passwordRuleViolation,
} from '../utils/passwordRule';
import { PasswordStrengthMeter } from '../components/PasswordStrengthMeter';
import { useAuth } from '../../../app/stores/useAuthStore';

interface FormState {
  name: string;
  email: string;
  phone: string;
  role: RbacRole;
  position: string;
  /**
   * Required, with no default.
   *
   * Every account belongs to exactly one branch. Defaulting this to the first
   * branch would silently file a new Nasugbu hire under Balayan, and the mistake
   * would only surface when they logged in and saw the wrong shop's stock — so an
   * unset value has to block the save rather than resolve itself.
   */
  branchId: string;
  createdAt: string;
  password: string;
  access: PageAccessKey[];
}

const EMPTY_FORM: FormState = {
  name: '',
  email: '',
  phone: '',
  role: 'staff',
  position: '',
  branchId: '',
  createdAt: '',
  password: '',
  access: STAFF_PAGE_ACCESS,
};

export default function UserManagement() {
  const { users, total, page, limit, isUsersLoading, userError, refreshUsers, goToPage, createUser, updateUser, deleteUser, setUserPhoto, removeUserPhoto } = useUserContext();
  const { currentUser, getDefaultAccess } = useAuth();
  const { branches } = useBranches();
  const firstAdminId = currentUser?.id ?? '';
  const [search, setSearch] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [usersToDelete, setUsersToDelete] = useState<UserSummary[]>([]);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  /**
   * Why the last save or delete was refused. The two dialogs are mutually
   * exclusive, so one slot is enough, and it is cleared whenever either opens or
   * closes — a reason left over from an earlier attempt would be worse than none.
   */
  const [actionError, setActionError] = useState<string | null>(null);
  /**
   * The photo the dialog is working with, held separately from `form`.
   *
   * It cannot live in `form`: a photo is not part of `CreateUserInput` or
   * `UpdateUserInput`, because it needs a profile row to attach to and so is
   * written through its own endpoints rather than the user PATCH. Keeping it out
   * here is also what makes the upload immediate — the picture changes the
   * moment it is chosen, not when Save is pressed.
   */
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const photoFileInputRef = useRef<HTMLInputElement>(null);

  const filteredUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return users;
    return users.filter((user) => {
      return (
        user.name.toLowerCase().includes(query) ||
        user.email.toLowerCase().includes(query) ||
        user.position.toLowerCase().includes(query) ||
        user.phone.toLowerCase().includes(query)
      );
    });
  }, [users, search]);

  /*
   * Tick state lives on the page, and the rows on offer exclude the signed-in
   * admin's own account. Withholding it here — rather than letting the table tick
   * a row the server will refuse — is what keeps "select all" and the count beside
   * the button honest: neither can ever claim a row that cannot be deleted.
   */
  const selectableUserIds = useMemo(
    () => filteredUsers.filter((user) => user.id !== firstAdminId).map((user) => user.id),
    [filteredUsers, firstAdminId],
  );
  const selection = useRowSelection(selectableUserIds);

  const openCreate = () => {
    setEditingUserId(null);
    setForm(EMPTY_FORM);
    setActionError(null);
    /* No account yet, so there is no photo to show and none to set. */
    setPhotoUrl(null);
    setPhotoError(null);
    setIsModalOpen(true);
  };

  const openEdit = (user: UserSummary) => {
    setEditingUserId(user.id);
    setForm({
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      position: user.position,
      branchId: user.branchId ?? '',
      createdAt: user.createdAt,
      password: '',
      // The shared contract types `access` as `string[]` (the API may emit codes
      // this client does not know); the form works in `PageAccessKey`, so clamp
      // on the way in — the same rule the user store applies to every row.
      access: normalizeAccess(user.role, user.access),
    });
    setPhotoUrl(user.imageUrl);
    setPhotoError(null);
    setActionError(null);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingUserId(null);
    setForm(EMPTY_FORM);
    setPhotoUrl(null);
    setPhotoError(null);
    setActionError(null);
  };

  /**
   * Uploads the chosen file straight away, against the user being edited.
   *
   * Immediate, not deferred to Save — the endpoints are separate from the user
   * PATCH, and a photo that only appears after a full save would be a second,
   * invisible step the manager never agreed to. The row behind the dialog
   * updates through the store, so the list is already correct when it closes.
   */
  const handlePhotoFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    setPhotoError(null);
    const file = event.target.files?.[0];
    /* Cleared so picking the same file twice still fires `change`. */
    event.target.value = '';
    if (!file || !editingUserId) return;

    const problem = profilePhotoFileProblem(file);
    if (problem) {
      setPhotoError(problem);
      return;
    }

    setIsUploadingPhoto(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const imageUrl = await setUserPhoto(editingUserId, {
        dataUrl,
        fileName: file.name,
        contentType: file.type,
        sizeBytes: file.size,
      });
      setPhotoUrl(imageUrl);
    } catch (error) {
      setPhotoError(describeApiError(error, 'The photo could not be uploaded.'));
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleRemovePhoto = async () => {
    if (!editingUserId) return;
    setPhotoError(null);
    setIsUploadingPhoto(true);
    try {
      await removeUserPhoto(editingUserId);
      setPhotoUrl(null);
    } catch (error) {
      setPhotoError(describeApiError(error, 'The photo could not be removed.'));
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const openDeleteSelected = () => {
    const targets = filteredUsers.filter((user) => selection.selectedIds.has(user.id));
    if (targets.length === 0) return;
    setUsersToDelete(targets);
    setActionError(null);
    setIsDeleteModalOpen(true);
  };

  const closeDeleteModal = () => {
    setUsersToDelete([]);
    setIsDeleteModalOpen(false);
    setActionError(null);
  };

  const confirmDelete = async () => {
    if (usersToDelete.length === 0) return;
    const targets = usersToDelete;
    setActionError(null);
    setIsDeleting(true);

    /*
     * One row at a time: `deleteUser` is a single-row endpoint, and a bulk route
     * would be a backend change this screen does not need. A partial failure keeps
     * the dialog open and names the survivors, so the retry is one click — the rows
     * that did delete are already gone from the list, which drops their ticks with
     * them.
     */
    const failures: Array<{ user: UserSummary; error: unknown }> = [];
    for (const user of targets) {
      try {
        await deleteUser(user.id);
      } catch (error) {
        failures.push({ user, error });
      }
    }
    setIsDeleting(false);

    if (failures.length === 0) {
      selection.clear();
      closeDeleteModal();
      return;
    }
    setUsersToDelete(failures.map((failure) => failure.user));
    setActionError(
      // One refusal gets the precise reason — the refusal a manager is most likely
      // to meet here is deleting their own account, and that deserves its own
      // sentence rather than a headcount.
      failures.length === 1
        ? describeApiError(failures[0].error, 'The user could not be deleted.')
        : `${failures.length} of ${targets.length} users could not be deleted: ${failures.map((failure) => failure.user.name).join(', ')}. The rest were removed.`,
    );
  };

  const submitForm = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActionError(null);
    setIsSaving(true);
    try {
      if (editingUserId) {
        await updateUser(editingUserId, {
          ...form,
          createdAt: form.createdAt || new Date().toISOString().slice(0, 10),
        });
      } else {
        await createUser(form);
      }
      closeModal();
    } catch (saveError) {
      /*
       * Deliberately does not close: closing would discard everything typed, on
       * top of hiding the reason. The failure a manager meets most often is an
       * email that already has an account, and that is worth saying plainly —
       * "the user could not be created" would send them re-checking the password.
       */
      setActionError(describeApiError(saveError, 'The user could not be saved.'));
    } finally {
      setIsSaving(false);
    }
  };

  const roleAccessOptions = isAdminTier(form.role) ? ADMIN_PAGE_ACCESS : STAFF_PAGE_ACCESS;

  /*
   * The password, judged by the same rule the API applies.
   *
   * `null` for an empty field, which on edit means "do not change it" — that is
   * not a violation, and this is the only place that distinction is visible to
   * the manager.
   */
  const passwordProblem = form.password === '' ? null : passwordRuleViolation(form.password);

  /**
   * A branch id as its name, for the directory.
   *
   * Falls back to an em dash rather than the raw id: a uuid on screen tells a
   * manager nothing, and an unassigned account is a real state worth seeing as one
   * (an account provisioned before its branch was set).
   */
  const branchName = (branchId: string | null) => {
    if (!branchId) return '—';
    return branches.find((branch) => branch.id === branchId)?.name ?? '—';
  };

  /*
   * The skeleton is only for the FIRST paint — see `CustomersPage` for the full
   * note. `refreshUsers()` sets the same `isLoading` the skeleton watches, so
   * without the row check a reload would replace the whole directory, toolbar
   * and all, with a placeholder.
   */
  if (isUsersLoading && users.length === 0) return <TableSkeleton columns={6} className="min-h-64" />;
  if (userError && users.length === 0) return <ErrorState message={userError} onRetry={refreshUsers} className="min-h-64" />;

  return (
    <div className="space-y-5">
      <Card padding="none" className="overflow-hidden">
            <CardHeader className="mb-0 flex-col gap-3 border-b p-4 md:flex-row md:items-center md:justify-end">
              <div className={TOOLBAR_ROW_CLASS}>
                <SearchInput className={TOOLBAR_SEARCH_WIDTH_CLASS} value={search} onChange={(e) => setSearch(e.target.value)} />
                {/*
                  Re-reads the list. To the LEFT of delete — the rule for every
                  table that has one — so the toolbar reads search, refresh,
                  delete, add.
                */}
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  onClick={() => refreshUsers()}
                  aria-label="Refresh"
                  title="Refresh"
                  disabled={isUsersLoading}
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
                  onClick={openDeleteSelected}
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
                  onClick={openCreate}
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
              <div aria-busy={isUsersLoading && users.length > 0} className={isUsersLoading && users.length > 0 ? 'opacity-60' : undefined}>
                <TableContainer className="rounded-none border-0 bg-transparent">
                  <Table>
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

                      The profile photo paid for itself the same way. It is not a
                      new column: it is a face at the head of the identity cell,
                      which is what the initials tile in that cell used to be before
                      it was cut. The 20px it needs (a 32px box plus its gap) came
                      out of Email, which is the one long column here whose content
                      is truncated by `cellTitle` anyway — so the sum is still 1144
                      and the reason the number matters is the paragraph above.
                    */}
                    <colgroup>
                      <col style={{ width: '44px' }} />
                      <col style={{ width: '220px' }} />
                      <col style={{ width: '240px' }} />
                      <col style={{ width: '150px' }} />
                      <col style={{ width: '140px' }} />
                      <col style={{ width: '200px' }} />
                      <col style={{ width: '150px' }} />
                    </colgroup>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableSelectHead>
                          <Checkbox
                            checked={selection.allSelected}
                            indeterminate={selection.isIndeterminate}
                            disabled={selectableUserIds.length === 0}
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
                      {filteredUsers.map((user) => (
                        <TableRow key={user.id} className="cursor-pointer" onClick={() => openEdit(user)}>
                          <TableSelectCell onClick={(event) => event.stopPropagation()}>
                            {/*
                              The signed-in admin cannot be deleted, so the row is not
                              offered for selection at all. A tick that the server
                              would refuse is worse than no tick: it would let the
                              count beside the button promise something it cannot do.
                            */}
                            <Checkbox
                              checked={selection.has(user.id)}
                              disabled={user.id === firstAdminId}
                              onChange={() => selection.toggle(user.id)}
                              aria-label={`Select ${user.name}`}
                              title={user.id === firstAdminId ? 'The first admin account cannot be deleted.' : undefined}
                            />
                          </TableSelectCell>
                          {/*
                            The face, then the name. The 32px ringed initials tile
                            that used to sit here was cut because it was the same
                            rounded box the icon frames were — decoration on a row
                            identified by its text. What comes back is different:
                            a real photo when there is one, and the initials only
                            as the fallback for when there is not, through the same
                            `Avatar` the header uses. So the row still reads by its
                            name, and the picture annotates rather than replaces it.
                          */}
                          <TableCell title={cellTitle('Staff Identity', user.name)}>
                            <div className="flex min-w-0 items-center gap-2">
                              <Avatar name={user.name} imageUrl={user.imageUrl} size="md" />
                              <span className="truncate leading-none text-app-ink dark:text-zinc-100">{user.name}</span>
                            </div>
                          </TableCell>
                          <TableCell title={cellTitle('Email', user.email)}>{user.email}</TableCell>
                          <TableCell title={cellTitle('Phone', user.phone)}>{user.phone}</TableCell>
                          <TableCell title={cellTitle('RBAC Role', user.role)}><StatusLabel tone={user.role === 'admin' ? 'purple' : 'accent'}>{user.role}</StatusLabel></TableCell>
                          <TableCell className="text-app-ink dark:text-zinc-200" title={cellTitle('Position', user.position)}>{user.position}</TableCell>
                          <TableCell className="text-app-ink dark:text-zinc-200" title={cellTitle('Branch', branchName(user.branchId))}>{branchName(user.branchId)}</TableCell>
                        </TableRow>
                      ))}
                      {filteredUsers.length === 0 && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={7} className="whitespace-normal py-10 text-center text-sm text-app-text-muted dark:text-zinc-500">No users match your search.</TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
                {/*
                  Only when there is more than one page. The band exists to frame the
                  pager, so an empty pager would leave a stray strip under the last
                  row — which is why the two tables that take a `footer` prop are
                  handed one only when it has something in it.
                */}
                {total > limit && (
                  <div className="border-t px-4 py-3">
                    <Pagination page={page} limit={limit} total={total} onPageChange={goToPage} />
                </div>
              )}
              </div>
            </CardContent>
          </Card>

      <Modal isOpen={isModalOpen} onClose={closeModal} title={editingUserId ? 'Edit User' : 'Create User'} maxWidth="max-w-2xl">
        <form onSubmit={submitForm} className="space-y-4">
          {actionError && <InlineAlert message={actionError} onDismiss={() => setActionError(null)} />}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Input required value={form.name} onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))} placeholder="Staff identity" />
            <Input required type="email" value={form.email} onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))} placeholder="Email" />
            <Input required value={form.phone} onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value }))} placeholder="Phone number" />
            <Select value={form.role} onChange={(e) => { const role = e.target.value as RbacRole; setForm((prev) => ({ ...prev, role, access: getDefaultAccess(role) })); }}>
              <option value="admin">admin</option>
              <option value="staff">staff</option>
            </Select>
            {/*
              A plain dropdown, per the standing rule — no switcher. It is required
              and starts empty: an account with no branch is not a valid state, and
              a silent default would put staff in the wrong shop.
            */}
            <Select
              required
              value={form.branchId}
              onChange={(e) => setForm((prev) => ({ ...prev, branchId: e.target.value }))}
              disabled={editingUserId !== null && form.branchId === ''}
            >
              <option value="" disabled>Branch</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>{branch.name}</option>
              ))}
            </Select>
            <Input required value={form.position} onChange={(e) => setForm((prev) => ({ ...prev, position: e.target.value }))} placeholder="Position" />
            <DateField
              value={form.createdAt}
              onChange={(value) => setForm((prev) => ({ ...prev, createdAt: value }))}
              ariaLabel="Date created"
              placeholder="YYYY-MM-DD"
            />
            {/*
              The one field on this form that says what it wants, before the
              manager submits.

              Everything else is a placeholder — including this one, until now —
              and a placeholder stops being visible the moment you start typing,
              which is exactly when the rule matters. So the requirement lives
              underneath the field as real text, and it changes with the mode:
              on create it is the rule, on edit it is "leave blank to keep",
              because an empty password here means "do not touch it" and the
              dialog gives no other hint of that.

              While the password is unacceptable the hint is replaced by the
              reason — one sentence, in the place the eye already is — and the
              submit button is disabled. Both are the same `passwordRuleViolation`
              the API applies, run against the same blocklist, so nothing here
              promises a password that will be refused a moment later.
            */}
            <div className="md:col-span-2">
              <Input
                required={!editingUserId}
                minLength={PASSWORD_MIN_LENGTH}
                maxLength={PASSWORD_MAX_LENGTH}
                type="password"
                value={form.password}
                onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
                placeholder={editingUserId ? 'New password' : 'Password'}
              />
              {passwordProblem ? (
                <p className="mt-1.5 text-xs text-red-700 dark:text-red-300">{passwordProblem}</p>
              ) : (
                <p className="mt-1.5 text-xs text-app-text-muted dark:text-zinc-500">
                  {editingUserId ? PASSWORD_HINT_EDIT : PASSWORD_HINT_CREATE}
                </p>
              )}
              {form.password !== '' && <PasswordStrengthMeter password={form.password} />}
            </div>
          </div>

          <SurfaceCard className="space-y-3 p-3">
            <Label as="span">Profile Photo</Label>
            {/*
              Only for an account that already exists. A photo attaches to a
              profile row, and on *create* there is not one yet — the row is made
              by the same submit that would be carrying the file. So the control
              states the order rather than offering a picker that cannot work,
              and a manager who wants a new hire's face in the directory does it
              in the same dialog one save later, without hunting for the feature.
            */}
            {!editingUserId ? (
              <p className="text-xs text-app-text-muted dark:text-zinc-500">
                Save this user first — a photo can be added once the account exists.
              </p>
            ) : (
              <div className="flex items-start gap-3">
                {/*
                  The same renderer the header and the list use, one size up
                  again: the dialog can afford a larger face than a table row,
                  and reusing `Avatar` here is what keeps the preview showing
                  exactly what will appear elsewhere.
                */}
                <Avatar name={form.name} imageUrl={photoUrl} className="h-12 w-12 text-sm" />
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="text-xs text-app-text-muted dark:text-zinc-500">
                    Optional. Shown in the account menu and beside this person's name in the list.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {/*
                      The picker is an `sr-only` input driven by a real Button —
                      the same arrangement the business logo uses, so the control
                      is styled by the design system rather than by the browser.
                    */}
                    <input
                      ref={photoFileInputRef}
                      type="file"
                      accept={PROFILE_PHOTO_CONTENT_TYPES.join(',')}
                      onChange={handlePhotoFile}
                      className="sr-only"
                      aria-label="Choose a profile photo"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={isUploadingPhoto}
                      onClick={() => photoFileInputRef.current?.click()}
                    >
                      {isUploadingPhoto ? 'Uploading…' : photoUrl ? 'Replace photo' : 'Choose photo'}
                    </Button>
                    {/*
                      Remove is offered only when there is something to remove.
                      A disabled control would raise the question of what it would
                      do, and the answer — nothing — is not worth a button.
                    */}
                    {photoUrl && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={isUploadingPhoto}
                        onClick={handleRemovePhoto}
                        aria-label={`Remove the photo for ${form.name}`}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                  {photoError && <InlineAlert variant="inline" message={photoError} onDismiss={() => setPhotoError(null)} />}
                </div>
              </div>
            )}
          </SurfaceCard>

          <SurfaceCard className="space-y-3 p-3">
            <Label as="span">
              {isAdminTier(form.role) ? 'Admin Page Access' : 'Staff Page Access'}
            </Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {roleAccessOptions.map((key) => {
                const item = NAV_ITEMS.find((nav) => nav.key === key);
                if (!item) return null;
                return (
                  <label key={key} className="inline-flex items-center gap-2 rounded-[var(--radius-button)] border px-3 py-2 text-md font-medium text-app-ink dark:text-zinc-300">
                    {/*
                      The shared Checkbox, not a bare input. This was the last
                      hand-rolled box in the app — it had drifted to `rounded
                      border accent-app-accent`, a mix of Tailwind's default
                      radius and a native accent, so it was already a different
                      shape from every other box on screen. Read-only: the page
                      access grid is derived from the role, not ticked by hand.
                    */}
                    <Checkbox checked={form.access.includes(key)} disabled readOnly />
                    {item.label}
                  </label>
                );
              })}
            </div>
          </SurfaceCard>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="secondary" onClick={closeModal} disabled={isSaving}>Cancel</Button>
            <Button type="submit" variant="primary" isLoading={isSaving} disabled={passwordProblem !== null}>
              {editingUserId ? 'Save Changes' : 'Create User'}
            </Button>
          </div>
        </form>
      </Modal>

      <DeleteConfirmModal
        isOpen={isDeleteModalOpen}
        itemLabels={usersToDelete.map((user) => user.name)}
        isBusy={isDeleting}
        onClose={closeDeleteModal}
        onConfirm={confirmDelete}
      >
        {actionError && <InlineAlert message={actionError} onDismiss={() => setActionError(null)} />}
      </DeleteConfirmModal>
    </div>
  );
}
