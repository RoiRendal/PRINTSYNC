import type { SupabaseClient } from '@supabase/supabase-js';
import type { PaginationParams, PaginatedResponse, UserRole } from '@printsync/shared-types';
import { AppError } from '../../shared/errors.js';
import { calculateRange, createPaginatedResponse } from '../../shared/pagination.js';
import { getShopTimeZone, toShopDateKey } from '../../shared/shopClock.js';
import { isAdminTier } from './roleAccess.js';

/**
 * Re-exported rather than redeclared.
 *
 * This file used to carry its own `'admin' | 'staff' | 'owner'` union, which was a
 * second copy of the contract the shared package already owns. It agreed by
 * inspection rather than by construction, so narrowing the shared type would have
 * left this one — and the `role` field on `UserSummary` below — still accepting a
 * role the API no longer creates. Aliasing it means the two cannot disagree.
 */
export type { UserRole };

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  position: string;
  branchId: string | null;
  canViewAllBranches: boolean;
  /** Public URL of the optional profile photo, or `null` for "none set". */
  imageUrl: string | null;
  createdAt: string;
  access: string[];
}

interface UserInput {
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  position: string;
  branchId: string;
  createdAt?: string | undefined;
  password?: string | undefined;
}

/**
 * The slice of a Supabase `AuthError` this service reasons about.
 *
 * Read defensively instead of importing the provider's type: the error arrives
 * through a promise rejection, so nothing guarantees its shape at runtime, and
 * a wrong assumption here would replace a useful message with a crash.
 */
interface AuthFailure {
  code: string | undefined;
  status: number | undefined;
  message: string | undefined;
}

function asAuthFailure(error: unknown): AuthFailure | null {
  if (!error || typeof error !== 'object') return null;
  const candidate = error as Record<string, unknown>;
  return {
    code: typeof candidate.code === 'string' ? candidate.code : undefined,
    status: typeof candidate.status === 'number' ? candidate.status : undefined,
    message: typeof candidate.message === 'string' ? candidate.message : undefined,
  };
}

/**
 * Supabase answers a duplicate email with `code: 'email_exists'`. The message
 * text is checked as well, because that code has not been present across every
 * provider version — and this is the single most likely way adding a staff
 * member fails: a manager re-adding somebody who already has an account.
 */
function isDuplicateEmail(failure: AuthFailure): boolean {
  if (failure.code === 'email_exists') return true;
  return /already\s+(been\s+)?registered|already\s+exists/i.test(failure.message ?? '');
}

/**
 * Turns a provider failure into something worth putting on screen.
 *
 * The distinction that matters: a 4xx is the provider judging the *request*, so
 * the message can be definite. A 5xx — or an error carrying no status at all —
 * is an outage, and reporting an outage as a bad request sends the manager
 * hunting for a typo that is not there.
 */
function authFailureToAppError(error: unknown, context: 'create' | 'update'): AppError {
  const failure = asAuthFailure(error);
  const fallbackCode = context === 'create' ? 'USER_CREATION_FAILED' : 'USER_UPDATE_FAILED';
  const fallbackVerb = context === 'create' ? 'created' : 'updated';

  if (failure && isDuplicateEmail(failure)) {
    return new AppError(409, 'EMAIL_ALREADY_REGISTERED', 'A user with this email address already exists.');
  }

  if (!failure || failure.status === undefined || failure.status >= 500) {
    return new AppError(
      503,
      'AUTH_SERVICE_UNAVAILABLE',
      `The user could not be ${fallbackVerb} because the authentication service is unavailable. Try again in a moment.`,
    );
  }

  /*
   * A 4xx from the provider. Its own wording is the most truthful thing
   * available here — "Password should be at least 6 characters" tells the
   * manager something a generic sentence cannot — so prefer it.
   */
  return new AppError(
    400,
    fallbackCode,
    failure.message?.trim() || 'The user details were rejected by the authentication service.',
  );
}

const permissionToPage: Record<string, string> = {
  'dashboard.read': 'dashboard',
  'orders.read': 'orders',
  'inventory.read': 'inventory',
  'pos.read': 'pos',
  'analytics.read': 'analytics',
  'users.read': 'users',
  'settings.manage': 'settings',
};

async function getRole(supabase: SupabaseClient, role: UserRole) {
  const { data, error } = await supabase
    .from('roles')
    .select('id, name')
    .eq('name', role)
    .single();

  if (error || !data) {
    throw new AppError(400, 'INVALID_ROLE', 'The requested role is not configured.');
  }
  return data;
}

async function getRoleAccess(supabase: SupabaseClient, roleId: string): Promise<string[]> {
  const { data: rolePermissions, error: rolePermissionsError } = await supabase
    .from('role_permissions')
    .select('permission_id')
    .eq('role_id', roleId);

  if (rolePermissionsError) {
    throw new AppError(503, 'PERMISSIONS_LOOKUP_FAILED', 'User permissions could not be loaded.');
  }

  const permissionIds = rolePermissions.map((entry) => entry.permission_id);
  if (permissionIds.length === 0) return [];

  const { data: permissions, error: permissionsError } = await supabase
    .from('permissions')
    .select('key')
    .in('id', permissionIds);

  if (permissionsError) {
    throw new AppError(503, 'PERMISSIONS_LOOKUP_FAILED', 'User permissions could not be loaded.');
  }

  return permissions
    .map((permission) => permissionToPage[permission.key])
    .filter((page): page is string => page !== undefined);
}

async function toSummary(
  supabase: SupabaseClient,
  profile: {
    id: string;
    name: string;
    phone: string;
    position: string;
    role_id: string;
    created_at: string;
    branch_id?: string | null;
    can_view_all_branches?: boolean | null;
    image_url?: string | null;
  },
  email: string,
  role: UserRole,
): Promise<UserSummary> {
  // The join date the directory shows is a calendar day in the shop's zone, not in
  // UTC — the same reason orders and payments are converted. `getShopTimeZone` is
  // cached, so this is not a settings read per row.
  const timeZone = await getShopTimeZone(supabase);
  return {
    id: profile.id,
    name: profile.name,
    email,
    phone: profile.phone,
    role,
    position: profile.position,
    branchId: profile.branch_id ? String(profile.branch_id) : null,
    canViewAllBranches: profile.can_view_all_branches === true,
    imageUrl: typeof profile.image_url === 'string' ? profile.image_url : null,
    createdAt: toShopDateKey(profile.created_at, timeZone),
    access: await getRoleAccess(supabase, profile.role_id),
  };
}

export async function listUsers(
  supabase: SupabaseClient,
  params: PaginationParams,
): Promise<PaginatedResponse<UserSummary>> {
  const { start, end } = calculateRange(params.page, params.limit);
  const { data: profiles, error, count } = await supabase
    .from('profiles')
    .select('id, name, phone, position, role_id, branch_id, can_view_all_branches, image_url, created_at, roles(name)', { count: 'exact' })
    .order('created_at', { ascending: true })
    .range(start, end);

  if (error) throw new AppError(503, 'USERS_LOOKUP_FAILED', 'Users could not be loaded.');

  const { data: authUsers, error: authUsersError } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (authUsersError) throw new AppError(503, 'USERS_LOOKUP_FAILED', 'Users could not be loaded.');

  const emails = new Map(authUsers.users.map((user) => [user.id, user.email ?? '']));
  const items = await Promise.all(profiles.map((profile) => {
    const role = (profile.roles as unknown as { name: UserRole } | null)?.name;
    /*
     * Every role the API can create must be listable.
     *
     * This check used to read `role !== 'admin' && role !== 'staff'`, written
     * before the owner role existed (`20261002000200_branches.sql`). Once an
     * owner account was provisioned, EVERY page of the directory that contained
     * the owner row threw — so `GET /users` answered 503, and the staff
     * management screen (`/users`) was unreachable for the only two roles that
     * can open it, admin and owner. That is the failure mode this guard was
     * meant to prevent, inverted.
     *
     * The list is driven by the same set the API accepts when creating a user
     * (`userSchema.role` in `users.routes.ts`) and the same one the frontend
     * treats as admin-tier (`features/users/utils/access.ts`). A role the enum
     * allows but this list omits is a 503 waiting for the next person to be
     * hired, so the three must move together.
     *
     * The `owner` role was merged into `admin` (`20261009000100`), so this list
     * is now genuinely two. A profile still naming `owner` is refused — and that
     * is correct, because `authService` refuses the same account at sign-in, so
     * such a row could not have been reached by a signed-in admin anyway.
     */
    if (role !== 'admin' && role !== 'staff') {
      throw new AppError(503, 'INVALID_ROLE_CONFIGURATION', 'A user has an invalid role configuration.');
    }
    return toSummary(supabase, profile, emails.get(profile.id) ?? '', role);
  }));
  return createPaginatedResponse(items, count ?? 0, params.page, params.limit);
}

/**
 * The branch a single account belongs to, or `null` if the profile is gone.
 *
 * A one-column read, for the one caller that needs the branch of a row it is
 * about to destroy: `DELETE /users/:id` must announce the change to the branch
 * that lost the account, and once the delete has run there is nothing left to
 * ask. `listUsers` would answer the same question by paging the whole directory
 * and an auth lookup — this reads the column it needs.
 */
export async function getUserBranch(supabase: SupabaseClient, id: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('branch_id')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new AppError(503, 'USERS_LOOKUP_FAILED', 'The user could not be loaded.');
  return data?.branch_id ? String(data.branch_id) : null;
}

export async function createUser(supabase: SupabaseClient, input: UserInput): Promise<UserSummary> {
  if (!input.password) {
    throw new AppError(400, 'PASSWORD_REQUIRED', 'A password is required when creating a user.');
  }

  const role = await getRole(supabase, input.role);
  const { data: createdAuth, error: authError } = await supabase.auth.admin.createUser({
    email: input.email.toLowerCase(),
    password: input.password,
    email_confirm: true,
  });

  /*
   * Previously every possible cause collapsed into one sentence — "The user
   * could not be created" — so a duplicate email, a rejected password and a
   * provider outage were indistinguishable on screen.
   */
  if (authError || !createdAuth.user) {
    throw authFailureToAppError(authError, 'create');
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .insert({
      id: createdAuth.user.id,
      name: input.name.trim(),
      phone: input.phone.trim(),
      position: input.position.trim(),
      role_id: role.id,
      branch_id: input.branchId,
      // Derived from the role rather than accepted from the client. Letting a
      // request set this flag directly would make the head-office exception a
      // thing any admin can grant themselves silently. `isAdminTier` is the one
      // definition of the rule — `scripts/provisionUser.ts` derives it the same
      // way, through the same helper.
      can_view_all_branches: isAdminTier(input.role),
      ...(input.createdAt ? { created_at: input.createdAt } : {}),
    })
    .select('id, name, phone, position, role_id, branch_id, can_view_all_branches, image_url, created_at')
    .single();

  if (profileError || !profile) {
    await supabase.auth.admin.deleteUser(createdAuth.user.id);
    throw new AppError(400, 'PROFILE_CREATION_FAILED', 'The user profile could not be created.');
  }

  return toSummary(supabase, profile, createdAuth.user.email ?? input.email, input.role);
}

export async function updateUser(supabase: SupabaseClient, id: string, input: UserInput): Promise<UserSummary> {
  const role = await getRole(supabase, input.role);
  const { error: authError } = await supabase.auth.admin.updateUserById(id, {
    email: input.email.toLowerCase(),
    ...(input.password ? { password: input.password } : {}),
  });
  if (authError) throw authFailureToAppError(authError, 'update');

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .update({
      name: input.name.trim(),
      phone: input.phone.trim(),
      position: input.position.trim(),
      role_id: role.id,
      branch_id: input.branchId,
      // Re-derived on every edit, not only on create: demoting an admin to staff
      // has to take the cross-branch read away, and leaving this column alone
      // would leave the account holding it.
      can_view_all_branches: isAdminTier(input.role),
      ...(input.createdAt ? { created_at: input.createdAt } : {}),
    })
    .eq('id', id)
    .select('id, name, phone, position, role_id, branch_id, can_view_all_branches, image_url, created_at')
    .single();

  if (profileError || !profile) throw new AppError(404, 'USER_NOT_FOUND', 'The user profile was not found.');
  return toSummary(supabase, profile, input.email, input.role);
}

export async function deleteUser(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.auth.admin.deleteUser(id);
  if (!error) return;

  const failure = asAuthFailure(error);
  /*
   * A missing user is a verdict about the request. Anything else is the
   * provider failing us, and reporting an outage as "the user was not found"
   * sends staff hunting for somebody who is right there on the screen.
   */
  if (failure?.status === 404) {
    throw new AppError(404, 'USER_NOT_FOUND', 'The user was not found.');
  }
  throw new AppError(
    503,
    'USER_DELETE_FAILED',
    'The user could not be deleted because the authentication service is unavailable. Try again in a moment.',
  );
}

// ─── Profile photo ──────────────────────────────────────────────────

/**
 * Writes the photo URL onto a profile, replacing whatever was there.
 *
 * Returns the **previous** URL as well as the new one, because the caller needs
 * it for two things and neither can be done afterwards: the audit row records
 * what was replaced, and the orphan sweep is told it may remove that object.
 *
 * `.select(...).single()` rather than a blind update so a nonexistent id is a
 * 404 instead of a silent success — the same reason `updateUser` selects back.
 */
export async function setProfilePhotoUrl(
  supabase: SupabaseClient,
  id: string,
  imageUrl: string,
): Promise<{ previousUrl: string | null; imageUrl: string; branchId: string | null }> {
  const previousUrl = await getProfilePhotoUrl(supabase, id);

  const { data, error } = await supabase
    .from('profiles')
    .update({ image_url: imageUrl })
    .eq('id', id)
    .select('id, image_url, branch_id')
    .single();

  if (error || !data) throw new AppError(404, 'USER_NOT_FOUND', 'The user profile was not found.');

  return {
    previousUrl,
    imageUrl: typeof data.image_url === 'string' ? data.image_url : imageUrl,
    branchId: data.branch_id ? String(data.branch_id) : null,
  };
}

/**
 * Clears the photo, returning the account to initials.
 *
 * `null` is the "no photo" state, not a missing value — the client renders
 * initials for it, which is what every account did before photos existed. This is
 * what makes the feature reversible rather than one-way.
 */
export async function clearProfilePhotoUrl(
  supabase: SupabaseClient,
  id: string,
): Promise<{ previousUrl: string | null; branchId: string | null }> {
  const previousUrl = await getProfilePhotoUrl(supabase, id);

  const { data, error } = await supabase
    .from('profiles')
    .update({ image_url: null })
    .eq('id', id)
    .select('id, branch_id')
    .single();

  if (error || !data) throw new AppError(404, 'USER_NOT_FOUND', 'The user profile was not found.');

  return { previousUrl, branchId: data.branch_id ? String(data.branch_id) : null };
}

/**
 * The profile's current photo URL, or `null`.
 *
 * Read separately from the write above because the orphan sweep needs every
 * account's live URL, and a caller that already has the row (`setProfilePhotoUrl`)
 * needs the *previous* value before it is overwritten. A missing profile yields
 * `null` here rather than throwing: at this point the caller is about to fail on
 * the update anyway, and that failure has the better message.
 */
export async function getProfilePhotoUrl(supabase: SupabaseClient, id: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('image_url')
    .eq('id', id)
    .maybeSingle();

  if (error) throw new AppError(503, 'USERS_LOOKUP_FAILED', 'The user profile could not be loaded.');
  return typeof data?.image_url === 'string' ? data.image_url : null;
}

/**
 * Every referenced photo URL across all profiles.
 *
 * ⚠ This is what the orphan sweep is given, and it must be **all** of them, not
 * just the one that changed. Uploads are namespaced by the acting admin, so one
 * folder can hold several users' photos; a sweep handed only the changed URL
 * would treat every other live photo as garbage and delete it.
 *
 * `null`s are kept rather than filtered, so a caller can pass the raw column
 * through without reasoning about it — the sweep ignores them.
 */
export async function listProfilePhotoUrls(supabase: SupabaseClient): Promise<(string | null)[]> {
  const { data, error } = await supabase.from('profiles').select('image_url');

  if (error) throw new AppError(503, 'USERS_LOOKUP_FAILED', 'User profiles could not be loaded.');
  return data.map((row) => (typeof row.image_url === 'string' ? row.image_url : null));
}
