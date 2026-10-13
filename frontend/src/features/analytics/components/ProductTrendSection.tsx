import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ProductTrends } from '../api/analyticsApi';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { AnalyticsSectionSkeleton } from './AnalyticsSectionSkeleton';
import {
  Select,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  cellTitle,
} from '../../../shared/components/ui';
import {
  chartTooltipItemStyle,
  chartTooltipStyle,
  currentPeriodLabel,
  getChartColors,
  periodLabel,
  type Period,
} from './analytics-types';
import { InsightPanel } from './InsightPanel';
import { useInsightState } from './insightHistory';
import { StatTile, StatTileRow } from '../../../shared/components/ui';
import { PeriodSelector } from './PeriodSelector';
import { SectionCard } from './SectionCard';

interface ProductTrendSectionProps {
  productTrends: ProductTrends | null;
  error: string | null;
  isLoading: boolean;
  trendPeriod: Period;
  onTrendPeriodChange: (period: Period) => void;
  /**
   * The branch the figures are about, from the layout's selector. Handed to
   * `useInsightState` so the saved history describes the data beside it — a
   * head-office reader on Balayan's numbers gets Balayan's reports.
   */
  branchScope?: string;
}

export function ProductTrendSection({
  productTrends,
  error,
  isLoading,
  trendPeriod,
  onTrendPeriodChange,
  branchScope,
}: ProductTrendSectionProps) {
  const [trendSelection, setTrendSelection] = useState('');
  const trendInsight = useInsightState('trend', branchScope);
  const navigate = useNavigate();
  const colors = getChartColors();

  const trendBucketLabels = useMemo(() => productTrends?.buckets.map((b) => b.label) ?? [], [productTrends]);
  /*
   * Defaults to the NEWEST segment, not the oldest: the question this panel
   * opens with is "what is selling now", and year-to-date bucketing used to
   * make the oldest segment — long before any recent change — the default.
   * A selection no longer in the list (the period was switched, and a week
   * label is not a month label) falls back the same way.
   */
  const safeTrendSelection = trendBucketLabels.includes(trendSelection)
    ? trendSelection
    : trendBucketLabels[trendBucketLabels.length - 1] ?? '';

  const productTrendData = useMemo(() => {
    if (!productTrends) return [];
    const selected = productTrends.buckets.find((b) => b.label === safeTrendSelection);
    if (!selected) return [];
    return selected.items.map((item) => ({ label: item.name, units: item.quantity, totalUnits: item.quantity }));
  }, [productTrends, safeTrendSelection]);

  const productTrendSummary = useMemo(() => {
    const totalUnits = productTrendData.reduce((acc, item) => acc + item.units, 0);
    const ranked = [...productTrendData].sort((a, b) => b.units - a.units);
    const leadingProduct = ranked[0];
    const lowestProduct = ranked[ranked.length - 1];
    return { totalUnits, ranked, leadingProduct, lowestProduct };
  }, [productTrendData]);

  // The segment that is still accumulating sales — same partial-period
  // caveat as the sales comparison, one granularity over.
  const inProgressSegment = safeTrendSelection !== '' && safeTrendSelection === currentPeriodLabel(trendPeriod, new Date());

  const generateTrendInsight = useCallback(async () => {
    await trendInsight.generate(
      { feature: 'trend', totalUnits: productTrendSummary.totalUnits, leadingProduct: productTrendSummary.leadingProduct?.label ?? '-', leadingUnits: productTrendSummary.leadingProduct?.units ?? 0, lowestProduct: productTrendSummary.lowestProduct?.label ?? '-' },
    );
  }, [trendInsight.generate, productTrendSummary.totalUnits, productTrendSummary.leadingProduct?.label, productTrendSummary.leadingProduct?.units, productTrendSummary.lowestProduct?.label]);

  return (
    <SectionCard
      title="Product Trend Identification"
      description={`Per-product demand by ${periodLabel[trendPeriod].toLowerCase()} segment with total volume tracking.`}
      controls={<div className="space-y-2"><PeriodSelector value={trendPeriod} onChange={onTrendPeriodChange} prefix="trend" />{trendBucketLabels.length > 0 && <Select value={safeTrendSelection} onChange={(event) => setTrendSelection(event.target.value)}>{trendBucketLabels.map((option) => <option key={option} value={option}>{option}</option>)}</Select>}{inProgressSegment && <p className="text-2xs text-ink-gray-6">In progress — sales so far, not the full period.</p>}</div>}
    >
      {isLoading ? <AnalyticsSectionSkeleton chartHeight={380} /> : error ? <ErrorState message={error} /> : productTrendData.length === 0 ? <p className="text-xs text-ink-gray-6">No product sales data available for this period.</p> : (
        <>
          <InsightPanel
            state={trendInsight.state}
            onGenerate={generateTrendInsight}
            onClear={trendInsight.clear}
            onViewEntry={trendInsight.view}
            onViewHistory={() => navigate('/analytics/products/history')}
            historyError={trendInsight.historyError}
          />
          <div className="my-4">
            <StatTileRow columns={4}>
              <StatTile label="Total Units" value={productTrendSummary.totalUnits.toLocaleString()} />
              <StatTile label="Leading Product" value={`${productTrendSummary.leadingProduct?.label ?? '-'} (${(productTrendSummary.leadingProduct?.units ?? 0).toLocaleString()})`} />
              <StatTile label="Lowest Product" value={`${productTrendSummary.lowestProduct?.label ?? '-'} (${(productTrendSummary.lowestProduct?.units ?? 0).toLocaleString()})`} />
              <StatTile label="Products" value={productTrendData.length.toLocaleString()} />
            </StatTileRow>
          </div>
          <div className="h-[380px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={productTrendData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(142,142,147,0.24)" strokeDasharray="4 4" vertical={false} />
                <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} />
                <YAxis yAxisId="units" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} />
                <YAxis yAxisId="total" orientation="right" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} />
                <RechartsTooltip formatter={(value) => [Number(value ?? 0).toLocaleString(), 'Units']} labelStyle={{ color: 'var(--color-ink-gray-8)', fontSize: 12 }} itemStyle={chartTooltipItemStyle} contentStyle={chartTooltipStyle} cursor={false} />
                <Legend />
                <Bar yAxisId="units" dataKey="units" name="Units Sold" fill={colors.neutral} radius={[8, 8, 0, 0]} isAnimationActive={false} />
                <Line yAxisId="total" type="monotone" dataKey="totalUnits" name="Total Units" stroke={colors.positive} strokeWidth={3} dot={{ r: 4 }} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <TableContainer className="mt-4">
            <Table>
              <colgroup>
                <col style={{ width: '70px' }} />
                <col style={{ width: '220px' }} />
                <col style={{ width: '100px' }} />
              </colgroup>
              <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Rank</TableHead><TableHead>Product</TableHead><TableHead className="text-right">Units</TableHead></TableRow></TableHeader>
              <TableBody>
                {productTrendSummary.ranked.map((item, index) => (
                  <TableRow key={item.label}>
                    <TableCell title={cellTitle('Rank', index + 1)}>{index + 1}</TableCell>
                    <TableCell className="text-ink-gray-8" title={cellTitle('Product', item.label)}>{item.label}</TableCell>
                    <TableCell className="text-right tabular-nums text-ink-gray-8" title={cellTitle('Units', item.units.toLocaleString())}>{item.units.toLocaleString()}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}
    </SectionCard>
  );
}
