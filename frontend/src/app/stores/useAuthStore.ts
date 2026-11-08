import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { usersApi } from '../../features/users/api/usersApi';
import type { AuthUser, RbacRole } from '../../features/users/types';
import { getDefaultAccess, normalizeAccess } from '../../features/users/utils/access';
import { ApiError, readApiErrorBody } from '../../shared/api/errors';
import { ADMIN_PAGE_ACCESS, getPageAccessKey, type PageAccessKey } from '../../shared/constants/navigation';

interface AuthState {
  currentUser: AuthUser | null;
  permissions: Awaited<ReturnType<typeof usersApi.session>>['permissions'];
  isSessionLoading: boolean;
  authError: string | null;
  /** Guards against duplicate `/auth/session` calls (StrictMode double-mounts). */
  hasAttemptedRestore: boolean;
  /**
   * Called once from the app shell to rehydrate the session cookie.
   * Re-entrant: subsequent calls are no-ops until the user signs out.
   */
  restoreSession: () => Promise<void>;
  login: (email: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  canAccess: (path: string) => boolean;
  getDefaultAccess: (role: RbacRole) => PageAccessKey[];
}

/** Maps a backend session payload onto the RBAC user used across the UI. */
const toAuthUser = (user: Awaited<ReturnType<typeof usersApi.session>>): AuthUser | null => {
  if (!user) return null;
  /**
   * The session's role, taken from the server.
   *
   * This used to be inferred from permissions (`users.manage` => admin), which
   * worked while there were exactly two roles. There are three now, and
   * inferring would silently label every `owner` as `admin` — losing the one
   * distinction that matters for branch reporting. The API returns `role`
   * directly, so the client reads it rather than reconstructing it.
   *
   * `normalizeAccess` is still called just below: it clamps the access list to the
   * pages the role may reach, so a permission granted to a narrower role cannot
   * widen the sidebar. That is why a read-only role holding `users.read` without
   * `users.manage` stays clamped even though the role now comes from the server.
   */
  const role: RbacRole = user.role;
  // Backend permissions look like `orders.read`; the page key is the prefix.
  const access = user.permissions
    .map((permission) => permission.split('.')[0])
    .filter((permission): permission is PageAccessKey => ADMIN_PAGE_ACCESS.includes(permission as PageAccessKey));
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role,
    position: user.position,
    // Carried through from the session so the UI can name the signed-in user's own
    // branch without a second request, and so a head-office account knows it may
    // reach across branches (Phase 4 surfaces that as a selector).
    branchId: user.branchId ?? null,
    canViewAllBranches: user.canViewAllBranches === true,
    // The optional profile photo. Carried through explicitly like every other
    // field here: the header avatar reads it, and `null` is the "no photo" state
    // that makes it draw initials.
    imageUrl: user.imageUrl ?? null,
    access: normalizeAccess(role, access),
  };
};

export const useAuthStore = create<AuthState>()((set, get) => ({
  currentUser: null,
  permissions: [],
  isSessionLoading: true,
  authError: null,
  hasAttemptedRestore: false,

  restoreSession: async () => {
    if (get().hasAttemptedRestore) return;
    set({ hasAttemptedRestore: true, isSessionLoading: true });
    try {
      const session = await usersApi.session();
      set({ currentUser: toAuthUser(session), permissions: session.permissions, isSessionLoading: false, authError: null });
    } catch (error: unknown) {
      const isUnauthenticated = error instanceof ApiError && error.status === 401;
      const errorCode = readApiErrorBody(error)?.code;
      set({
        currentUser: null,
        permissions: [],
        isSessionLoading: false,
        authError: isUnauthenticated
          ? null
          : errorCode === 'PROFILE_NOT_PROVISIONED'
            ? 'Your staff account is not set up in PRINTSYNC yet. Ask your branch administrator to finish setting it up.'
            : error instanceof TypeError
              ? 'We could not reach PRINTSYNC to check your saved session. Check your connection and try signing in below. If it still does not respond, ask your branch administrator to check the service.'
              : 'We could not verify your saved session. Try signing in below. If your account is not recognized, ask your branch administrator to confirm it is set up.',
      });
    }
  },

  login: async (email, password) => {
    set({ authError: null });
    try {
      const sessionUser = await usersApi.login({ email, password });
      set({
        currentUser: toAuthUser(sessionUser),
        permissions: sessionUser.permissions,
        isSessionLoading: false,
        authError: null,
      });
      return true;
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        const errorCode = readApiErrorBody(error)?.code;
        const authError = error.status === 401
          ? 'Email or password does not match. Check the email address and try again. If you no longer know your password, ask your branch administrator to reset it.'
          : error.status === 429
            ? 'Too many sign-in attempts. Wait 15 minutes, then try again.'
            : errorCode === 'PROFILE_NOT_PROVISIONED'
              ? 'Your sign-in is valid, but your staff account is not set up in PRINTSYNC yet. Ask your branch administrator to finish setting it up.'
              : error.status >= 500
                ? 'The sign-in service could not complete your request. Try again in a few minutes. If it continues, ask your branch administrator to check PRINTSYNC.'
                : 'We could not sign you in. Check your email and password, then try again. If your account is not recognized, ask your branch administrator to confirm it is set up.';
        set({ authError });
      } else if (error instanceof TypeError) {
        set({ authError: 'We could not reach PRINTSYNC. Check your connection and try again. If it still does not respond, ask your branch administrator to check the service.' });
      } else {
        set({ authError: 'We could not sign you in. Try again. If it continues, ask your branch administrator to check your account.' });
      }
      return false;
    }
  },

  logout: async () => {
    await usersApi.logout();
    set({ currentUser: null, permissions: [], authError: null, hasAttemptedRestore: false });
  },

  canAccess: (path) => {
    const { currentUser } = get();
    if (!currentUser) return false;
    const key = getPageAccessKey(path);
    if (!key) return true;
    return currentUser.access.includes(key);
  },

  getDefaultAccess,
}));

/**
 * Drop-in replacement for the removed `AuthContext`.
 *
 * `useShallow` keeps the returned object identity stable so consumers only
 * re-render when one of the selected values actually changes.
 */
export function useAuth() {
  return useAuthStore(
    useShallow((state) => ({
      currentUser: state.currentUser,
      isSessionLoading: state.isSessionLoading,
      authError: state.authError,
      login: state.login,
      logout: state.logout,
      canAccess: state.canAccess,
      getDefaultAccess: state.getDefaultAccess,
    })),
  );
}
