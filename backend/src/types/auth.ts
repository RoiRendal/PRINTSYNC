/**
 * The authenticated identity, as this API actually uses it.
 *
 * Deliberately narrower than Supabase's `User`. Two things read a user object:
 * `loadAuthContext`, which needs `id` to look up the profile, and
 * `sessionUserPayload`, which reports `id` and `email`. Nothing reads the rest.
 *
 * ### Why it is not `User` any more
 *
 * `User` is the shape `supabase.auth.getUser()` returns, and that call used to be
 * the only way a token was accepted. Since `services/tokenVerification.ts` can
 * prove a token locally, there are now two sources for this object — GoTrue, and
 * a set of verified JWT claims. Typing the field as `User` would force the local
 * path to fabricate the twenty-odd fields it never saw, which is exactly the kind
 * of made-up data a reader would later trust.
 *
 * `email` is optional-and-possibly-undefined to match `User`'s own declaration, so
 * a GoTrue `User` is still assignable to it unchanged.
 */
export interface AuthenticatedUser {
  id: string;
  email?: string | undefined;
}

export interface AuthenticatedRequestContext {
  user: AuthenticatedUser;
  profile: {
    id: string;
    name: string;
    phone: string;
    position: string;
    roleId: string;
    /**
     * The role NAME, mirroring `public.roles.name`.
     *
     * The session payload reports this so the client's `isAdminTier` can compare a
     * name instead of a uuid it has no table for. Kept in step with the allow-list
     * in `users.service.ts` and the frontend's `utils/access.ts`.
     */
    role: 'admin' | 'staff';
    /**
     * The branch this account belongs to.
     *
     * `null` only in the window between the auth row existing and its profile
     * row being written — `loadAuthContext` rejects such a request with 403
     * `PROFILE_NOT_PROVISIONED` before it reaches a handler, so a handler can
     * treat a non-null value as guaranteed. (Phase 2 makes the column NOT NULL.)
     */
    branchId: string | null;
    /**
     * Head-office branch capability. It enables cross-branch reads and explicit
     * single-branch writes on supported routes such as inventory. The combined
     * `all` scope is never a valid write target; staff remain pinned to their own
     * branch by `writeBranchFromRequest`.
     *
     * True for every `admin` and false for every `staff` account since the `owner`
     * role was merged into `admin` (`20261009000100_merge_owner_into_admin.sql`).
     * It is still carried as a field rather than replaced by a role comparison,
     * because the route-level branch resolvers read it and keeping the grant
     * explicit is what makes it auditable.
     */
    canViewAllBranches: boolean;
    /**
     * Public URL of this account's optional profile photo, or `null`.
     *
     * The session payload carries it so the account menu can render the photo
     * without a second request. `null` is the intended "no photo" state — the
     * client falls back to the account's initials, which is what every account
     * rendered before photos existed — so it is not an error condition.
     */
    imageUrl: string | null;
  };
  permissions: string[];
}
