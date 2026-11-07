import { ChartDataDetails } from './ChartDataDetails';
import { useCallback, useMemo, useState } from 'react';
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
import type { InventoryForecast, InventoryForecastItem } from '../api/analyticsApi';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { AnalyticsSectionSkeleton } from './AnalyticsSectionSkeleton';
import {
  StatusLabel,
  MultiSelectMenu,
  Pagination,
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
  getChartColors,
  statusChartColors,
  type Period,
} from './analytics-types';
import { InsightPanel } from './InsightPanel';
import { useInsightState } from './insightHistory';
import { StatTile, StatTileRow } from '../../../shared/components/ui';
import { PeriodSelector } from './PeriodSelector';
import { SectionCard } from './SectionCard';
import { withBranchScope } from '../../../shared/lib/branchScope';
import {
  FORECAST_MAX_SERIES,
  FORECAST_PAGE_SIZE,
  FORECAST_WINDOW_LABEL,
  chartOptions,
  chartRows,
  daysOfCover,
  derivedStatus,
  endOfHorizon,
  forecastTableRows,
  forecastTiles,
  formatCover,
  formatDailyRate,
  formatRunOutDate,
  runOutDate,
  topReorderItems,
  type ForecastStatus,
} from './forecastModel';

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

/** The in-table tone for each status — the app's one red/orange/green mapping. */
const STATUS_TONES: Record<ForecastStatus, 'red' | 'orange' | 'green'> = {
  critical: 'red',
  warning: 'orange',
  healthy: 'green',
};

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
 * question. Both are gone, along with the ±8% band that was drawn as if it were
 * a prediction interval.
 *
 * ### What it is now
 *
 * Units, and the two questions a shop purchases against: **how much**, and
 * **by when**. "By when" is the dimension the panel lacked until the
 * 2026-10-19 rebuild — it now answers with days of cover and the projected
 * run-out day, both derived from the payload's own fields, and with the stock
 * the item finishes the horizon with. Nothing on screen is money: the forecast
 * does not produce money, and inventing it is what this panel is being fixed
 * for.
 *
 * The status word is derived from the recommendation it sits beside (one rule,
 * one legend, in `forecastModel.ts`); the table pages every row at twenty,
 * most urgent first; the chart draws five items — the most urgent, or any
 * five the reader picks from the selector — in the table's own order, with
 * the reorder level as the reference the old chart lacked. Each row also
 * discloses its fit — R², or "thin" when the line rests on too few periods —
 * which is the honest replacement for the "confidence" score this panel used
 * to fake. All arithmetic lives in `forecastModel.ts` and is unit-tested
 * there; this component only renders.
 */
/**
 * The Fit cell's two readings, together (the Boss's choice, 2026-10-19).
 *
 * The warning alone hid the percentage on 19 of 22 rows — the score was there
 * but almost never on screen — while the score alone would hide that it rests
 * on almost no history. So a scored thin line reads "42% · thin": the number
 * and the caveat in one cell. A thin line with no variance to score keeps the
 * word alone, and a scored line with enough history keeps the number alone.
 */
function fitLabel(item: InventoryForecastItem): string {
  if (item.r2 === null) return item.thinHistory ? 'thin' : '—';
  const percent = `${Math.round(item.r2 * 100)}%`;
  return item.thinHistory ? `${percent} · thin` : percent;
}

function fitTitle(item: InventoryForecastItem): string {
  const percent = item.r2 === null ? null : Math.round(item.r2 * 100);
  if (item.thinHistory && percent !== null) {
    return `${percent}% of the movement explained by the trend line, but fitted on fewer than three selling periods — treat the projection with care.`;
  }
  if (item.thinHistory) {
    return 'Thin history — sold in fewer periods than the fit needs for a reliable line, so treat the projection with care.';
  }
  if (percent === null) {
    return 'No variance in the history — every period sold the same amount, so there is no fit to score.';
  }
  return `${percent}% — how much of the period-to-period movement the trend line explains over the fitting window.`;
}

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
  const [picked, setPicked] = useState<string[] | null>(null);
  const [page, setPage] = useState(1);
  const [compactChart, setCompactChart] = useState(false);
  const colors = getChartColors();
  // One clock per mount: the run-out dates and the soonest-stock-out tile must
  // agree about what "today" is, or one of them reads a day off.
  const now = useMemo(() => new Date(), []);

  const items = inventoryForecast?.items ?? [];

  /*
   * The chart's selection, the Product Trends panel's pattern: untouched
   * (`picked === null`) draws the top of the table; a pick is pruned to what
   * this payload actually has — a period or branch switch must not leave a
   * stale SKU on the chart — and clearing everything re-fills the top, so the
   * panel always has an answer.
   */
  const selection = useMemo(() => {
    if (picked === null) return null;
    const known = new Set(items.map((item) => item.sku));
    const valid = picked.filter((sku) => known.has(sku)).slice(0, FORECAST_MAX_SERIES);
    return valid.length > 0 ? valid : null;
  }, [picked, items]);

  /*
   * Every row in table order, the chart's rows in the chosen order's top five,
   * and the tiles over the whole catalogue — the three views now count ONE
   * universe (audit A3: the tiles counted all items, the table showed ten,
   * the chart a different ten).
   */
  const rows = useMemo(() => forecastTableRows(items), [items]);
  const chartOptionsMemo = useMemo(() => chartOptions(items), [items]);
  const chartData = useMemo(() => chartRows(items, selection), [items, selection]);
  const tiles = useMemo(() => forecastTiles(items, now), [items, now]);

  /*
   * The table pages at twenty, the Product Trends ranking's page size. A
   * period switch can shrink the ranking under the reader's feet, so the page
   * is clamped rather than reset — the same choice the trend panel makes,
   * and it beats an effect racing the fetch.
   */
  const totalPages = Math.max(1, Math.ceil(rows.length / FORECAST_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = rows.slice((safePage - 1) * FORECAST_PAGE_SIZE, safePage * FORECAST_PAGE_SIZE);

  const generateForecastInsight = useCallback(async () => {
    // The report's figures are the panel's own readings (B3: derived
    // aggregates, a period label, catalogue names — nothing else). The
    // item names and the soonest stock-out are the re-scope: a report that
    // says "48 units across 2 items" but never which ones, or how soon the
    // first runs out, cannot be acted on.
    await forecastInsight.generate(
      {
        feature: 'forecast',
        horizonDays: inventoryForecast?.horizonDays ?? 0,
        windowLabel: FORECAST_WINDOW_LABEL,
        totalForecastDemand: tiles.totalDemand,
        unitsToReorder: tiles.unitsToReorder,
        itemsToReorder: tiles.itemsToReorder,
        soonestStockout: tiles.soonest
          ? { name: tiles.soonest.item.name, date: formatRunOutDate(tiles.soonest.runOut) }
          : null,
        topReorderItems: topReorderItems(items),
      },
    );
  }, [forecastInsight.generate, inventoryForecast?.horizonDays, tiles, items]);

  return (
    <SectionCard
      title="Inventory Requirements Forecast"
      description={`Units expected over the next ${inventoryForecast?.horizonDays ?? 0} days, projected from a trend line fitted to this year's sales to date, against what is on the shelf now.`}
      controls={
        <div className="flex flex-wrap items-center gap-2">
          {/*
            The chart's item selector — the Boss's follow-up to the browser
            pass (2026-10-19): ten rows were cramped at ~8px per bar, so the
            chart draws five by default and the reader can chart any five
            items, the same shape as the Product Trends panel's selector.
            Addressed by SKU because the catalogue has repeated names.
          */}
          {inventoryForecast && inventoryForecast.items.length > 0 && (
            <MultiSelectMenu
              values={selection ?? forecastTableRows(items).slice(0, FORECAST_MAX_SERIES).map((item) => item.sku)}
              options={chartOptionsMemo}
              onChange={setPicked}
              max={FORECAST_MAX_SERIES}
              ariaLabel="Items to chart"
              countLabel={(count) => `${count} ${count === 1 ? 'item' : 'items'}`}
            />
          )}
          <PeriodSelector value={forecastPeriod} onChange={onForecastPeriodChange} prefix="forecast" />
        </div>
      }
    >
      {isLoading ? <AnalyticsSectionSkeleton chartHeight={390} /> : error ? <ErrorState message={error} /> : !inventoryForecast || inventoryForecast.items.length === 0 ? <p className="text-xs text-ink-gray-6">No inventory forecast data available for this period.</p> : (
        <>
          <div className="my-4">
            <StatTileRow columns={4}>
              <StatTile label="Forecast demand" value={tiles.totalDemand.toLocaleString()} />
              <StatTile label="Units to reorder" value={tiles.unitsToReorder.toLocaleString()} />
              <StatTile label="Items to reorder" value={tiles.itemsToReorder.toLocaleString()} />
              {/*
                The tile that answers "by when" in one glance: the item that
                runs out first, with its day. A dash when no item has a
                computable cover — never a fabricated zero date.
              */}
              <StatTile label="Soonest stock-out" value={tiles.soonest ? `${tiles.soonest.item.name} (${formatRunOutDate(tiles.soonest.runOut)})` : '—'} />
            </StatTileRow>
            {/*
              The status legend: three words appear in the table's first
              column and the audit (C3) found their thresholds nowhere on
              screen, which is why "warning" and "healthy" read as
              interchangeable.
            */}
            <p className="mt-2 text-2xs text-ink-gray-6">critical = at or below the reorder level · warning = an order is recommended · healthy = no order needed</p>
          </div>
          <div className="h-[280px] w-full min-w-0 sm:h-[390px]">
            <ResponsiveContainer width="100%" height="100%" onResize={width => setCompactChart(width < 480)}>
              {/*
                Horizontal bars: the axis carries the item names (one long name
                per row, no dropped ticks — audit D1), the rows are the table's
                own order for the SELECTED items (D2), and each row draws three
                quantities: stock on hand, the reorder level as the reference the
                old chart lacked (D4), and the projected need. Stock is one grey
                for every row — the Boss's correction (2026-10-19): a red stock
                bar read as a claim about the stock, not about its status.
              */}
              <BarChart data={chartData} layout="vertical" margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(142,142,147,0.24)" strokeDasharray="4 4" horizontal={false} />
                <XAxis type="number" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} />
                {/*
                  A wider label column (the Boss's choice, 2026-10-19): the
                  axis at 200px truncated our own 28-character labels a second
                  time, so "Jacket (Black)" became "Jacket(…". At 260 the
                  label the model produced fits, and the chart's own cut no
                  longer fires on top of it. The bars give up the room; five
                  rows of three bars still read at this width.
                */}
                <YAxis type="category" dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} width={compactChart ? 84 : 260} interval={0} tickFormatter={label => compactChart && label.length > 11 ? label.slice(0, 10) + '…' : label} />
                <RechartsTooltip
                  formatter={(value) => Number(value ?? 0).toLocaleString()}
                  labelFormatter={(label) => chartData.find((row) => row.label === label)?.fullName ?? String(label)}
                  labelStyle={{ color: 'var(--color-ink-gray-8)', fontSize: 12 }}
                  itemStyle={chartTooltipItemStyle}
                  contentStyle={chartTooltipStyle}
                  cursor={false}
                />
                {/*
                  The key in the order the bars are drawn. Recharts 3.8 sorts
                  legend entries by `itemSorter: 'value'` (alphabetically) and
                  ignores a supplied `payload`, so the sort is switched off
                  rather than the entries re-listed. The In stock swatch is the
                  neutral grey because that bar is coloured per row by status —
                  the caption under the chart says so.
                */}
                <Legend itemSorter={null} />
                {/*
                  One grey for stock, whichever the item's status (the Boss's
                  correction, 2026-10-19). The bar was coloured per row to make
                  criticality visible on the chart, but the reader reads a
                  colour-coded stock bar as a claim about the stock itself —
                  red looked like a negative quantity. Status keeps its own
                  words in the table and its legend under the tiles; the chart
                  stays three quantities, one colour each.
                */}
                <Bar dataKey="inStock" name="In stock" fill={statusChartColors.healthy} radius={[0, 8, 8, 0]} maxBarSize={14} isAnimationActive={false} />
                <Bar dataKey="reorderLevel" name="Reorder level" fill={colors.secondary} radius={[0, 8, 8, 0]} maxBarSize={14} isAnimationActive={false} />
                <Bar dataKey="forecast" name="Projected need" fill={colors.positive} radius={[0, 8, 8, 0]} maxBarSize={14} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ChartDataDetails
            label="Inventory forecast chart data"
            columns={['Item', 'In stock', 'Reorder level', 'Projected need']}
            rows={chartData.map(row => [row.fullName, row.inStock.toLocaleString(), row.reorderLevel.toLocaleString(), row.forecast.toLocaleString()])}
          />
          <p className="mt-2 text-2xs text-ink-gray-6">
            {selection === null
              ? `The ${chartData.length} most urgent of ${inventoryForecast.items.length} items, in the table's order below.`
              : `The ${selection.length === 1 ? 'item' : `${selection.length} items`} you picked, in the table's order below.`}{' '}
            Grey is stock on hand; the two coloured bars are the reorder level and the projected need. Status is in the table below.
          </p>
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
              {/*
                The table's universe, stated: the tiles above read the same
                rows, so a reader can check one count against the other.
              */}
              <p className="mt-0.5 text-2xs font-regular text-ink-gray-6">All {inventoryForecast.items.length} items, most urgent first.</p>
              {/*
                The Fit column's vocabulary, stated once: a percentage is how
                much of the movement the line explains, "thin" is the warning
                that it rests on fewer than three periods with sales, and a
                dash means the history had no variance to score.
              */}
              <p className="mt-0.5 text-2xs font-regular text-ink-gray-6">Fit = how well each item's trend line follows its history; "thin" means fewer than three periods with sales.</p>
            </div>
            <Table compact>
              {/*
                Sized to the card's 978px content width at 1280: the audit's
                measured columns keep their widths; Item and the numeric
                columns give up a few pixels each to seat the Fit column, and
                the browser pass re-measures every header for clipping.
              */}
              <colgroup>
                <col style={{ width: 'min(90px, 9.22%)' }} />
                <col style={{ width: 'min(180px, 18.44%)' }} />
                <col style={{ width: 'min(74px, 7.58%)' }} />
                <col style={{ width: 'min(82px, 8.4%)' }} />
                <col style={{ width: 'min(98px, 10.04%)' }} />
                <col style={{ width: 'min(86px, 8.81%)' }} />
                <col style={{ width: 'min(86px, 8.81%)' }} />
                <col style={{ width: 'min(104px, 10.65%)' }} />
                <col style={{ width: 'min(96px, 9.83%)' }} />
                <col style={{ width: 'min(80px, 8.19%)' }} />
              </colgroup>
              <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Status</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Stock</TableHead><TableHead className="text-right">Reorder Lvl</TableHead><TableHead className="text-right">Days of Cover</TableHead><TableHead className="text-right">Avg Daily</TableHead><TableHead className="text-right">Forecast</TableHead><TableHead className="text-right">End of Horizon</TableHead><TableHead className="text-right">Reorder Qty</TableHead><TableHead className="text-right">Fit</TableHead></TableRow></TableHeader>
              {/*
                Written out one cell per line: with a tooltip on each, the row
                was a single line of source long enough that a wrong column
                label could sit in it unnoticed for months.
              */}
              <TableBody>
                {pageRows.map((item) => {
                  const status = derivedStatus(item);
                  const cover = daysOfCover(item);
                  const runOut = cover === null ? null : runOutDate(item, now);
                  const end = endOfHorizon(item);
                  return (
                    <TableRow key={item.sku}>
                      <TableCell recordLabel="Status" title={cellTitle('Status', status)}>
                        <StatusLabel tone={STATUS_TONES[status]}>{status}</StatusLabel>
                      </TableCell>
                      <TableCell className="text-ink-gray-8" recordLabel="Item" recordPrimary title={cellTitle('Item', item.name)}>{item.name}</TableCell>
                      <TableCell className="text-right tabular-nums" recordLabel="Stock" title={cellTitle('Stock', item.currentStock.toLocaleString())}>{item.currentStock.toLocaleString()}</TableCell>
                      <TableCell className="text-right tabular-nums" recordLabel="Reorder Lvl" title={cellTitle('Reorder Lvl', item.reorderLevel.toLocaleString())}>{item.reorderLevel.toLocaleString()}</TableCell>
                      {/*
                        Days of cover, with the rate it divides and the day it
                        reaches zero — the "by when" the panel never answered
                        (audit B1). A zero-rate item shows a dash whose tooltip
                        says why, rather than a cover of 0 that would read
                        "runs out today".
                      */}
                      <TableCell
                        className="text-right tabular-nums"
                        recordLabel="Days of Cover" title={cellTitle('Days of Cover', cover === null
                          ? 'No sales in the fitting window — nothing to compute cover from.'
                          : `${cover.toFixed(1)} days — current stock divided by the observed daily rate, averaged over this year to date; runs out ${formatRunOutDate(runOut!)}.`)}
                      >
                        {formatCover(cover)}
                      </TableCell>
                      <TableCell
                        className="text-right tabular-nums"
                        recordLabel="Avg Daily" title={cellTitle('Avg Daily', item.avgDailyDemand > 0 && item.avgDailyDemand < 0.1
                          ? `${item.avgDailyDemand.toFixed(3)} units a day — under a tenth, so the column reads "<0.1"; averaged over this year's sales to date.`
                          : `${item.avgDailyDemand.toFixed(1)} units a day, averaged over this year's sales to date`)}
                      >
                        {formatDailyRate(item.avgDailyDemand)}
                      </TableCell>
                      <TableCell
                        className="text-right tabular-nums"
                        recordLabel="Forecast" title={cellTitle('Forecast', item.forecastDemand === 0
                          ? 'Nothing projected for the horizon.'
                          : `${item.forecastDemand.toLocaleString()} units expected over the next ${inventoryForecast.horizonDays} days`)}
                      >
                        {item.forecastDemand === 0 ? '—' : item.forecastDemand.toLocaleString()}
                      </TableCell>
                      {/*
                        Stock minus the projection: the quantity the item
                        finishes the horizon with, negative exactly where an
                        order is owed (audit B2).
                      */}
                      <TableCell
                        className="text-right tabular-nums text-ink-gray-8"
                        recordLabel="End of Horizon" title={cellTitle('End of Horizon', `${item.currentStock.toLocaleString()} in stock minus ${item.forecastDemand.toLocaleString()} projected = ${end.toLocaleString()} by the end of the horizon.`)}
                      >
                        {end.toLocaleString()}
                      </TableCell>
                      <TableCell
                        className="text-right tabular-nums text-ink-gray-8"
                        recordLabel="Reorder Qty" title={cellTitle('Reorder Qty', item.recommendedReorder > 0 ? item.recommendedReorder.toLocaleString() : undefined)}
                      >
                        {item.recommendedReorder > 0 ? item.recommendedReorder.toLocaleString() : '—'}
                      </TableCell>
                      {/*
                        Fit quality (audit C2): how much of the period-to-period
                        movement the trend line explains. "thin" is the honest
                        warning that the line rests on fewer periods than the
                        fit considers a sample — the replacement for the fake
                        "confidence" score, not a new version of it. A dash when
                        the history has no variance: there is nothing to score,
                        and 0 would read as a bad fit.
                      */}
                      <TableCell
                        className="text-right tabular-nums"
                        recordLabel="Fit" title={cellTitle('Fit', fitTitle(item))}
                      >
                        {fitLabel(item)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
          {rows.length > FORECAST_PAGE_SIZE && (
            <Pagination page={safePage} limit={FORECAST_PAGE_SIZE} total={rows.length} onPageChange={setPage} className="mt-3" />
          )}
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
            onViewHistory={() => navigate(withBranchScope('/analytics/forecast/history', branchScope))}
            historyError={forecastInsight.historyError}
          />
        </>
      )}
    </SectionCard>
  );
}
