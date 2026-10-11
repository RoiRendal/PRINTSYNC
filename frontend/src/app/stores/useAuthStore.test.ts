import { describe, it, expect, beforeEach } from 'vitest';
import { useAuthStore } from './useAuthStore';
import { ADMIN_PAGE_ACCESS, STAFF_PAGE_ACCESS } from '../../shared/constants/navigation';
import type { AuthUser } from '../../features/users/types';

/*
 * `canAccess` is the app's page guard, and it is written the generous way round:
 * resolve the path to a permission key, and **allow the path when there is no
 * key**. That default is fine while every route is an exact match, and it stops
 * being fine the moment a route is nested — an unrecognised child would read as
 * "no key, therefore allowed" and let a staff account open a page the sidebar
 * never offers them.
 *
 * `getPageAccessKey` closes that by resolving a child to its parent, and these
 * tests prove the closure at the level that actually decides: the guard itself,
 * with the real store and the real access lists.
 */

function signInWith(access: readonly string[], canViewAllBranches = false) {
  useAuthStore.setState({
    currentUser: { access, canViewAllBranches } as unknown as AuthUser,
  });
}

const ANALYTICS_ROUTES = [
  '/analytics',
  '/analytics/sales',
  '/analytics/products',
  '/analytics/forecast',
];

beforeEach(() => {
  useAuthStore.setState({ currentUser: null });
});

describe('canAccess — the analytics area is closed to staff', () => {
  it.each(ANALYTICS_ROUTES)('refuses a staff account %s', (path) => {
    signInWith(STAFF_PAGE_ACCESS);

    expect(useAuthStore.getState().canAccess(path)).toBe(false);
  });

  it('still lets a staff account reach the pages it does have', () => {
    signInWith(STAFF_PAGE_ACCESS);

    // `/dashboard`, not `/` — the bare address is the public front door, so the
    // dashboard is no longer the root path.
    for (const path of ['/dashboard', '/orders', '/inventory', '/pos', '/customers']) {
      expect(useAuthStore.getState().canAccess(path)).toBe(true);
    }
  });
});

describe('canAccess — the analytics area is open to an admin', () => {
  it.each(ANALYTICS_ROUTES)('allows an admin %s', (path) => {
    signInWith(ADMIN_PAGE_ACCESS);

    expect(useAuthStore.getState().canAccess(path)).toBe(true);
  });
});

describe('canAccess — the other two behaviours are unchanged', () => {
  it('still allows a path it does not recognise', () => {
    // Deliberate, and relied on elsewhere: unknown paths are permissive rather
    // than fatal. Only paths that belong to a nav entry are ever restricted.
    signInWith(STAFF_PAGE_ACCESS);

    expect(useAuthStore.getState().canAccess('/not-a-page')).toBe(true);
  });

  it('allows nothing while signed out', () => {
    expect(useAuthStore.getState().canAccess('/analytics/sales')).toBe(false);
  });
});
