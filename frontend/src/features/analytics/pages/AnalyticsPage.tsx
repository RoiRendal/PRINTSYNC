import { StatTile, StatTileRow } from '../../../shared/components/ui';
import { TileRowSkeleton } from '../../../shared/components/feedback/TileRowSkeleton';
import { useAuth } from '../../../app/stores/useAuthStore';
import { AnalyticsSummary } from '../components/AnalyticsSummary';
import { BranchComparisonSection } from '../components/BranchComparisonSection';
import { SectionCard } from '../components/SectionCard';
import { money } from '../components/analytics-types';
import { useAnalyticsOverview } from '../hooks/useAnalyticsData';
import { useAnalyticsScope } from '../hooks/useAnalyticsScope';
import { withBranchScope } from '../../../shared/lib/branchScope';

/**
 * The analytics index: where the area is, and the way into each analysis.
 *
 * ### Why this is a page of doorways rather than a page of charts
 *
 * It used to be the whole feature on one scroll — the summary, the branch
 * comparison and all three analyses, six cards deep, with a "Global Sort" control
 * fanned out across them. Informative and unreadable: a reader arriving with one
 * question had to scroll past three answers to find it.
 *
 * ERPNext never does this. Its workspaces carry a thin strip of number cards and
 * then *link out* to one full page per question — Selling alone links to 23
 * separate reports. So this page keeps the two panels that are genuinely about
 * the whole business, and hands the three analyses their own screens.
 *
 * ### Where the three figures on the cards come from
 *
 * Out of the summary payload this page already fetches. Revenue, the leading item
 * and the inventory-alert count are all counted numbers the server has already
 * computed, so the cards cost **no extra requests** — opening Analytics is two
 * calls, not the five it used to be, and each analysis then fetches only its own.
 *
 * The tiles are the same `StatTile` used everywhere else, given a `to`, which is
 * the pattern the shared component documents for exactly this: "the count and the
 * list behind it are one thing, so the tile *is* the way to that list".
 */
export default function AnalyticsPage() {
  const { branchScope } = useAnalyticsScope();
  const { currentUser } = useAuth();
  const isHeadOffice = currentUser?.canViewAllBranches === true;

  const {
    liveSummary,
    liveSummaryError,
    isLiveSummaryLoading,
    branchComparison,
    branchComparisonError,
    isBranchComparisonLoading,
  } = useAnalyticsOverview(branchScope, isHeadOffice);

  return (
    <div className="space-y-5">
      <AnalyticsSummary
        summary={liveSummary}
        error={liveSummaryError}
        isLoading={isLiveSummaryLoading}
      />

      <SectionCard
        title="Analyses"
        description="Three views over the same year-to-date data. Open one for the full detail."
      >
        {isLiveSummaryLoading ? (
          <TileRowSkeleton columns={3} />
        ) : (
          <StatTileRow columns={3}>
            <StatTile
              label="Sales performance"
              value={liveSummary ? money.format(liveSummary.revenue) : '—'}
              to={withBranchScope('/analytics/sales', branchScope)}
            />
            <StatTile
              label="Product trends"
              value={liveSummary?.topItems[0]?.name ?? '—'}
              to={withBranchScope('/analytics/products', branchScope)}
            />
            <StatTile
              label="Inventory forecast"
              value={liveSummary ? liveSummary.inventoryAlerts.toLocaleString() : '—'}
              to={withBranchScope('/analytics/forecast', branchScope)}
            />
          </StatTileRow>
        )}
      </SectionCard>

      {isHeadOffice && (
        <BranchComparisonSection
          comparison={branchComparison}
          error={branchComparisonError}
          isLoading={isBranchComparisonLoading}
        />
      )}
    </div>
  );
}
