import { BackToAnalyticsLink } from '../components/BackToAnalyticsLink';
import { ProductTrendSection } from '../components/ProductTrendSection';
import { periods } from '../components/analytics-types';
import { useProductTrends } from '../hooks/useAnalyticsData';
import { useAnalyticsScope } from '../hooks/useAnalyticsScope';
import { usePersistentView } from '../../../shared/hooks/usePersistentView';

/**
 * Objective 3's second clause: "identify product demand trends".
 *
 * Dedicated full-width page for the trend chart, selector and summary tiles.
 */
export default function ProductTrendPage() {
  const [period, setPeriod] = usePersistentView('trendPeriod', 'analytics-product-period', 'weekly', periods);
  const { branchScope } = useAnalyticsScope();
  const { data, error, isLoading } = useProductTrends(period, branchScope);

  return (
    <div className="space-y-3">
      <BackToAnalyticsLink />
      <ProductTrendSection
        productTrends={data}
        error={error}
        isLoading={isLoading}
        trendPeriod={period}
        onTrendPeriodChange={setPeriod}
        branchScope={branchScope}
      />
    </div>
  );
}
