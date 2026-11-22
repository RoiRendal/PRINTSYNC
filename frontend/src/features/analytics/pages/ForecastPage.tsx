import { BackToAnalyticsLink } from '../components/BackToAnalyticsLink';
import { ForecastSection } from '../components/ForecastSection';
import { periods } from '../components/analytics-types';
import { useInventoryForecast } from '../hooks/useAnalyticsData';
import { useAnalyticsScope } from '../hooks/useAnalyticsScope';
import { usePersistentView } from '../../../shared/hooks/usePersistentView';

/**
 * Objective 3's third clause: "forecast future inventory requirements".
 *
 * The period picker here selects the forecast HORIZON (7 / 30 / 90 days), which
 * is a different question from the bucketing the other two screens pick — one
 * more reason it wanted its own screen rather than a control in a shared row.
 */
export default function ForecastPage() {
  const [period, setPeriod] = usePersistentView('forecastPeriod', 'analytics-forecast-period', 'weekly', periods);
  const { branchScope } = useAnalyticsScope();
  const { data, error, isLoading } = useInventoryForecast(period, branchScope);

  return (
    <div className="space-y-3">
      <BackToAnalyticsLink />
      <ForecastSection
        inventoryForecast={data}
        error={error}
        isLoading={isLoading}
        forecastPeriod={period}
        onForecastPeriodChange={setPeriod}
        branchScope={branchScope}
      />
    </div>
  );
}
