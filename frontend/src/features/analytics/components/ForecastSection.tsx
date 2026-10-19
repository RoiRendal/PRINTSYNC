import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { InventoryForecast } from '../api/analyticsApi';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { AnalyticsSectionSkeleton } from './AnalyticsSectionSkeleton';
import {
  StatusLabel,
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
  chartTooltipStyle,
  getChartColors,
  type Period,
} from './analytics-types';
import { InsightPanel } from './InsightPanel';
import { useInsightState } from './insightHistory';
import { StatTile, StatTileRow } from '../../../shared/components/ui';
import { PeriodSelector } from './PeriodSelector';
import { SectionCard } from './SectionCard';

interface ForecastSectionProps {
  inventoryForecast: InventoryForecast | null;
  error: string | null;
  isLoading: boolean;
  forecastPeriod: Period;
  onForecastPeriodChange: (period: Period) => void;
  /**
   * The branch the figures are about, from the layout's selector. Handed to
   * `useInsightState` so the saved history describes the data beside it — a
   * head-office reader on Balayan's numbers gets Balayan's reports.
   */
  branchScope?: string;
}

/**
 * Objective 3's third clause: "forecast future inventory requirements".
 *
 * ### What this panel used to be, and why it is not that any more
 *
 * It was titled "Financial Forecasting" and opened on an Income/Expenses toggle
 * that switched between two money series. Neither series was real:
 *
 *   - **"Actual expenses"** was `avgDailyDemand × unitPrice × 0.63 × 30`. The
 *     `0.63` was a hardcoded cost ratio. Nothing in the system produced it, and it
 *     disagreed with the *forecast* expenses beside it, which used the inventory
 *     row's real `cost_price`. Two numbers from one panel, computed two different
 *     ways, presented as a comparison.
 *   - **"Forecast Confidence"** was `100 - |delta| / forecast × 100` — a measure of
 *     how far the projection sits from the recent average, wearing the name of a
 *     statistical confidence. A projection that agreed with the past scored 100%.
 *
 * A panelist asking "where does 0.63 come from?" or "how is that confidence
 * computed?" had no good answer, and the honest answer was worse than the
 * question. Both are gone, along with the ±8% band that was drawn as if it were a
 * prediction interval.
 *
 * ### What is left
 *
 * Units. Every figure below is counted from the forecast the trend line produced:
 * how many units are expected, how many are short, and for which items. The chart
 * plots each item's stock against its projected need, which is the comparison the
 * panel exists to make; the table says what to reorder.
 *
 * Money is deliberately absent — not because the shop does not care about it, but
 * because the forecast does not produce it. A cost figure would have to be
 * invented, and inventing one is what this panel is being fixed for.
 */
export function ForecastSection({
  inventoryForecast,
  error,
  isLoading,
  forecastPeriod,
  onForecastPeriodChange,
  branchScope,
}: ForecastSectionProps) {
  const forecastInsight = useInsightState('forecast', branchScope);
  const navigate = useNavigate();
  const colors = getChartColors();

  const forecastStats = useMemo(() => {
    const empty = {
      totalDemand: 0,
      unitsToReorder: 0,
      itemsToReorder: 0,
      belowReorderLevel: 0,
      leadingItem: '—',
    };
    if (!inventoryForecast || inventoryForecast.items.length === 0) return empty;

    const items = inventoryForecast.items;
    return {
      totalDemand: items.reduce((sum, item) => sum + item.forecastDemand, 0),
      unitsToReorder: items.reduce((sum, item) => sum + item.recommendedReorder, 0),
      itemsToReorder: items.filter((item) => item.recommendedReorder > 0).length,
      belowReorderLevel: items.filter((item) => item.status === 'critical').length,
      leadingItem: items.reduce((best, item) => (item.forecastDemand > best.forecastDemand ? item : best), items[0]!).name,
    };
  }, [inventoryForecast]);

  /*
   * The ten items with the most projected demand, in that order. Sorted here
   * rather than taken from `items` because the service sorts by status priority —
   * right for the table, wrong for a chart, where the tallest bar should be first.
   */
  const chartData = useMemo(() => {
    if (!inventoryForecast) return [];
    return [...inventoryForecast.items]
      .sort((a, b) => b.forecastDemand - a.forecastDemand)
      .slice(0, 10)
      .map((item) => ({
        label: item.name,
        inStock: item.currentStock,
        forecast: item.forecastDemand,
      }));
  }, [inventoryForecast]);

  const generateForecastInsight = useCallback(async () => {
    await forecastInsight.generate(
      {
        feature: 'forecast',
        horizonDays: inventoryForecast?.horizonDays ?? 0,
        totalForecastDemand: forecastStats.totalDemand,
        unitsToReorder: forecastStats.unitsToReorder,
        itemsToReorder: forecastStats.itemsToReorder,
        leadingItem: forecastStats.leadingItem,
      },
    );
  }, [forecastInsight.generate, inventoryForecast?.horizonDays, forecastStats]);

  return (
    <SectionCard
      title="Inventory Requirements Forecast"
      description={`Units expected over the next ${inventoryForecast?.horizonDays ?? 0} days, projected from a trend line fitted to this year's sales to date, against what is on the shelf now.`}
      controls={<PeriodSelector value={forecastPeriod} onChange={onForecastPeriodChange} prefix="forecast" />}
    >
      {isLoading ? <AnalyticsSectionSkeleton chartHeight={390} /> : error ? <ErrorState message={error} /> : !inventoryForecast || inventoryForecast.items.length === 0 ? <p className="text-xs text-ink-gray-6">No inventory forecast data available for this period.</p> : (
        <>
          <div className="my-4">
            <StatTileRow columns={4}>
              <StatTile label="Forecast demand" value={forecastStats.totalDemand.toLocaleString()} />
              <StatTile label="Units to reorder" value={forecastStats.unitsToReorder.toLocaleString()} />
              <StatTile label="Items to reorder" value={forecastStats.itemsToReorder.toLocaleString()} />
              <StatTile label="Below reorder level" value={forecastStats.belowReorderLevel.toLocaleString()} />
            </StatTileRow>
          </div>
          <div className="h-[390px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(142,142,147,0.24)" strokeDasharray="4 4" vertical={false} />
                <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} />
                <YAxis yAxisId="units" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} />
                <RechartsTooltip formatter={(value, name) => [Number(value ?? 0).toLocaleString(), String(name)]} labelStyle={{ color: 'var(--color-ink-gray-8)', fontSize: 12 }} contentStyle={chartTooltipStyle} />
                <Legend />
                <Bar yAxisId="units" dataKey="inStock" name="In stock" fill={colors.neutral} radius={[8, 8, 0, 0]} isAnimationActive={false} />
                <Bar yAxisId="units" dataKey="forecast" name="Projected need" fill={colors.positive} radius={[8, 8, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <TableContainer className="mt-4">
            <div className="border-b p-3">
              <p className="text-xs font-semibold text-ink-gray-8">Inventory Reorder Recommendations ({inventoryForecast.horizonDays}-day horizon)</p>
              {/*
                What each figure's window is. "Avg Daily" and "Forecast" sit one
                column apart and are measured over different windows — the
                observed rate over the whole fitting window, the projection over
                the horizon — and the audit (C1) found neither named on screen.
                The window is named here rather than in the headers:
                TableHead truncates at 12px, and the parentheticals were
                measured at 130px into a 74px usable box.
              */}
              <p className="mt-0.5 text-2xs font-regular text-ink-gray-6">Avg Daily averages this year's sales to date; Forecast covers the next {inventoryForecast.horizonDays} days.</p>
            </div>
            <Table>
              <colgroup>
                <col style={{ width: '100px' }} />
                <col style={{ width: '220px' }} />
                <col style={{ width: '90px' }} />
                <col style={{ width: '100px' }} />
                <col style={{ width: '90px' }} />
                <col style={{ width: '90px' }} />
                <col style={{ width: '110px' }} />
              </colgroup>
              <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Status</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Stock</TableHead><TableHead className="text-right">Reorder Lvl</TableHead><TableHead className="text-right">Avg Daily</TableHead><TableHead className="text-right">Forecast</TableHead><TableHead className="text-right">Reorder Qty</TableHead></TableRow></TableHeader>
              {/*
                Written out one cell per line: with a tooltip on each, the row
                was a single line of source long enough that a wrong column
                label could sit in it unnoticed for months.
              */}
              <TableBody>
                {inventoryForecast.items.slice(0, 10).map((item) => (
                  <TableRow key={item.sku}>
                    <TableCell title={cellTitle('Status', item.status)}>
                      <StatusLabel tone={item.status === 'critical' ? 'red' : item.status === 'warning' ? 'orange' : 'green'}>{item.status}</StatusLabel>
                    </TableCell>
                    <TableCell className="text-ink-gray-8" title={cellTitle('Item', item.name)}>{item.name}</TableCell>
                    <TableCell className="text-right tabular-nums" title={cellTitle('Stock', item.currentStock.toLocaleString())}>{item.currentStock.toLocaleString()}</TableCell>
                    <TableCell className="text-right tabular-nums" title={cellTitle('Reorder Lvl', item.reorderLevel.toLocaleString())}>{item.reorderLevel.toLocaleString()}</TableCell>
                    <TableCell className="text-right tabular-nums" title={cellTitle('Avg Daily', `${item.avgDailyDemand.toFixed(1)} units a day, averaged over this year's sales to date`)}>{item.avgDailyDemand.toFixed(1)}</TableCell>
                    <TableCell className="text-right tabular-nums" title={cellTitle('Forecast', `${item.forecastDemand.toLocaleString()} units expected over the next ${inventoryForecast.horizonDays} days`)}>{item.forecastDemand.toLocaleString()}</TableCell>
                    <TableCell
                      className="text-right tabular-nums text-ink-gray-8"
                      title={cellTitle('Reorder Qty', item.recommendedReorder > 0 ? item.recommendedReorder.toLocaleString() : undefined)}
                    >
                      {item.recommendedReorder > 0 ? item.recommendedReorder.toLocaleString() : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          {/*
            Beneath the table, per the Boss's follow-up (2026-10-17): the
            reading order for the two sections that carry a chart AND a table
            is the switchers, the chart, the table, then the AI-generated
            insights. (Sales Comparison has no table; its panel stays beneath
            the chart.)
          */}
          <InsightPanel
            state={forecastInsight.state}
            onGenerate={generateForecastInsight}
            onClear={forecastInsight.clear}
            onViewEntry={forecastInsight.view}
            onViewHistory={() => navigate('/analytics/forecast/history')}
            historyError={forecastInsight.historyError}
          />
        </>
      )}
    </SectionCard>
  );
}
