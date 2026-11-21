import {
  LayoutDashboard,
  Box,
  ShoppingCart,
  BarChart3,
  Users,
  UserCircle,
  ClipboardList,
  Settings as SettingsIcon,
  ScrollText,
} from '../components/ui/icons';
import type { ComponentType } from 'react';

export type PageAccessKey =
  | 'dashboard'
  | 'orders'
  | 'inventory'
  | 'pos'
  | 'analytics'
  | 'customers'
  | 'users'
  | 'settings'
  | 'audit';

export interface NavItem {
  key: PageAccessKey;
  label: string;
  path: string;
  icon: ComponentType<{ className?: string }>;
}

export const ADMIN_PAGE_ACCESS: PageAccessKey[] = [
  'dashboard',
  'orders',
  'inventory',
  'pos',
  'analytics',
  'customers',
  'users',
  'settings',
  'audit',
];

export const STAFF_PAGE_ACCESS: PageAccessKey[] = [
  'orders',
  'pos',
  'inventory',
  'customers',
];

export const NAV_ITEMS: NavItem[] = [
  /*
   * The Dashboard has its own stable path. `/` is the internal entry point,
   * which routes signed-in users to the first page their role can access.
   */
  { key: 'dashboard', label: 'Dashboard', path: '/dashboard', icon: LayoutDashboard },
  { key: 'orders', label: 'Orders', path: '/orders', icon: ClipboardList },
  { key: 'inventory', label: 'Inventory', path: '/inventory', icon: Box },
  { key: 'pos', label: 'Point of Sale', path: '/pos', icon: ShoppingCart },
  { key: 'analytics', label: 'Analytics', path: '/analytics', icon: BarChart3 },
  { key: 'customers', label: 'Customers', path: '/customers', icon: UserCircle },
  { key: 'users', label: 'Users', path: '/users', icon: Users },
  { key: 'audit', label: 'Audit Log', path: '/audit', icon: ScrollText },
  { key: 'settings', label: 'Settings', path: '/settings', icon: SettingsIcon },
];

export function getFirstAllowedPath(access: readonly string[]): string {
  return NAV_ITEMS.find((item) => access.includes(item.key))?.path ?? '/';
}

/**
 * The nav entry that owns a path.
 *
 * An exact match wins. Failing that, the path is treated as a CHILD of a nav
 * entry — `/analytics/sales` belongs to `/analytics` — so a sub-page inherits
 * everything its parent has, including who may open it.
 *
 * `'/'` is deliberately excluded from the parent search. Every path starts with
 * it, so leaving it in would resolve every unrecognised route to `dashboard` and
 * quietly widen the permission check below to "everyone".
 *
 * No entry is `'/'` — it is an app entry route rather than a permissioned page.
 * The guard stays because it is cheap and the failure it prevents is silent:
 * the moment a `'/'` nav entry is added, every unknown path would become
 * `dashboard`.
 */
export function getNavItem(path: string): NavItem | undefined {
  const normalizedPath = path === '' ? '/' : path;
  const exact = NAV_ITEMS.find((item) => item.path === normalizedPath);
  if (exact) return exact;
  return NAV_ITEMS.find(
    (item) => item.path !== '/' && normalizedPath.startsWith(`${item.path}/`),
  );
}

/**
 * Which permission key guards a path.
 *
 * The parent lookup is not a convenience. `canAccess` treats an UNRECOGNISED
 * path as allowed, so a sub-page that resolved to `undefined` here would be
 * reachable by anyone who typed its address — while the sidebar went on hiding
 * the parent link from them. The guard would have been missing exactly where the
 * new routes appear.
 */
export function getPageAccessKey(path: string): PageAccessKey | undefined {
  return getNavItem(path)?.key;
}

/**
 * The name of the screen a path is on, for the page toolbar.
 *
 * Nested routes are listed here rather than in `NAV_ITEMS` because that array is
 * two things at once — the sidebar's contents AND the access vocabulary — and a
 * sub-page belongs in neither: it gets no sidebar row of its own, and it inherits
 * its parent's key instead of having one.
 *
 * ⚠ These keys must match the child paths declared in `AppRouter.tsx`. A rename
 * there without a rename here costs the toolbar its label, not the route.
 */
const NESTED_PAGE_LABELS: Record<string, string> = {
  '/analytics/sales': 'Sales Performance',
  '/analytics/products': 'Product Trends',
  '/analytics/forecast': 'Inventory Forecast',
  /*
   * The history pages are one level deeper again. They are listed rather than
   * derived because this map is exact-match: a path missing from it does not
   * lose a word from the label, it falls through to the toolbar's 'Dashboard'
   * default and names the wrong screen outright — which is exactly what
   * happened when these three routes were added without their labels, and was
   * caught by looking at the deployed page rather than at the route.
   */
  '/analytics/sales/history': 'Sales Performance History',
  '/analytics/products/history': 'Product Trends History',
  '/analytics/forecast/history': 'Inventory Forecast History',
  '/uoms': 'UOM',
  '/inventory/categories': 'Inventory Categories',
};

/**
 * Dynamic routes, named by pattern instead of by enumeration.
 *
 * `/orders/ORD-0007` is one screen, but the id changes — so the label cannot be
 * a map entry. The toolbar renders `getPageLabel(path) || 'Dashboard'`, so a
 * path this lookup does not know does not lose a word: it names the WRONG
 * SCREEN, silently, and only on that one route. That is what happened to the
 * three insight-history pages, and it was caught by looking at the deployed
 * page rather than at the route.
 *
 * One entry per parent, not one per record. `/orders/<id>` also resolves to the
 * parent's own key through `getNavItem`'s prefix search, so access and the label
 * always agree — unlike the historical pages, which needed both fixes.
 */
const DYNAMIC_PAGE_LABELS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /^\/orders\/[^/]+$/, label: 'Order Production Detail' },
];

export function getPageLabel(path: string): string | undefined {
  const normalizedPath = path === '' ? '/' : path;
  return (
    NAV_ITEMS.find((item) => item.path === normalizedPath)?.label ??
    NESTED_PAGE_LABELS[normalizedPath] ??
    DYNAMIC_PAGE_LABELS.find((entry) => entry.pattern.test(normalizedPath))?.label
  );
}
