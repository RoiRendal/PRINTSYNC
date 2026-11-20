import { ChartDataDetails } from './ChartDataDetails';
import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { SalesTimeline } from '../api/analyticsApi';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { AnalyticsSectionSkeleton } from './AnalyticsSectionSkeleton';
import { Label, Select, StatTile, StatTileRow } from '../../../shared/components/ui';
import {
  chartTooltipItemStyle,
  chartTooltipStyle,
  comparisonFigures,
  currentPeriodLabel,
  getChartColors,
  money,
  periodNoun,
  type Period,
} from './analytics-types';
import { InsightPanel } from './InsightPanel';
import { useInsightState } from './insightHistory';
import { PeriodSelector } from './PeriodSelector';
import { SectionCard } from './SectionCard';
import { withBranchScope } from '../../../shared/lib/branchScope';

interface SalesComparisonSectionProps {
  salesTimeline: SalesTimeline | null;
  error: string | null;
  isLoading: boolean;
  salesPeriod: Period;
  onSalesPeriodChange: (period: Period) => void;
  /**
   * The branch the figures are about, from the layout's selector. Handed to
   * `useInsightState` so the saved history describes the data beside it — a
   * head-office reader on Balayan's numbers gets Balayan's reports.
   */
  branchScope?: string;
}

/**
 * Two periods of the switcher's size, side by side: which earned more, by how
 * much, and in what direction.
 *
 * The Timeline dropdowns are the bucket labels the server returned for the
 * selected period — whole weeks in "Weekly" ("2026 Nov 2-8"), whole months in
 * "Monthly" ("February 2026"), whole years in "Yearly" ("2025"). They used to
 * be one granularity finer (days, weeks, quarters), so the switcher promised a
 * comparison of weeks and the dropdowns offered days.
 *
 * Timeline A is the baseline and B is the newer period: the tiles report B
 * against A (+₱717, +12.3%), not the other way round, and the chart is one bar
 * per timeline — a line chart of one row per series drew two dots.
 */
export function SalesComparisonSection({
  salesTimeline,
  error,
  isLoading,
  salesPeriod,
  onSalesPeriodChange,
  branchScope,
}: SalesComparisonSectionProps) {
  const [selectionA, setSelectionA] = useState('');
  const [selectionB, setSelectionB] = useState('');
  const salesInsight = useInsightState('sales', branchScope);
  const navigate = useNavigate();
  const colors = getChartColors();

  const salesBucketLabels = useMemo(() => salesTimeline?.buckets.map((b) => b.label) ?? [], [salesTimeline]);

  /*
   * Defaults: the two most recent periods, B the newer one — the first
   * comparison anyone asks for is "this period against the last one".
   *
   * A selection that is no longer in the list (the period was switched, and a
   * week label is not a month label) falls back to the default rather than to
   * a stale value the server never returned.
   */
  const defaultSelectionB = salesBucketLabels[salesBucketLabels.length - 1] ?? '';
  const defaultSelectionA = salesBucketLabels[Math.max(0, salesBucketLabels.length - 2)] ?? '';
  const safeSelectionA = salesBucketLabels.includes(selectionA) ? selectionA : defaultSelectionA;
  const safeSelectionB = salesBucketLabels.includes(selectionB) ? selectionB : defaultSelectionB;

  const bucketA = salesTimeline?.buckets.find((b) => b.label === safeSelectionA);
  const bucketB = salesTimeline?.buckets.find((b) => b.label === safeSelectionB);
  const totalA = bucketA?.revenue ?? 0;
  const totalB = bucketB?.revenue ?? 0;

  // B measured against A — see `comparisonFigures` for why the direction
  // matters as much as the arithmetic.
  const { difference, growth } = comparisonFigures(totalA, totalB);

  /** One row per timeline: a two-bar chart, not a one-row line chart. */
  const comparisonData = useMemo(
    () => [
      { period: safeSelectionA, timeline: 'Timeline A', revenue: totalA },
      { period: safeSelectionB, timeline: 'Timeline B', revenue: totalB },
    ],
    [safeSelectionA, safeSelectionB, totalA, totalB],
  );

  const generateSalesInsight = useCallback(async () => {
    await salesInsight.generate(
      {
        feature: 'sales',
        totalA,
        totalB,
        // The figure the Growth tile shows. A null (no baseline to divide by)
        // is sent as 0 — the report also receives both totals, so it can see
        // for itself that A is zero rather than trust the percentage.
        growth: growth ?? 0,
        selectionA: safeSelectionA,
        selectionB: safeSelectionB,
      },
    );
  }, [salesInsight.generate, totalA, totalB, growth, safeSelectionA, safeSelectionB]);

  /** Two periods of sales are the minimum a comparison can be built from. */
  const hasComparablePeriods = salesBucketLabels.length >= 2;
  const noun = periodNoun[salesPeriod];
  // The bucket that is still accumulating sales — the week / month / year
  // containing today. A selection equal to it is partial by definition, and
  // the default B (the newest period) usually is exactly that.
  const inProgressLabel = currentPeriodLabel(salesPeriod, new Date());
  const differenceLabel = `${difference > 0 ? '+' : difference < 0 ? '-' : ''}${money.format(Math.abs(difference))}`;

  return (
    <div className="space-y-5">
      <SectionCard
        title="Sales Performance"
        description={`Compare two ${noun}s by revenue using real transaction data.`}
        controls={<PeriodSelector value={salesPeriod} onChange={onSalesPeriodChange} prefix="sales" />}
      >
        {isLoading ? (
          <AnalyticsSectionSkeleton chartHeight={340} />
        ) : error ? (
          <ErrorState message={error} />
        ) : salesBucketLabels.length === 0 ? (
          <p className="text-xs text-ink-gray-6">No transaction data available for this period.</p>
        ) : !hasComparablePeriods ? (
          <p className="text-xs text-ink-gray-6">
            {`Only one ${noun} has sales so far — there is nothing to compare it against yet.`}
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <label className="block space-y-1.5"><Label as="span">Timeline A</Label><Select value={safeSelectionA} onChange={(event) => setSelectionA(event.target.value)}>{salesBucketLabels.map((option) => <option key={option} value={option}>{option}</option>)}</Select></label>
              {safeSelectionA === inProgressLabel && <p className="text-2xs text-ink-gray-6">In progress — sales so far, not the full period.</p>}
            </div>
            <div className="space-y-1.5">
              <label className="block space-y-1.5"><Label as="span">Timeline B</Label><Select value={safeSelectionB} onChange={(event) => setSelectionB(event.target.value)}>{salesBucketLabels.map((option) => <option key={option} value={option}>{option}</option>)}</Select></label>
              {safeSelectionB === inProgressLabel && <p className="text-2xs text-ink-gray-6">In progress — sales so far, not the full period.</p>}
            </div>
          </div>
        )}
      </SectionCard>

      {hasComparablePeriods && !isLoading && !error && (
        <SectionCard
          title="Sales Comparison Chart"
          description="Revenue for each selected timeline. Timeline A is the baseline; Difference and Growth show how Timeline B compares."
        >
          <div className="mb-4">
            <StatTileRow columns={4}>
              <StatTile label="Total A" value={money.format(totalA)} />
              <StatTile label="Total B" value={money.format(totalB)} />
              <StatTile label="Difference (B − A)" value={differenceLabel} />
              {/* An explicit sign on both change tiles: the figures that were
                  reported backwards once already. 0.0% carries no sign. */}
              <StatTile label="Growth" value={growth === null ? '—' : `${growth > 0 ? '+' : ''}${growth.toFixed(1)}%`} />
            </StatTileRow>
          </div>
          <div className="h-[280px] w-full min-w-0 sm:h-[340px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={comparisonData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(142,142,147,0.24)" strokeDasharray="4 4" vertical={false} />
                <XAxis minTickGap={16} dataKey="period" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} />
                <YAxis tickFormatter={(value) => `₱${(value / 1000).toFixed(0)}k`} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} width={44} />
                <RechartsTooltip
                  formatter={(value) => [money.format(Number(value ?? 0)), 'Revenue']}
                  labelStyle={{ color: 'var(--color-ink-gray-8)', fontSize: 12 }}
                  itemStyle={chartTooltipItemStyle}
                  contentStyle={chartTooltipStyle}
                  cursor={false}
                />
                <Bar dataKey="revenue" name="Revenue" maxBarSize={96} radius={[8, 8, 0, 0]} isAnimationActive={false}>
                  {comparisonData.map((entry) => (
                    <Cell key={entry.period} fill={entry.timeline === 'Timeline A' ? colors.neutral : colors.secondary} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ChartDataDetails
            label="Sales comparison chart data"
            columns={['Timeline', 'Period', 'Revenue']}
            rows={comparisonData.map(row => [row.timeline, row.period, money.format(row.revenue)])}
          />
          {/*
            Beneath the chart, at the Boss's request (2026-10-17): the reading
            order he asked for across the three analytics sections is the
            switchers, the chart, then the AI-generated insights.
          */}
          <InsightPanel
            state={salesInsight.state}
            onGenerate={generateSalesInsight}
            onClear={salesInsight.clear}
            onViewEntry={salesInsight.view}
            onViewHistory={() => navigate(withBranchScope('/analytics/sales/history', branchScope))}
            historyError={salesInsight.historyError}
          />
        </SectionCard>
      )}
    </div>
  );
}
