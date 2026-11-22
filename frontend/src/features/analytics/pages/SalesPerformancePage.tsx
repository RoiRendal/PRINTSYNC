import { BackToAnalyticsLink } from '../components/BackToAnalyticsLink';
import { SalesComparisonSection } from '../components/SalesComparisonSection';
import { periods } from '../components/analytics-types';
import { useSalesTimeline } from '../hooks/useAnalyticsData';
import { useAnalyticsScope } from '../hooks/useAnalyticsScope';
import { usePersistentView } from '../../../shared/hooks/usePersistentView';

/**
 * Objective 3's first clause: "evaluate historical POS data".
 *
 * Its own screen, so the period picker in its header changes this analysis and
 * nothing else — which is the point of the split. On the old single page the same
 * control sat among four others and a "Global Sort" that overrode all of them.
 *
 * The branch it reports on comes from the layout, so moving here from the index
 * keeps whatever branch the reader had already chosen.
 */
export default function SalesPerformancePage() {
  const [period, setPeriod] = usePersistentView('salesPeriod', 'analytics-sales-period', 'weekly', periods);
  const { branchScope } = useAnalyticsScope();
  const { data, error, isLoading } = useSalesTimeline(period, branchScope);

  return (
    <div className="space-y-3">
      <BackToAnalyticsLink />
      <SalesComparisonSection
        salesTimeline={data}
        error={error}
        isLoading={isLoading}
        salesPeriod={period}
        onSalesPeriodChange={setPeriod}
        branchScope={branchScope}
      />
    </div>
  );
}
