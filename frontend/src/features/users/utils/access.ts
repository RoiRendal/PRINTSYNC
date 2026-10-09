import { ADMIN_PAGE_ACCESS, STAFF_PAGE_ACCESS, type PageAccessKey } from '../../../shared/constants/navigation';
import type { RbacRole } from '../types';

/**
 * Clamps a raw access list to the pages the given role is allowed to see.
 *
 * Both the session payload (derived from backend permissions) and the user
 * directory rows pass through here, so the sidebar, route guards and user
 * management UI always agree on what a role can reach.
 */
export function normalizeAccess(role: RbacRole, access?: string[]): PageAccessKey[] {
  const allowed = isAdminTier(role) ? ADMIN_PAGE_ACCESS : STAFF_PAGE_ACCESS;
  const candidate: string[] = access && access.length ? access : allowed;
  return Array.from(new Set(candidate)).filter((entry): entry is PageAccessKey =>
    (allowed as readonly string[]).includes(entry),
  );
}

/** Default page access granted to a newly created user of the given role. */
export function getDefaultAccess(role: RbacRole): PageAccessKey[] {
  return normalizeAccess(role);
}

/**
 * Whether this role sees the full admin page list.
 *
 * One predicate rather than the `role === 'admin'` comparison repeated at each
 * call site. It used to compare against two names, and the history is the reason
 * it stays a named function even though it now tests one: the third role was added
 * in a single branch-rollout change and there were three such comparisons, each of
 * which would have quietly demoted it to a staff page list if it had been missed.
 * The mirror of this lives on the backend in `modules/users/roleAccess.ts`, which
 * derives `can_view_all_branches` from the same rule.
 */
export function isAdminTier(role: RbacRole): boolean {
  return role === 'admin';
}
