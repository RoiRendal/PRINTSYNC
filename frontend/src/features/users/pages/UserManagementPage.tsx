import React, { useMemo, useRef, useState } from 'react';

import { PageAccessKey, STAFF_PAGE_ACCESS } from '../../../shared/constants/navigation';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { ImageGridSkeleton } from '../../../shared/components/feedback/ImageGridSkeleton';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { TableSearchStatus } from '../../../shared/components/feedback/TableSearchStatus';
import { useTableSearch } from '../../../shared/hooks/useTableSearch';
import { usersApi } from '../api/usersApi';
import {
  Avatar,
  Button,
  DeleteConfirmModal,
  SurfaceCard,
  Input,
  Label,
  Modal,
  Pagination,
  Select,
} from '../../../shared/components/ui';
import type { ViewShape } from '../../../shared/components/ui';
import { describeApiError } from '../../../shared/api/errors';
import { showSuccessToast } from '../../../shared/lib/toast';
import { readFileAsDataUrl } from '../../../shared/lib/readFileAsDataUrl';
import { usePersistentView } from '../../../shared/hooks/usePersistentView';
import { useRefocusOnChange } from '../../../shared/hooks/useRefocusOnChange';
import { useUserContext } from '../../../app/stores/useUserStore';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import type { ProfilePhotoPayload, RbacRole, UserSummary } from '../types';
import { useBranches } from '../../../shared/hooks/useBranches';
import { normalizeAccess } from '../utils/access';
import { PROFILE_PHOTO_CONTENT_TYPES, profilePhotoFileProblem } from '../utils/profilePhoto';
import {
  PASSWORD_HINT_CREATE,
  PASSWORD_HINT_EDIT,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  passwordRuleViolation,
} from '../utils/passwordRule';
import { PasswordStrengthMeter } from '../components/PasswordStrengthMeter';
import { PhotoCropModal } from '../components/PhotoCropModal';
import { UserImageGrid } from '../components/UserImageGrid';
import { UserTable } from '../components/UserTable';
import { PROTECTED_USER_IDS, SELF_DELETE_ALLOWED_USER_IDS } from '../userDeletionPolicy';
import { useAuth } from '../../../app/stores/useAuthStore';

/**
 * Which shape the staff directory is drawn in.
 *
 * `list` is the table this screen has always had, `image` is the gallery — the
 * same pair, with the same names, the stock list offers. The table stays the
 * default because every existing link into this screen expects it.
 */
const DEFAULT_USERS_VIEW: ViewShape = 'list';

interface FormState {
  name: string;
  email: string;
  phone: string;
  role: RbacRole;
  /**
   * Required, with no default.
   *
   * Every account belongs to exactly one branch. Defaulting this to the first
   * branch would silently file a new Nasugbu hire under Balayan, and the mistake
   * would only surface when they logged in and saw the wrong shop's stock — so an
   * unset value has to block the save rather than resolve itself.
   */
  branchId: string;
  password: string;
  access: PageAccessKey[];
}

const EMPTY_FORM: FormState = {
  name: '',
  email: '',
  phone: '',
  role: 'staff',
  branchId: '',
  password: '',
  access: STAFF_PAGE_ACCESS,
};

export default function UserManagement() {
  const { users, total, page, limit, isUsersLoading, userError, refreshUsers, goToPage, createUser, updateUser, deleteUser, setUserPhoto, removeUserPhoto } = useUserContext();
  const { currentUser, getDefaultAccess, logout } = useAuth();
  const { branches } = useBranches();
  const protectedUserIds = useMemo(() => {
    const ids = new Set<string>(PROTECTED_USER_IDS);
    if (currentUser?.id && !SELF_DELETE_ALLOWED_USER_IDS.some((id) => id === currentUser.id)) {
      ids.add(currentUser.id);
    }
    return ids;
  }, [currentUser?.id]);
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
  /** Current photo URL, or a local data URL while a new user's photo waits for creation. */
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  /** Cropped photo waiting to upload once its user profile exists or an upload can be retried. */
  const [preparedPhoto, setPreparedPhoto] = useState<ProfilePhotoPayload | null>(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const photoFileInputRef = useRef<HTMLInputElement>(null);
  /**
   * The picked file, waiting to be cropped.
   *
   * Holding the data URL here rather than uploading straight from the picker is
   * what puts the crop step between the two: the file is read, the crop dialog
   * opens on it, and only the confirmed square is uploaded. `null` means the
   * crop step is closed — `PhotoCropModal` reads that as its own `isOpen`.
   */
  const [pendingPhoto, setPendingPhoto] = useState<{ dataUrl: string; fileName: string } | null>(null);

  /*
   * The chosen view lives in the URL, exactly as the stock list's does, so a
   * refresh keeps it, Back returns to the previous one, and a link can say which
   * shape it opens in. `list` is the default AND the clear value, so choosing the
   * table removes the param rather than storing `?usersView=list` and the common
   * case stays a clean `/users`.
   */
  const [usersView, setUsersViewParam] = usePersistentView('usersView', 'users', DEFAULT_USERS_VIEW, ['list', 'image'] as const);

  // Switching shape unmounts the toolbar that held the picker, so focus is
  // restored to the rebuilt one. See the hook for why it cannot live in the
  // dropdown itself.
  useRefocusOnChange('button[aria-label="Users view"]', usersView);

  const searchResults = useTableSearch({
    query: search, rows: users, total, page, limit, goToPage, load: usersApi.list,
    matches: (user, query) =>
        user.name.toLowerCase().includes(query) ||
        user.email.toLowerCase().includes(query) ||
        user.phone.toLowerCase().includes(query),
  });
  const filteredUsers = searchResults.rows;

  /*
   * Tick state lives on the page, and the rows on offer exclude protected accounts.
   * Withholding them here — rather than letting the table tick a row the server
   * will refuse — keeps "select all" and its count honest.
   */
  const selectableUserIds = useMemo(
    () => filteredUsers.filter((user) => !protectedUserIds.has(user.id)).map((user) => user.id),
    [filteredUsers, protectedUserIds],
  );
  const selection = useRowSelection(selectableUserIds);

  const openCreate = () => {
    setEditingUserId(null);
    setForm(EMPTY_FORM);
    setActionError(null);
    /* Clear any photo candidate left from the last modal session. */
    setPhotoUrl(null);
    setPreparedPhoto(null);
    setPhotoError(null);
    setPendingPhoto(null);
    setIsModalOpen(true);
  };

  const openEdit = (user: UserSummary) => {
    setEditingUserId(user.id);
    setForm({
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      branchId: user.branchId ?? '',
      password: '',
      // The shared contract types `access` as `string[]` (the API may emit codes
      // this client does not know); the form works in `PageAccessKey`, so clamp
      // on the way in — the same rule the user store applies to every row.
      access: normalizeAccess(user.role, user.access),
    });
    setPhotoUrl(user.imageUrl);
    setPreparedPhoto(null);
    setPhotoError(null);
    setPendingPhoto(null);
    setActionError(null);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingUserId(null);
    setForm(EMPTY_FORM);
    setPhotoUrl(null);
    setPreparedPhoto(null);
    setPhotoError(null);
    setPendingPhoto(null);
    setActionError(null);
  };

  /**
   * Reads the chosen file and opens the 1:1 crop step — it does NOT upload.
   *
   * The upload happens once the square is confirmed, so what is stored is the
   * square the admin chose rather than whatever a centre crop lands on. The
   * file-type and size checks still run first, so an unacceptable file is refused
   * before the crop UI opens on it.
   */
  const handlePhotoFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    setPhotoError(null);
    const file = event.target.files?.[0];
    /* Cleared so picking the same file twice still fires `change`. */
    event.target.value = '';
    if (!file) return;

    const problem = profilePhotoFileProblem(file);
    if (problem) {
      setPhotoError(problem);
      return;
    }

    try {
      setPendingPhoto({ dataUrl: await readFileAsDataUrl(file), fileName: file.name });
    } catch (error) {
      setPhotoError(describeApiError(error, 'The photo could not be read.'));
    }
  };

  /** Uploads one cropped photo through the same endpoint used by the edit flow. */
  const uploadProfilePhoto = async (userId: string, payload: ProfilePhotoPayload) => {
    setPhotoError(null);
    setIsUploadingPhoto(true);
    try {
      const imageUrl = await setUserPhoto(userId, payload);
      setPhotoUrl(imageUrl);
      setPreparedPhoto(null);
      showSuccessToast('Profile photo updated');
      return true;
    } catch (error) {
      setPhotoError(describeApiError(error, 'The photo could not be uploaded.'));
      return false;
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  /**
   * Keeps a new user's cropped photo locally until the account exists. For an
   * existing user, the same confirmation uploads it immediately.
   */
  const handleCropConfirm = async ({ dataUrl, sizeBytes }: { dataUrl: string; sizeBytes: number }) => {
    if (!pendingPhoto) return;
    setPendingPhoto(null);
    setPhotoError(null);
    const payload: ProfilePhotoPayload = {
      dataUrl,
      fileName: pendingPhoto.fileName,
      /* The cropper emits JPEG or WebP; the name is kept for the audit entry. */
      contentType: dataUrl.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/webp',
      sizeBytes,
    };
    setPreparedPhoto(payload);

    if (!editingUserId) {
      setPhotoUrl(dataUrl);
      return;
    }

    await uploadProfilePhoto(editingUserId, payload);
  };

  const handleRemovePhoto = async () => {
    if (preparedPhoto && (!photoUrl || photoUrl === preparedPhoto.dataUrl)) {
      setPreparedPhoto(null);
      setPhotoUrl(null);
      setPhotoError(null);
      return;
    }
    if (!editingUserId) return;
    setPhotoError(null);
    setPreparedPhoto(null);
    setIsUploadingPhoto(true);
    try {
      await removeUserPhoto(editingUserId);
      showSuccessToast('Profile photo removed');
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

    const deletedCurrentUser =
      currentUser !== null &&
      targets.some((user) => user.id === currentUser.id) &&
      !failures.some((failure) => failure.user.id === currentUser.id);
    if (deletedCurrentUser) {
      const deletedCount = targets.length - failures.length;
      if (deletedCount > 1) showSuccessToast(`${deletedCount} users deleted`);
      selection.clear();
      closeDeleteModal();
      await logout();
      return;
    }

    if (failures.length === 0) {
      selection.clear();
      closeDeleteModal();
      showSuccessToast(targets.length === 1 ? 'User deleted' : `${targets.length} users deleted`);
      return;
    }
    if (targets.length > failures.length) showSuccessToast(`${targets.length - failures.length} users deleted`);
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
    if (pendingPhoto || isUploadingPhoto) return;
    setActionError(null);
    setIsSaving(true);
    try {
      if (editingUserId) {
        await updateUser(editingUserId, form);
        showSuccessToast('User updated');
        if (preparedPhoto && !(await uploadProfilePhoto(editingUserId, preparedPhoto))) return;
      } else {
        const createdUser = await createUser(form);
        showSuccessToast('User created');
        if (preparedPhoto) {
          /*
           * The profile-photo endpoint needs the new profile ID. If upload fails,
           * keep the dialog in edit mode with the cropped photo ready to retry;
           * the account creation itself has already succeeded.
           */
          if (!(await uploadProfilePhoto(createdUser.id, preparedPhoto))) {
            setEditingUserId(createdUser.id);
            return;
          }
        }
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
  /*
   * The skeleton matches the shape the user is about to get, so `?usersView=image`
   * does not flash a table before the gallery arrives — the same rule the stock
   * list follows. Both fill the same reserved height, so the swap does not jump
   * the page.
   *
   * It is only for the FIRST paint — see `CustomersPage` for the full note.
   * `refreshUsers()` sets the same `isLoading` the skeleton watches, so without
   * the row check a reload would replace the whole directory, toolbar and all,
   * with a placeholder.
   */
  if (isUsersLoading && users.length === 0) {
    return usersView === 'image'
      ? <ImageGridSkeleton label="users" className="min-h-64" />
      : <TableSkeleton columns={5} className="min-h-64" />;
  }
  if (userError && users.length === 0) return <ErrorState message={userError} onRetry={refreshUsers} className="min-h-64" />;

  /*
   * Built once and handed to whichever view is showing. Both render it inside
   * their own card footer, so the band sits in the same place in either shape —
   * and only when there is more than one page, because the band belongs to the
   * pager and an empty one would leave a stray strip under the last row.
   */
  const pager = searchResults.total > limit
    ? <Pagination page={searchResults.page} limit={limit} total={searchResults.total} onPageChange={searchResults.goToPage} />
    : undefined;

  /*
   * The two shapes are handed the SAME props — the same filtered users, the same
   * search term, the same `selection` object and the same pager — so switching
   * views cannot silently drop a search, reset a tick, or change which page is
   * showing. The only thing that differs is the component.
   */
  const sharedViewProps = {
    searchTerm: search,
    onSearchTermChange: setSearch,
    onRefresh: () => refreshUsers(),
    isRefreshing: isUsersLoading || searchResults.isSearching,
    onAddUser: openCreate,
    onEditUser: openEdit,
    onDeleteSelected: openDeleteSelected,
    selection,
    protectedUserIds,
    branchName,
    view: usersView,
    onViewChange: setUsersViewParam,
    footer: pager,
  };

  return (
    <div className="space-y-5">
      {userError && users.length > 0 && (
        <InlineAlert message={`${userError} Showing the last loaded users.`} />
      )}
      <TableSearchStatus {...searchResults} />
      {usersView === 'image' ? (
        <UserImageGrid users={filteredUsers} {...sharedViewProps} />
      ) : (
        <UserTable users={filteredUsers} {...sharedViewProps} />
      )}

      <Modal isOpen={isModalOpen} onClose={closeModal} dismissible={!isSaving && !isUploadingPhoto} title={editingUserId ? 'Edit User' : 'Create User'} maxWidth="max-w-2xl">
        <form onSubmit={submitForm} className="space-y-4">
          {actionError && <InlineAlert message={actionError} onDismiss={() => setActionError(null)} />}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="block space-y-1.5"><Label as="span" required>{editingUserId ? 'Full Name' : 'Staff identity'}</Label><Input data-autofocus required value={form.name} onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))} placeholder={editingUserId ? 'Full Name' : 'Staff identity'} /></label>
            <label className="block space-y-1.5"><Label as="span" required>Email</Label><Input required type="email" value={form.email} onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))} placeholder="Email" /></label>
            <label className="block space-y-1.5"><Label as="span" required>Phone number</Label><Input required type="tel" inputMode="numeric" maxLength={11} pattern="[0-9]{1,11}" value={form.phone} onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value.replace(/\D/g, '').slice(0, 11) }))} placeholder="11-digit phone number" /></label>
            <label className="block space-y-1.5">
              <Label as="span" required>Role</Label>
              <Select required value={form.role} onChange={(e) => { const role = e.target.value as RbacRole; setForm((prev) => ({ ...prev, role, access: getDefaultAccess(role) })); }}>
                <option value="admin">admin</option>
                <option value="staff">staff</option>
              </Select>
            </label>
            {/*
              A plain dropdown, per the standing rule — no switcher. It is required
              and starts empty: an account with no branch is not a valid state, and
              a silent default would put staff in the wrong shop.
            */}
            <label className="block space-y-1.5">
              <Label as="span" required>Branch</Label>
              <Select
                required
                value={form.branchId}
                onChange={(e) => setForm((prev) => ({ ...prev, branchId: e.target.value }))}
                disabled={editingUserId !== null && form.branchId === ''}
              >
                <option value="" disabled>Select branch</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>{branch.name}</option>
                ))}
              </Select>
            </label>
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
              <Label as="span" required={!editingUserId}>Password</Label>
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
                <p className="mt-1.5 text-xs text-ink-red-8">{passwordProblem}</p>
              ) : (
                <p className="mt-1.5 text-xs text-ink-gray-6">
                  {editingUserId ? PASSWORD_HINT_EDIT : PASSWORD_HINT_CREATE}
                </p>
              )}
              {form.password !== '' && <PasswordStrengthMeter password={form.password} />}
            </div>
          </div>

          <SurfaceCard className="space-y-3 p-3">
            <Label as="span">Profile Photo</Label>
            <div className="flex items-start gap-3">
              <Avatar name={form.name} imageUrl={preparedPhoto?.dataUrl ?? photoUrl} className="h-12 w-12 text-sm" />
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-xs text-ink-gray-6">
                  {editingUserId
                    ? 'Optional. Shown in the account menu and on this person’s card in Image View. Choose the square to keep after picking a file.'
                    : 'Optional. This photo will upload after you create the user. Choose the square to keep after picking a file.'}
                </p>
                <div className="flex flex-wrap items-center gap-2">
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
                  {editingUserId && preparedPhoto && (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={isUploadingPhoto}
                      onClick={() => void uploadProfilePhoto(editingUserId, preparedPhoto)}
                    >
                      Retry upload
                    </Button>
                  )}
                  {(photoUrl || preparedPhoto) && (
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
          </SurfaceCard>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="secondary" onClick={closeModal} disabled={isSaving || isUploadingPhoto}>Cancel</Button>
            <Button type="submit" variant="primary" isLoading={isSaving} disabled={passwordProblem !== null || isUploadingPhoto || pendingPhoto !== null}>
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
        note={usersToDelete.some((user) => user.id === currentUser?.id)
          ? 'This will delete your own account and sign you out.'
          : undefined}
      >
        {actionError && <InlineAlert message={actionError} onDismiss={() => setActionError(null)} />}
      </DeleteConfirmModal>

      {/*
        The crop step sits above the edit dialog, not inside it: it is a
        full-screen decision about one image, and nesting two modals would put
        one dialog's scrim over the other. Its own `isOpen` is derived from
        `pendingPhoto`, so it opens the moment a file is picked and closes on
        either Apply or Cancel.
      */}
      <PhotoCropModal
        sourceDataUrl={pendingPhoto?.dataUrl ?? null}
        fileName={pendingPhoto?.fileName ?? ''}
        onCancel={() => setPendingPhoto(null)}
        onConfirm={handleCropConfirm}
      />
    </div>
  );
}
