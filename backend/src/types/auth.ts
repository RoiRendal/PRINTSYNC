import type { User } from '@supabase/supabase-js';

export interface AuthenticatedRequestContext {
  user: User;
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
     * Read-across access for analytics — the single exception to branch
     * separation, and it is **read-only and analytics-only** by design: it gates a
     * branch selector on reporting, never a cross-branch write.
     *
     * True for every `admin` and false for every `staff` account since the `owner`
     * role was merged into `admin` (`20261009000100_merge_owner_into_admin.sql`).
     * It is still carried as a field rather than replaced by a role comparison,
     * because `requireHeadOffice` and `resolveAnalyticsBranchFilter` both read it
     * and keeping the grant explicit is what makes it auditable.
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
