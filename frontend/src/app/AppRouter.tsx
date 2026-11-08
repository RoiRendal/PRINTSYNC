import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './layout/AppLayout';
import { AppProviders } from './providers/AppProviders';
import { useAuth } from '../app/stores/useAuthStore';
import LoginPage from '../features/auth/pages/LoginPage';
import { NAV_ITEMS } from '../shared/constants/navigation';
import { ErrorBoundary } from '../shared/components/feedback/ErrorBoundary';
import { PageSkeleton } from '../shared/components/feedback/PageSkeleton';

const Dashboard = lazy(() => import('../features/dashboard/pages/DashboardPage'));
const Inventory = lazy(() => import('../features/inventory/pages/InventoryPage'));
const Uoms = lazy(() => import('../features/inventory/pages/UomsPage'));
const InventoryCategories = lazy(() => import('../features/inventory/pages/InventoryCategoriesPage'));
const POS = lazy(() => import('../features/orders/pages/POSPage'));
const AnalyticsLayout = lazy(() => import('../features/analytics/pages/AnalyticsLayout'));
const Analytics = lazy(() => import('../features/analytics/pages/AnalyticsPage'));
const SalesPerformance = lazy(() => import('../features/analytics/pages/SalesPerformancePage'));
const ProductTrends = lazy(() => import('../features/analytics/pages/ProductTrendPage'));
const AnalyticsForecast = lazy(() => import('../features/analytics/pages/ForecastPage'));
const InsightHistory = lazy(() => import('../features/analytics/pages/InsightHistoryPage'));
const UserManagement = lazy(() => import('../features/users/pages/UserManagementPage'));
const Orders = lazy(() => import('../features/orders/pages/OrdersPage'));
const OrderDetail = lazy(() => import('../features/orders/pages/OrderDetailPage'));
const Settings = lazy(() => import('../features/settings/pages/SettingsPage'));
const Customers = lazy(() => import('../features/customers/pages/CustomersPage'));
const AuditLog = lazy(() => import('../features/audit/pages/AuditLogPage'));

/**
 * The authenticated shell.
 *
 * The order of the two conditions is the whole point. The shell renders even
 * while the session is unknown, because its frame — sidebar column, header, page
 * toolbar — is already decided; only the two things that depend on WHO is signed
 * in are not. `Layout` takes `navLoading` for exactly that, so the boot screen is
 * this layout with placeholders in it rather than a second copy of the layout
 * that could drift away from the real one.
 *
 * What stood here before was a full-screen spinner gated ahead of `Layout`, so
 * the shell could not paint until the session call returned: the window showed
 * nothing, then a spinner, then the app. Now the frame is up from the first
 * commit and only its contents fill in.
 *
 * `!currentUser` is checked AFTER the loading flag, so a signed-out visitor is
 * redirected rather than left looking at the shell.
 */
function ProtectedLayout() {
  const { currentUser, isSessionLoading } = useAuth();
  const location = useLocation();

  return (
    <Layout navLoading={isSessionLoading || !currentUser}>
      {isSessionLoading ? (
        <PageSkeleton />
      ) : currentUser ? (
        <Suspense fallback={<PageSkeleton className="min-h-[60vh]" />}>
          <Outlet />
        </Suspense>
      ) : (
        <Navigate
          to="/login"
          replace
          state={{
            from: {
              pathname: location.pathname,
              search: location.search,
              hash: location.hash,
            },
          }}
        />
      )}
    </Layout>
  );
}

function NavigateToFirstAllowedPage() {
  const { currentUser, isSessionLoading } = useAuth();
  if (isSessionLoading) {
    return <PageSkeleton className="p-6" />;
  }
  if (!currentUser) {
    return <Navigate to="/login" replace />;
  }
  const firstAllowed = NAV_ITEMS.find((item) => currentUser.access.includes(item.key));
  return <Navigate to={firstAllowed?.path ?? '/login'} replace />;
}

function RequirePageAccess({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { canAccess } = useAuth();
  if (!canAccess(location.pathname)) {
    return <NavigateToFirstAllowedPage />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProviders>
        <BrowserRouter>
          <Routes>
            {/*
              Send the bare entry point through the protected shell. It owns the
              session-loading state, so a returning user is never sent through
              the login route while `/auth/session` is still resolving.
            */}
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route element={<ProtectedLayout />}>
              {/*
                Dashboard remains at `/dashboard`; the bare address is the
                internal entry point and routes signed-out users to login and
                signed-in users to the first page their role can access.
              */}
              <Route
                path="/dashboard"
                element={
                  <RequirePageAccess>
                    <Dashboard />
                  </RequirePageAccess>
                }
              />
              <Route path="/orders" element={<RequirePageAccess><Orders /></RequirePageAccess>} />
              {/*
                The order's own record, at an address of its own — where the
                dialog's "See Full Details" goes, and the only surface that can
                be deep-linked. A child of `/orders`, so it inherits the same
                guard through `getNavItem`'s parent lookup: no second grant, and
                no NAV_ITEMS entry, because a sub-page gets no row of its own.
                `navigation.ts` names the toolbar through a pattern for exactly
                this reason — a dynamic route the exact-match map missed would
                silently name the screen "Dashboard".
              */}
              <Route path="/orders/:orderId" element={<RequirePageAccess><OrderDetail /></RequirePageAccess>} />
              <Route path="/inventory" element={<RequirePageAccess><Inventory /></RequirePageAccess>} />
              <Route path="/inventory/categories" element={<RequirePageAccess><InventoryCategories /></RequirePageAccess>} />
              <Route path="/uoms" element={<RequirePageAccess><Uoms /></RequirePageAccess>} />
              <Route path="/pos" element={<RequirePageAccess><POS /></RequirePageAccess>} />
              {/*
                Analytics is a parent route with seven screens under it: the
                index, one per objective, and one history page per objective —
                where every generated insight for that section is listed. The
                guard sits on the PARENT so all of them are covered by one
                check — and `RequirePageAccess` reads the full location, so a
                child resolves through `getPageAccessKey`'s parent lookup to
                the same `analytics` key. Without that lookup a child would
                resolve to `undefined`, which `canAccess` reads as "allowed",
                and a staff account could have opened one by typing its
                address.

                None of these children is a `NAV_ITEMS` entry: that array is both
                the sidebar's contents and the access vocabulary, and a sub-page
                gets no row of its own.
              */}
              <Route path="/analytics" element={<RequirePageAccess><AnalyticsLayout /></RequirePageAccess>}>
                <Route index element={<Analytics />} />
                <Route path="sales" element={<SalesPerformance />} />
                <Route path="products" element={<ProductTrends />} />
                <Route path="forecast" element={<AnalyticsForecast />} />
                {/*
                  The history pages. One shared component, three features — the
                  table is identical and only the rows behind it differ. Each is
                  addressed by the section it belongs to, matching the paths the
                  panel's "View History" button navigates to.
                */}
                <Route
                  path="sales/history"
                  element={
                    <InsightHistory
                      feature="sales"
                      backTo="/analytics/sales"
                      backLabel="Back to Sales Performance"
                    />
                  }
                />
                <Route
                  path="products/history"
                  element={
                    <InsightHistory
                      feature="trend"
                      backTo="/analytics/products"
                      backLabel="Back to Product Trends"
                    />
                  }
                />
                <Route
                  path="forecast/history"
                  element={
                    <InsightHistory
                      feature="forecast"
                      backTo="/analytics/forecast"
                      backLabel="Back to Inventory Forecast"
                    />
                  }
                />
              </Route>
              <Route path="/customers" element={<RequirePageAccess><Customers /></RequirePageAccess>} />
              <Route path="/users" element={<RequirePageAccess><UserManagement /></RequirePageAccess>} />
              <Route path="/audit" element={<RequirePageAccess><AuditLog /></RequirePageAccess>} />
              <Route path="/settings" element={<RequirePageAccess><Settings /></RequirePageAccess>} />
            </Route>
            <Route path="*" element={<NavigateToFirstAllowedPage />} />
          </Routes>
        </BrowserRouter>
      </AppProviders>
    </ErrorBoundary>
  );
}
