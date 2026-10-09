import type { UserRole } from '@printsync/shared-types';

/**
 * The admin-tier predicate, and the single place the cross-branch rule is stated.
 *
 * ### Why one predicate instead of `role === 'admin'` at each call site
 *
 * The frontend learned this the hard way: `features/users/utils/access.ts` carries
 * the same function, and its comment records that when a third role was added there
 * were three separate `role === 'admin'` comparisons, each of which would have
 * silently demoted the new role to a staff page list if it had been missed.
 *
 * The same reasoning applies in reverse now that the role set is shrinking. The
 * cross-branch flag is derived from the role in two places — `users.service.ts`
 * when an account is created or edited, and `scripts/provisionUser.ts` when one is
 * provisioned from a runbook — and those two have already drifted apart once
 * (`provisionUser.ts`'s header records the window where it could not create a
 * head-office account at all). Both call this.
 *
 * ### Why admin implies cross-branch read
 *
 * `owner` used to be the only role with `profiles.can_view_all_branches`, which is
 * what the head-office analytics branch picker and `requireHeadOffice` read. That
 * role held exactly the same permission set as `admin` — so the distinction lived
 * entirely in this flag. Merging the role (`20261009000100_merge_owner_into_admin.sql`)
 * makes "is an admin" and "may read across branches" the same statement.
 *
 * **This is a read widening only.** It grants nothing on a write path:
 * `getCallerBranch` and `assertRowBelongsToBranch` do not consult it, so an admin
 * still cannot create, edit or delete another branch's rows.
 */
export function isAdminTier(role: UserRole): boolean {
  return role === 'admin';
}
