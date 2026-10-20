import { describe, it, expect } from 'vitest';
import {
  NAV_ITEMS,
  getNavItem,
  getPageAccessKey,
  getPageLabel,
} from './navigation';

/*
 * Which page a path belongs to, and which permission key guards it.
 *
 * This matters more than it looks. `useAuthStore.canAccess` is written as
 * "resolve the path to a key; if there is no key, allow it" — so anything this
 * module fails to recognise is PUBLIC to every signed-in account. Adding the
 * analytics sub-pages without teaching it about nested routes would have left
 * `/analytics/sales` open to a staff account whose sidebar never shows Analytics
 * at all: the link is hidden, but the address bar is not.
 *
 * The tests below pin both halves — that a nested path inherits its parent, and
 * that every path that resolved before still resolves to the same thing.
 */

describe('getPageAccessKey — existing paths are unchanged', () => {
  it.each(NAV_ITEMS.map((item) => [item.path, item.key] as const))(
    '%s still resolves to %s',
    (path, key) => {
      expect(getPageAccessKey(path)).toBe(key);
    },
  );

  it('resolves the empty path to the root, which is no longer a guarded page', () => {
    /*
     * `/` stopped being a nav entry when the front door moved onto it: the
     * application's home is `/dashboard` now. So the root resolves to
     * "unknown" — which `canAccess` reads as allowed, and which is exactly what
     * a public page needs. If this ever starts returning `dashboard` again,
     * someone has put a `'/'` entry back and every unrecognised path is about
     * to inherit dashboard permissions.
     */
    expect(getPageAccessKey('')).toBeUndefined();
    expect(getPageAccessKey('/dashboard')).toBe('dashboard');
  });
});

describe('getPageAccessKey — a nested path inherits its parent', () => {
  it('resolves an analytics sub-page to the analytics key', () => {
    expect(getPageAccessKey('/analytics/sales')).toBe('analytics');
    expect(getPageAccessKey('/analytics/products')).toBe('analytics');
    expect(getPageAccessKey('/analytics/forecast')).toBe('analytics');
  });

  it('resolves an insight history page to the analytics key', () => {
    // Two levels deep — the guard is about the parent, so the history pages are
    // covered by the same check as the section they belong to, with no separate
    // grant and no way to type the address past it.
    expect(getPageAccessKey('/analytics/sales/history')).toBe('analytics');
    expect(getPageAccessKey('/analytics/products/history')).toBe('analytics');
    expect(getPageAccessKey('/analytics/forecast/history')).toBe('analytics');
  });

  it('survives a trailing slash on the parent', () => {
    expect(getPageAccessKey('/analytics/')).toBe('analytics');
  });

  it('does not require the child to be a known sub-page', () => {
    // The guard is about the PARENT, not about enumerating children — a sub-page
    // added to the router later must not need a second edit here to be protected.
    expect(getPageAccessKey('/analytics/anything-at-all')).toBe('analytics');
    expect(getPageAccessKey('/orders/2026-0042')).toBe('orders');
  });
});

describe('getPageLabel — a nested page is named, never left to the default', () => {
  /*
   * The toolbar renders `getPageLabel(path) || 'Dashboard'`. A nested path that
   * this lookup does not know therefore does not lose a word — it names the
   * WRONG SCREEN, silently, and only on that one route. That is what happened
   * to the three insight-history pages, and it was caught by looking at the
   * deployed page rather than at the route.
   */
  it('names every analytics sub-page, at both depths', () => {
    for (const path of [
      '/analytics/sales',
      '/analytics/products',
      '/analytics/forecast',
      '/analytics/sales/history',
      '/analytics/products/history',
      '/analytics/forecast/history',
    ]) {
      const label = getPageLabel(path);
      expect(label, `${path} must have a label`).toBeTruthy();
      expect(label, `${path} must not fall back to the toolbar default`).not.toBe('Dashboard');
    }
  });

  it('keeps every labelled sub-page under the analytics key', () => {
    // The two lookups must agree on the same route set: a page the toolbar
    // names but the guard cannot place is a page outside the access vocabulary.
    for (const path of [
      '/analytics/sales',
      '/analytics/products',
      '/analytics/forecast',
      '/analytics/sales/history',
      '/analytics/products/history',
      '/analytics/forecast/history',
    ]) {
      expect(getPageAccessKey(path), `${path} must resolve to a guarded page`).toBe('analytics');
    }
  });
});

describe('getPageAccessKey — the root must not swallow everything', () => {
  /*
   * `'/'` is a prefix of every path, so a naive `startsWith` parent search would
   * resolve EVERY unknown path to `dashboard` — turning the permission check from
   * "unknown means allowed" into "unknown means dashboard only", which is a
   * different app. This is the trap the implementation excludes `'/'` for.
   */
  it('leaves an unknown top-level path unknown', () => {
    expect(getPageAccessKey('/not-a-page')).toBeUndefined();
    expect(getPageAccessKey('/not-a-page/child')).toBeUndefined();
  });

  it('does not treat a sibling as a child of the root', () => {
    expect(getPageAccessKey('/orders')).toBe('orders');
    expect(getPageAccessKey('/settings')).toBe('settings');
  });
});

describe('getNavItem', () => {
  it('prefers an exact match over a parent match', () => {
    expect(getNavItem('/analytics')?.key).toBe('analytics');
  });

  it('returns the owning entry for a nested path', () => {
    expect(getNavItem('/analytics/sales')?.key).toBe('analytics');
    expect(getNavItem('/analytics/sales')?.path).toBe('/analytics');
  });

  it('returns undefined for a path no entry owns', () => {
    expect(getNavItem('/not-a-page')).toBeUndefined();
  });
});

describe('getPageLabel', () => {
  it('names an exact route from the nav list', () => {
    expect(getPageLabel('/analytics')).toBe('Analytics');
    expect(getPageLabel('/dashboard')).toBe('Dashboard');
  });

  it('names a nested route from its own label', () => {
    expect(getPageLabel('/analytics/sales')).toBe('Sales Performance');
    expect(getPageLabel('/analytics/products')).toBe('Product Trends');
    expect(getPageLabel('/analytics/forecast')).toBe('Forecast');
  });

  it('has a label for every analytics sub-route, so the toolbar is never blank', () => {
    /*
     * Pins the coupling called out in the source: these keys must match the child
     * paths in `AppRouter.tsx`. If a route is renamed there, this fails — which is
     * the point, because the symptom otherwise is a toolbar that silently reads
     * "Dashboard" on a real screen.
     */
    for (const path of ['/analytics/sales', '/analytics/products', '/analytics/forecast']) {
      expect(getPageLabel(path)).toBeTruthy();
      expect(getPageAccessKey(path)).toBe('analytics');
    }
  });

  it('has no label for an unknown path', () => {
    expect(getPageLabel('/not-a-page')).toBeUndefined();
  });
});

describe('getPageLabel — a dynamic route is named by pattern', () => {
  /*
   * `/orders/<id>` is one screen whose address changes with the record, so it
   * cannot be a map entry. It is named by pattern instead — and the failure it
   * prevents is the same one the history pages had: a lookup that misses does
   * not leave the toolbar blank, it names the wrong screen ("Dashboard") on the
   * one route nobody re-checked.
   */
  it('names the order record whatever id it carries', () => {
    for (const id of ['ORD-0007', 'order-1', '2026-0042']) {
      expect(getPageLabel(`/orders/${id}`)).toBe('Order Production Detail');
    }
  });

  it('leaves the list itself on its own name', () => {
    expect(getPageLabel('/orders')).toBe('Orders');
  });

  it('does not swallow a deeper path under an order', () => {
    // The pattern is one segment deep on purpose: a future `/orders/<id>/…`
    // screen must state its own label rather than inherit this one.
    expect(getPageLabel('/orders/ORD-0007/history')).toBeUndefined();
  });

  it('resolves the same route to the orders key, so label and access agree', () => {
    expect(getPageAccessKey('/orders/ORD-0007')).toBe('orders');
  });
});
