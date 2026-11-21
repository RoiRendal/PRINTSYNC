// Keep these paths aligned with the protected routes in AppRouter.tsx.
const RETURNABLE_PATHS = new Set([
  '/dashboard',
  '/orders',
  '/inventory',
  '/inventory/categories',
  '/pos',
  '/analytics',
  '/analytics/sales',
  '/analytics/products',
  '/analytics/forecast',
  '/analytics/sales/history',
  '/analytics/products/history',
  '/analytics/forecast/history',
  '/customers',
  '/users',
  '/audit',
  '/settings',
]);

type ReturnLocation = {
  pathname?: unknown;
  search?: unknown;
  hash?: unknown;
};

/** Accept only known app routes from router state; never treat a return path as a URL. */
export function getLoginReturnTo(state: unknown, canAccess: (pathname: string) => boolean): string | null {
  if (typeof state !== 'object' || state === null) return null;
  const from = (state as { from?: unknown }).from;
  if (typeof from !== 'object' || from === null) return null;

  const { pathname, search = '', hash = '' } = from as ReturnLocation;
  const isOrderDetail = typeof pathname === 'string' && /^\/orders\/[^/\\%?#]+$/.test(pathname);
  if (typeof pathname !== 'string' || (!RETURNABLE_PATHS.has(pathname) && !isOrderDetail)) return null;
  if (!canAccess(pathname)) return null;
  if (typeof search !== 'string' || (search !== '' && (!search.startsWith('?') || /[#\\\u0000-\u001f]/.test(search)))) {
    return null;
  }
  if (typeof hash !== 'string' || (hash !== '' && (!hash.startsWith('#') || /[\\\u0000-\u001f]/.test(hash)))) {
    return null;
  }

  return `${pathname}${search}${hash}`;
}
