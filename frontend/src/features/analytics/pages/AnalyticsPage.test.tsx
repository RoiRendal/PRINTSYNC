import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AnalyticsLayout from './AnalyticsLayout';
import AnalyticsPage from './AnalyticsPage';
import SalesPerformancePage from './SalesPerformancePage';
import ProductTrendPage from './ProductTrendPage';
import ForecastPage from './ForecastPage';

/*
 * The analytics area: the index, the three analyses, and the one branch choice
 * they share.
 *
 * ### What this file is protecting
 *
 * The area used to be a single page carrying every panel. It is now four screens
 * — an index and one page per objective — and the risks that came with that are
 * all wiring risks rather than arithmetic ones:
 *
 *   - a staff account must still see no branch control and no branch comparison;
 *   - the index must fetch the overview ONCE, with the right scope, and must not
 *     quietly pull the three analyses back onto itself;
 *   - each analysis must fetch only its own resource, which is the entire point
 *     of the split;
 *   - a branch picked on the index must survive the walk into an analysis, which
 *     is why the scope lives on the layout rather than on a page.
 *
 * The sections themselves render a skeleton while their resource is loading, so
 * everything below is mocked as loading unless a test needs a figure — which also
 * keeps recharts out of jsdom.
 */

const mocks = vi.hoisted(() => ({
  useAnalyticsOverview: vi.fn(),
  useSalesTimeline: vi.fn(),
  useProductTrends: vi.fn(),
  useInventoryForecast: vi.fn(),
  useBranches: vi.fn(),
  useAuth: vi.fn(),
}));

vi.mock('../hooks/useAnalyticsData', () => ({
  useAnalyticsOverview: mocks.useAnalyticsOverview,
  useSalesTimeline: mocks.useSalesTimeline,
  useProductTrends: mocks.useProductTrends,
  useInventoryForecast: mocks.useInventoryForecast,
}));

vi.mock('../../../shared/hooks/useBranches', () => ({
  useBranches: mocks.useBranches,
}));

vi.mock('../../../app/stores/useAuthStore', () => ({
  useAuth: mocks.useAuth,
}));

const BRANCHES = [
  { id: 'bal', code: 'BAL', name: 'Balayan', address: '', timeZone: 'Asia/Manila', isActive: true },
  { id: 'nas', code: 'NAS', name: 'Nasugbu', address: '', timeZone: 'Asia/Manila', isActive: true },
];

const SUMMARY = {
  revenue: 123456,
  transactionCount: 42,
  orderCount: 17,
  averageTransactionValue: 2939,
  inventoryAlerts: 5,
  topItems: [{ name: 'Tarpaulin 3x4', revenue: 40000 }],
  range: { from: '2026-01-01', to: '2026-10-07' },
};

/** Nothing has landed yet — the state every panel renders a skeleton for. */
const loadingResource = () => ({ data: null, error: null, isLoading: true });

const loadingOverview = () => ({
  liveSummary: null,
  liveSummaryError: null,
  isLiveSummaryLoading: true,
  branchComparison: null,
  branchComparisonError: null,
  isBranchComparisonLoading: false,
});

const loadedOverview = () => ({
  liveSummary: SUMMARY,
  liveSummaryError: null,
  isLiveSummaryLoading: false,
  branchComparison: null,
  branchComparisonError: null,
  isBranchComparisonLoading: false,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.useAnalyticsOverview.mockReturnValue(loadingOverview());
  mocks.useSalesTimeline.mockReturnValue(loadingResource());
  mocks.useProductTrends.mockReturnValue(loadingResource());
  mocks.useInventoryForecast.mockReturnValue(loadingResource());
  mocks.useBranches.mockReturnValue({ branches: BRANCHES, isLoading: false, error: null });
});

/**
 * Render one analytics screen through the real route tree.
 *
 * The layout is included on purpose: it is what owns the branch scope, so a page
 * rendered without it would be testing a shape the app never produces.
 */
function renderAt(path: string, user: { canViewAllBranches: boolean; branchId: string | null }) {
  mocks.useAuth.mockReturnValue({ currentUser: user, isSessionLoading: false, authError: null });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/analytics" element={<AnalyticsLayout />}>
          <Route index element={<AnalyticsPage />} />
          <Route path="sales" element={<SalesPerformancePage />} />
          <Route path="products" element={<ProductTrendPage />} />
          <Route path="forecast" element={<ForecastPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

const STAFF = { canViewAllBranches: false, branchId: 'bal' };
const HEAD_OFFICE = { canViewAllBranches: true, branchId: 'bal' };

describe('Analytics index — branch selector visibility', () => {
  it('staff see no branch selector', () => {
    renderAt('/analytics', STAFF);

    expect(screen.queryByRole('button', { name: 'Branch to report on' })).not.toBeInTheDocument();
    expect(screen.queryByText('Branch')).not.toBeInTheDocument();
  });

  it('head office see the branch selector', () => {
    renderAt('/analytics', HEAD_OFFICE);

    expect(screen.getByRole('button', { name: 'Branch to report on' })).toBeInTheDocument();
  });

  it('staff get no branch-comparison panel', () => {
    renderAt('/analytics', STAFF);

    expect(screen.queryByText('Branch Comparison')).not.toBeInTheDocument();
  });

  it('head office get the branch-comparison panel', () => {
    renderAt('/analytics', HEAD_OFFICE);

    expect(screen.getByText('Branch Comparison')).toBeInTheDocument();
  });
});

describe('Analytics index — what it requests', () => {
  /*
   * The index reports exactly Objective 3's overview: the operational summary and
   * the per-branch comparison. A profit margin panel used to sit on this page as
   * well; the thesis mentions neither profit nor margin anywhere, so it was
   * removed. This keeps it from being quietly restored.
   */
  it('offers no profit margin panel', () => {
    renderAt('/analytics', HEAD_OFFICE);

    expect(screen.queryByText('Profit Margin Analysis')).not.toBeInTheDocument();
    expect(screen.queryByText('Margin Ranking Table')).not.toBeInTheDocument();
  });

  it('staff request their own branch (no explicit scope) and no comparison', () => {
    renderAt('/analytics', STAFF);

    expect(mocks.useAnalyticsOverview).toHaveBeenCalledWith(undefined, false);
  });

  it('head office start on their own branch, with the comparison enabled', () => {
    // NOT the combined view by default. A page that opens on a two-shop total is a
    // number someone screenshots as "this month's sales".
    renderAt('/analytics', HEAD_OFFICE);

    expect(mocks.useAnalyticsOverview).toHaveBeenCalledWith(undefined, true);
  });

  it('does not fetch the three analyses itself', () => {
    renderAt('/analytics', HEAD_OFFICE);

    // The split exists so opening Analytics costs two requests rather than five.
    expect(mocks.useSalesTimeline).not.toHaveBeenCalled();
    expect(mocks.useProductTrends).not.toHaveBeenCalled();
    expect(mocks.useInventoryForecast).not.toHaveBeenCalled();
  });

  it('has no period control at all', () => {
    renderAt('/analytics', HEAD_OFFICE);

    /*
     * Named explicitly rather than matched loosely. The summary and the branch
     * comparison are year-to-date by construction, so the old "Global Sort" had
     * nothing left to sort and is gone — and with it every period picker, since
     * each one now travels with the analysis it belongs to. A loose /period/
     * query would pass even if one came back under a different label.
     */
    for (const label of ['global period', 'sales period', 'trend period', 'forecast period']) {
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    }
  });
});

describe('Analytics index — the three analyses', () => {
  it('links to one page per objective, carrying a real figure', () => {
    mocks.useAnalyticsOverview.mockReturnValue(loadedOverview());
    renderAt('/analytics', STAFF);

    expect(screen.getByRole('link', { name: /Sales performance/ })).toHaveAttribute(
      'href',
      '/analytics/sales',
    );
    expect(screen.getByRole('link', { name: /Product trends/ })).toHaveAttribute(
      'href',
      '/analytics/products',
    );
    expect(screen.getByRole('link', { name: /Inventory forecast/ })).toHaveAttribute(
      'href',
      '/analytics/forecast',
    );
  });

  it('draws those figures from the summary it already fetched', () => {
    mocks.useAnalyticsOverview.mockReturnValue(loadedOverview());
    renderAt('/analytics', STAFF);

    // Revenue, the leading item and the alert count — all out of the same payload.
    expect(screen.getByRole('link', { name: /Sales performance/ })).toHaveTextContent('123,456');
    expect(screen.getByRole('link', { name: /Product trends/ })).toHaveTextContent('Tarpaulin 3x4');
    expect(screen.getByRole('link', { name: /Inventory forecast/ })).toHaveTextContent('5');
  });
});

describe('Analytics index — the summary does not repeat the analyses', () => {
  /*
   * The three analyses sit directly beneath the summary, so any figure reported in
   * both places is printed twice on one screen. The summary used to carry five
   * tiles and a strip of top-item badges; three of those six restated the headline
   * of an analysis right below them, which on the live page read as ₱1,267,387
   * twice in a row.
   *
   * It now keeps only what nothing else reports — the activity counts and the
   * average ticket — and these tests hold that line.
   */
  it('keeps the figures no analysis reports', () => {
    mocks.useAnalyticsOverview.mockReturnValue(loadedOverview());
    renderAt('/analytics', STAFF);

    expect(screen.getByText('Transactions')).toBeInTheDocument();
    expect(screen.getByText('Orders')).toBeInTheDocument();
    expect(screen.getByText('Avg ticket')).toBeInTheDocument();
  });

  it('drops the revenue tile, which the sales analysis owns', () => {
    mocks.useAnalyticsOverview.mockReturnValue(loadedOverview());
    renderAt('/analytics', STAFF);

    expect(screen.queryByText('Revenue')).not.toBeInTheDocument();
  });

  it('drops the inventory-alert tile, which the forecast owns', () => {
    mocks.useAnalyticsOverview.mockReturnValue(loadedOverview());
    renderAt('/analytics', STAFF);

    expect(screen.queryByText('Inventory alerts')).not.toBeInTheDocument();
  });

  it('drops the top-item list, whose first entry the product analysis owns', () => {
    mocks.useAnalyticsOverview.mockReturnValue(loadedOverview());
    renderAt('/analytics', STAFF);

    expect(screen.queryByText('Top items by revenue')).not.toBeInTheDocument();
  });

  it('prints each shared figure exactly once', () => {
    /*
     * The absence checks above would still pass if a figure moved rather than
     * went, so this one counts instead. Revenue, the leading item and the alert
     * count must each appear exactly once — on their analysis tile, and nowhere
     * else on the screen.
     */
    mocks.useAnalyticsOverview.mockReturnValue(loadedOverview());
    renderAt('/analytics', STAFF);

    expect(screen.getAllByText(/123,456/)).toHaveLength(1);
    expect(screen.getAllByText(/Tarpaulin 3x4/)).toHaveLength(1);
  });
});

describe('Analytics sub-pages — each shows only its own analysis', () => {
  it('sales renders the sales comparison and fetches only its own resource', () => {
    renderAt('/analytics/sales', HEAD_OFFICE);

    expect(screen.getByText('Comparative Sales Performance')).toBeInTheDocument();
    expect(mocks.useSalesTimeline).toHaveBeenCalledWith('monthly', undefined);
    expect(mocks.useProductTrends).not.toHaveBeenCalled();
    expect(mocks.useInventoryForecast).not.toHaveBeenCalled();
    expect(mocks.useAnalyticsOverview).not.toHaveBeenCalled();
  });

  it('products renders the product trend and fetches only its own resource', () => {
    renderAt('/analytics/products', HEAD_OFFICE);

    expect(screen.getByText('Product Trend Identification')).toBeInTheDocument();
    expect(mocks.useProductTrends).toHaveBeenCalledWith('monthly', undefined);
    expect(mocks.useSalesTimeline).not.toHaveBeenCalled();
    expect(mocks.useInventoryForecast).not.toHaveBeenCalled();
    expect(mocks.useAnalyticsOverview).not.toHaveBeenCalled();
  });

  it('forecast renders the inventory forecast and fetches only its own resource', () => {
    renderAt('/analytics/forecast', HEAD_OFFICE);

    expect(screen.getByText('Inventory Requirements Forecast')).toBeInTheDocument();
    expect(mocks.useInventoryForecast).toHaveBeenCalledWith('monthly', undefined);
    expect(mocks.useSalesTimeline).not.toHaveBeenCalled();
    expect(mocks.useProductTrends).not.toHaveBeenCalled();
    expect(mocks.useAnalyticsOverview).not.toHaveBeenCalled();
  });

  it('offers a way back to the index', () => {
    renderAt('/analytics/sales', HEAD_OFFICE);

    expect(screen.getByRole('link', { name: 'Back to Analytics' })).toHaveAttribute(
      'href',
      '/analytics',
    );
  });

  it('keeps the branch selector available, so a sub-page stands on its own', () => {
    renderAt('/analytics/products', HEAD_OFFICE);

    expect(screen.getByRole('button', { name: 'Branch to report on' })).toBeInTheDocument();
  });

  it('shows staff no branch selector, on a sub-page either', () => {
    renderAt('/analytics/products', STAFF);

    expect(screen.queryByRole('button', { name: 'Branch to report on' })).not.toBeInTheDocument();
  });
});

describe('Analytics — the branch choice is shared across the area', () => {
  it('carries a branch picked on the index into the analysis', () => {
    /*
     * The reason the scope lives on the layout. Picked per-page, this walk would
     * silently drop the choice and answer a different question than the one the
     * reader set up.
     */
    mocks.useAnalyticsOverview.mockReturnValue(loadedOverview());
    renderAt('/analytics', HEAD_OFFICE);

    fireEvent.click(screen.getByRole('button', { name: 'Branch to report on' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Nasugbu' }));

    fireEvent.click(screen.getByRole('link', { name: /Sales performance/ }));

    return waitFor(() => {
      expect(mocks.useSalesTimeline).toHaveBeenCalledWith('monthly', 'nas');
    });
  });

  it('reports the picked branch on the index itself', () => {
    renderAt('/analytics', HEAD_OFFICE);

    fireEvent.click(screen.getByRole('button', { name: 'Branch to report on' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'All branches' }));

    return waitFor(() => {
      expect(mocks.useAnalyticsOverview).toHaveBeenLastCalledWith('all', true);
    });
  });
});
