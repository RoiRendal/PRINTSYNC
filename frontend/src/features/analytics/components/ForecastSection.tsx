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
  periodHorizonLabel,
  type Period,
} from './analytics-types';
import { InsightPanel } from './InsightPanel';
import { useInsightState } from './insightHistory';
import { StatTile, StatTileRow } from '../../../shared/components/ui';
import { PeriodSelector } from './PeriodSelector';
import { coverReading, formatDaysOfCover, formatRunOutDate } from './forecastCover';
import { SectionCard } from './SectionCard';

/**
 * How many items the chart plots.
 *
 * The table lists the whole catalogue — a manager reorders from the list, and
 * with fifteen items it fits. The chart is the one place a cut is earned: bars
 * legible at a glance. It used to be ten here **and** ten there, from two
 * different sorts, which is how an item could appear in one and not the other
 * (the Boss's screenshot: a chart bar for an item missing from the table).
 * Now only the chart cuts, it says so, and the cut is always the ten largest
 * projected needs — so a critical item with no demand forecasting to zero, and
 * one with no stock, can never be the thing that is dropped.
 */
const CHART_ITEM_LIMIT = 10;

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
 *
 * ### Two columns, two questions
 *
 * `Recommended reorder` is the shortfall against the projection and nothing else.
 * It used to be `reorderLevel + forecast − stock`, which folded the level back in
 * as safety stock and let a row read "healthy" beside a real quantity — the level
 * is a *trigger*, not part of the order. `Status` is now derived from that one
 * recommendation, so the label and the number can never disagree:
 * `critical` = at or below the level today, `warning` = a reorder is
 * recommended, `healthy` = none. `End of Horizon` is the missing reading the
 * quantity used to hide — `stock − forecast`, negative where an order is owed.
 *
 * ### The clock, not only the horizon
 *
 * "By when" is the reading the panel never had: `Days of Cover` says how long
 * today's shelf lasts at the fitted rate, and the cell's tooltip names the
 * run-out date and the rate's basis. An item with no sales history gets a
 * dash that says why — "no data" is not "no need" — rather than a
 * fabricated zero. The arithmetic is `forecastCover`'s; the horizon
 * projection beside it is a separate basis and the two are not blended.
 *
 * ### The windows, named
 *
 * Two clocks run on this panel, and the reader could not tell them apart: every
 * rate on the table — `Avg Daily`, the trend line it is fitted next to, and
 * `Days of Cover` — is measured over the year-to-date window the request asks
 * for, while `Forecast` and `End of Horizon` look ahead the horizon's days. The
 * description names the fitting window, the table's own header bar names each
 * column's basis in words, and every cell's tooltip completes its visible
 * figure with the same. The column headers themselves stay short on purpose:
 * `TableHead` is one line by rule, and at 12px a 90px column holds about 74px
 * of text, so a parenthetical would render as an ellipsis — measured in the
 * browser, which is also what sizes the colgroup below.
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

  /*
   * The panel's clock, taken once when it opens. "Runs out on" is a date
   * against the shop's own calendar, and re-reading the clock every render
   * would let one long session's rows age while it sits open.
   */
  const today = useMemo(() => new Date(), []);

  /*
   * One row per item, carrying the B1 reading beside it: how long today's
   * stock lasts at the fitted rate, and the day it runs out. Folded in here
   * so the table cell is a lookup — the arithmetic and its edges (no sales
   * history, an empty shelf, a fraction of a day) live in `forecastCover`.
   */
  const coverRows = useMemo(
    () =>
      inventoryForecast?.items.map((item) => ({
        item,
        cover: coverReading(item.currentStock, item.avgDailyDemand, today),
      })) ?? [],
    [inventoryForecast, today],
  );

  const forecastStats = useMemo(() => {
    const empty = {
      itemCount: 0,
      totalDemand: 0,
      unitsToReorder: 0,
      itemsToReorder: 0,
      belowReorderLevel: 0,
      leadingItem: '—',
    };
    if (!inventoryForecast || inventoryForecast.items.length === 0) return empty;

    const items = inventoryForecast.items;
    return {
      itemCount: items.length,
      totalDemand: items.reduce((sum, item) => sum + item.forecastDemand, 0),
      unitsToReorder: items.reduce((sum, item) => sum + item.recommendedReorder, 0),
      itemsToReorder: items.filter((item) => item.recommendedReorder > 0).length,
      belowReorderLevel: items.filter((item) => item.status === 'critical').length,
      leadingItem: items.reduce((best, item) => (item.forecastDemand > best.forecastDemand ? item : best), items[0]!).name,
    };
  }, [inventoryForecast]);

  /*
   * The ten items with the most projected demand, in that order — the chart's
   * subset, and the only cut this panel makes. Sorted here rather than taken
   * from `items` because the service sorts by status priority — right for the
   * table, wrong for a chart, where the tallest bar should be first.
   */
  const chartData = useMemo(() => {
    if (!inventoryForecast) return [];
    return [...inventoryForecast.items]
      .sort((a, b) => b.forecastDemand - a.forecastDemand)
      .slice(0, CHART_ITEM_LIMIT)
      .map((item) => ({
        label: item.name,
        inStock: item.currentStock,
        forecast: item.forecastDemand,
      }));
  }, [inventoryForecast]);

  const isChartCapped = forecastStats.itemCount > CHART_ITEM_LIMIT;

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
      controls={<PeriodSelector value={forecastPeriod} onChange={onForecastPeriodChange} prefix="forecast" labels={periodHorizonLabel} />}
    >
      {isLoading ? <AnalyticsSectionSkeleton chartHeight={390} /> : error ? <ErrorState message={error} /> : !inventoryForecast || inventoryForecast.items.length === 0 ? <p className="text-xs text-ink-gray-6">No inventory forecast data available for this period.</p> : (
        <>
          <InsightPanel
            state={forecastInsight.state}
            onGenerate={generateForecastInsight}
            onClear={forecastInsight.clear}
            onViewEntry={forecastInsight.view}
            onViewHistory={() => navigate('/analytics/forecast/history')}
            historyError={forecastInsight.historyError}
          />
          <div className="my-4">
            {/* The universe the tiles count: every item in the catalog. The
                table below lists the same set, so the two can no longer
                disagree — the old panel's tiles counted all 15 while the
                table showed only 10. */}
            <p className="mb-2 text-2xs text-ink-gray-6">Across all {forecastStats.itemCount} items in the catalog</p>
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
          {isChartCapped && (
            <p className="mt-2 text-2xs text-ink-gray-6">
              Chart shows the {CHART_ITEM_LIMIT} items with the highest projected need; the table lists all {forecastStats.itemCount}.
            </p>
          )}
          <TableContainer className="mt-4">
            {/*
              C1: the windows, named where the reader is looking at them. The
              columns below work off two different clocks — the daily rate is a
              year-to-date average, the forecast column is the next N days — and
              neither said so on screen, which is how "Avg Daily" came to be read
              as the same basis as the projection one column away. The header
              cells cannot carry it: `TableHead` is one line by rule (Table.tsx:
              a wrapped head row is the raggedness that pass removed), and at 12px
              a 90px column fits ~74px of text, so "Avg Daily (year to date)"
              would render as an ellipsis. Measured in the browser, not guessed —
              the same measurement sets the colgroup below.
            */}
            <div className="border-b p-3">
              <p className="text-xs font-semibold text-ink-gray-8">Inventory Reorder Recommendations ({inventoryForecast.horizonDays}-day horizon)</p>
              <p className="mt-0.5 text-2xs text-ink-gray-6">{`"Avg Daily" averages this year's sales to date; "Forecast" covers the next ${inventoryForecast.horizonDays} days.`}</p>
            </div>
            <Table>
              {/*
                Column widths, from measured text rather than feel. Geist at the
                header's own 12px, measured in the browser (probe at a 1280
                viewport): "Reorder Lvl" 65px, "Avg Daily" 53px, "Days of Cover"
                80px, "Forecast" 50px, "End of Horizon" 84px, "Reorder Qty" 69px —
                each plus the 16px of cell padding it needs. Two rules come out of
                that: "Days of Cover" is the column that must not shrink (85px
                clipped its own header), and the total must stay at or under the
                card's ~978px content width at 1280 or the table scrolls inside its
                own container. `Item` is deliberately untouched — it is the column
                a manager reads, and its long names truncate by design with the
                full value in the tooltip.
              */}
              <colgroup>
                <col style={{ width: '90px' }} />
                <col style={{ width: '220px' }} />
                <col style={{ width: '80px' }} />
                <col style={{ width: '86px' }} />
                <col style={{ width: '90px' }} />
                <col style={{ width: '98px' }} />
                <col style={{ width: '90px' }} />
                <col style={{ width: '104px' }} />
                <col style={{ width: '96px' }} />
              </colgroup>
              <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Status</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Stock</TableHead><TableHead className="text-right">Reorder Lvl</TableHead><TableHead className="text-right">Avg Daily</TableHead><TableHead className="text-right">Days of Cover</TableHead><TableHead className="text-right">Forecast</TableHead><TableHead className="text-right">End of Horizon</TableHead><TableHead className="text-right">Reorder Qty</TableHead></TableRow></TableHeader>
              {/*
                Written out one cell per line: with a tooltip on each, the row
                was a single line of source long enough that a wrong column
                label could sit in it unnoticed for months.
              */}
              <TableBody>
                {coverRows.map(({ item, cover }) => (
                  <TableRow key={item.sku}>
                    <TableCell title={cellTitle('Status', item.status)}>
                      <StatusLabel tone={item.status === 'critical' ? 'red' : item.status === 'warning' ? 'orange' : 'green'}>{item.status}</StatusLabel>
                    </TableCell>
                    <TableCell className="text-ink-gray-8" title={cellTitle('Item', item.name)}>{item.name}</TableCell>
                    <TableCell className="text-right tabular-nums" title={cellTitle('Stock', item.currentStock.toLocaleString())}>{item.currentStock.toLocaleString()}</TableCell>
                    <TableCell className="text-right tabular-nums" title={cellTitle('Reorder Lvl', item.reorderLevel.toLocaleString())}>{item.reorderLevel.toLocaleString()}</TableCell>
                    <TableCell
                      className="text-right tabular-nums"
                      title={cellTitle('Avg Daily', `${item.avgDailyDemand.toFixed(1)} units a day, averaged over this year to date`)}
                    >
                      {item.avgDailyDemand.toFixed(1)}
                    </TableCell>
                    <TableCell
                      className="text-right tabular-nums"
                      title={cellTitle(
                        'Days of Cover',
                        cover.daysOfCover === null
                          ? 'no sales in the fitting window — cover and run-out cannot be projected'
                          : `${formatDaysOfCover(cover.daysOfCover)} days at ${item.avgDailyDemand.toFixed(1)}/day — runs out around ${formatRunOutDate(cover.runsOutOn!)} (rate averaged over this year to date)`,
                      )}
                    >
                      {formatDaysOfCover(cover.daysOfCover)}
                    </TableCell>
                    <TableCell
                      className="text-right tabular-nums"
                      title={cellTitle('Forecast', `${item.forecastDemand.toLocaleString()} units over the next ${inventoryForecast.horizonDays} days`)}
                    >
                      {item.forecastDemand.toLocaleString()}
                    </TableCell>
                    <TableCell
                      className="text-right tabular-nums text-ink-gray-8"
                      title={cellTitle('End of Horizon', item.projectedEndStock.toLocaleString())}
                    >
                      {item.projectedEndStock.toLocaleString()}
                    </TableCell>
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
        </>
      )}
    </SectionCard>
  );
}
