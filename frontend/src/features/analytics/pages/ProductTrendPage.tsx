import { useState } from 'react';
import { BackToAnalyticsLink } from '../components/BackToAnalyticsLink';
import { ProductTrendSection } from '../components/ProductTrendSection';
import type { Period } from '../components/analytics-types';
import { useProductTrends } from '../hooks/useAnalyticsData';
import { useAnalyticsScope } from '../hooks/useAnalyticsScope';

/**
 * Objective 3's second clause: "identify product demand trends".
 *
 * Full width, which is the other half of what the split buys: on the shared page
 * this panel shared a two-column grid with the sales comparison, so its ranking
 * table was half a screen wide. Here the table and the chart have the room they
 * were always asking for.
 */
export default function ProductTrendPage() {
  const [period, setPeriod] = useState<Period>('monthly');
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
