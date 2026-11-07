import { ChartDataDetails } from './ChartDataDetails';
import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ProductTrends } from '../api/analyticsApi';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { AnalyticsSectionSkeleton } from './AnalyticsSectionSkeleton';
import {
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
import { StatTile, StatTileRow } from '../../../shared/components/ui';
import {
  chartTooltipItemStyle,
  chartTooltipStyle,
  currentPeriodLabel,
  getChartColors,
  periodNoun,
  type ChartColors,
  type Period,
} from './analytics-types';
import { InsightPanel } from './InsightPanel';
import { useInsightState } from './insightHistory';
import { PeriodSelector } from './PeriodSelector';
import { SectionCard } from './SectionCard';
import { withBranchScope } from '../../../shared/lib/branchScope';
import {
  TREND_MAX_SERIES,
  TREND_PAGE_SIZE,
  chartData,
  defaultSelection,
  productOptions,
  trendSummary,
  windowRanking,
  type ChangeFigures,
} from './trendModel';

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

/**
 * The six series colours, in draw order — the palette's neutral → quinary
 * ramp from `getChartColors()`. Index modulo length, so a seventh pick (the
 * cap is six) would reuse the first colour rather than crash.
 */
const SERIES_COLOR_KEYS = ['neutral', 'positive', 'secondary', 'tertiary', 'quaternary', 'quinary'] as const;

function seriesColor(colors: ChartColors, index: number): string {
  return colors[SERIES_COLOR_KEYS[index % SERIES_COLOR_KEYS.length]];
}

/** `+16 (+40.0%)`, `-10`, or a dash when there is nothing to measure. */
function changeText(change: ChangeFigures | null): string {
  if (!change) return '—';
  const units = `${change.difference > 0 ? '+' : ''}${change.difference.toLocaleString()}`;
  if (change.growth === null) return units;
  return `${units} (${change.growth > 0 ? '+' : ''}${change.growth.toFixed(1)}%)`;
}

/**
 * Objective 3's second clause: "identify product demand trends".
 *
 * ### What this panel is now
 *
 * A TREND panel, not a snapshot. It draws one line per selected product with
 * the window's whole-period segments on the x-axis, so the questions it
 * answers are "is this product rising or falling" and "what changed fairly,
 * complete segment against complete segment". It used to rank the products
 * inside one selected segment — a ranking, not a trend — which is what made
 * the yearly view cram ~55 products into the x-axis, duplicate a line over
 * the bars, and render 55 unpaged table rows. All three symptoms are gone
 * with the design: the axis is time (≤ 12 labels, ever), the series are the
 * products themselves, and the table pages.
 *
 * ### Selection
 *
 * The picker opens on the window's leaders. Picks survive a background
 * reload (a sale landing while a manager reads must not wipe the board) and
 * are pruned when the window no longer sells them — un-clicking everything
 * re-fills the leaders, because the panel's job is to always have an answer.
 */
export function ProductTrendSection({
  productTrends,
  error,
  isLoading,
  trendPeriod,
  onTrendPeriodChange,
  branchScope,
}: ProductTrendSectionProps) {
  const [picked, setPicked] = useState<string[] | null>(null);
  const [page, setPage] = useState(1);
  const trendInsight = useInsightState('trend', branchScope);
  const navigate = useNavigate();
  const colors = getChartColors();
  // One clock per mount: the "in progress" note and the fair-pair split must
  // agree about what "today" is, or the note can appear on the wrong segment.
  const now = useMemo(() => new Date(), []);

  const buckets = useMemo(() => productTrends?.buckets ?? [], [productTrends]);

  const options = useMemo(() => productOptions(buckets), [buckets]);
  const derivedDefault = useMemo(() => defaultSelection(buckets), [buckets]);
  const summary = useMemo(() => trendSummary(buckets, trendPeriod, now), [buckets, trendPeriod, now]);
  const ranked = useMemo(() => windowRanking(buckets), [buckets]);

  /** The user's picks, pruned to what this window sold; the leaders when untouched or fully pruned. */
  const selection = useMemo(() => {
    if (picked === null) return derivedDefault;
    const sold = new Set(options.map((option) => option.value));
    const valid = picked.filter((name) => sold.has(name)).slice(0, TREND_MAX_SERIES);
    return valid.length > 0 ? valid : derivedDefault;
  }, [picked, options, derivedDefault]);

  const rows = useMemo(() => chartData(buckets, selection), [buckets, selection]);

  // A period switch that shrinks the ranking must not leave the reader on a
  // page past the end; clamping beats an effect that races the fetch.
  const totalPages = Math.max(1, Math.ceil(ranked.length / TREND_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = ranked.slice((safePage - 1) * TREND_PAGE_SIZE, safePage * TREND_PAGE_SIZE);

  const runningLabel = currentPeriodLabel(trendPeriod, now);
  const inProgressSegment = summary.baseLabel !== null && summary.baseLabel === runningLabel;

  const generateTrendInsight = useCallback(async () => {
    // The trend figures the panel itself reads — the same numbers the tiles
    // and the ranking show, sent as derived aggregates per the B3 rule (no
    // ids, no customer data, no free text beyond catalogue names). The
    // nullable fields carry null when the figure does not exist: no previous
    // segment, or fewer than two complete segments for a fair riser/faller.
    const leader = ranked[0];
    await trendInsight.generate({
      feature: 'trend',
      period: trendPeriod,
      latestSegment: summary.baseLabel ?? '-',
      latestUnits: summary.baseUnits,
      changeVsPrevious: summary.change?.growth ?? null,
      productsTracked: summary.productsTracked,
      leadingProduct: leader?.name ?? '-',
      leadingUnits: leader?.total ?? 0,
      biggestRiser: summary.riser?.name ?? null,
      biggestRiserPercent: summary.riser?.growth ?? null,
      biggestFaller: summary.faller?.name ?? null,
      biggestFallerPercent: summary.faller?.growth ?? null,
    });
  }, [trendInsight.generate, ranked, summary, trendPeriod]);

  const latestTileLabel = summary.previousLabel
    ? `Units — ${summary.baseLabel} vs ${summary.previousLabel}`
    : `Units — ${summary.baseLabel}`;
  // The direction rides in the value, sign-prefixed, the way the sales
  // comparison's Difference tile does it — and the percent is omitted when
  // the baseline was zero rather than printed as Infinity%.
  const latestGrowth = summary.change ? (summary.change.growth === null ? null : `${summary.change.growth > 0 ? '+' : ''}${summary.change.growth.toFixed(1)}%`) : null;

  return (
    <SectionCard
      title="Product Trend Identification"
      description={`How each product's demand moves across ${periodNoun[trendPeriod]}s.`}
      controls={
        <div>
          <div className="flex flex-wrap items-center gap-2">
            {options.length > 0 && (
              <MultiSelectMenu
                values={selection}
                options={options}
                onChange={setPicked}
                max={TREND_MAX_SERIES}
                ariaLabel="Products to chart"
                countLabel={(count) => `${count} products`}
              />
            )}
            <PeriodSelector value={trendPeriod} onChange={onTrendPeriodChange} prefix="trend" />
          </div>
          {inProgressSegment && <p className="mt-2 text-2xs text-ink-gray-6">In progress — sales so far, not the full period.</p>}
        </div>
      }
    >
      {isLoading ? (
        <AnalyticsSectionSkeleton chartHeight={380} />
      ) : error ? (
        <ErrorState message={error} />
      ) : ranked.length === 0 ? (
        <p className="text-xs text-ink-gray-6">No product sales data available for this range.</p>
      ) : (
        <>
          <div className="my-4">
            <StatTileRow columns={4}>
              <StatTile label={latestTileLabel} value={`${summary.baseUnits.toLocaleString()}${latestGrowth ? ` (${latestGrowth})` : ''}`} />
              <StatTile label="Biggest Riser" value={summary.riser ? `${summary.riser.name} (${summary.riser.growth! > 0 ? '+' : ''}${summary.riser.growth!.toFixed(1)}%)` : '—'} />
              <StatTile label="Biggest Faller" value={summary.faller ? `${summary.faller.name} (${summary.faller.growth! > 0 ? '+' : ''}${summary.faller.growth!.toFixed(1)}%)` : '—'} />
              <StatTile label="Products Tracked" value={summary.productsTracked.toLocaleString()} />
            </StatTileRow>
          </div>
          <div className="h-[280px] w-full min-w-0 sm:h-[380px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(142,142,147,0.24)" strokeDasharray="4 4" vertical={false} />
                <XAxis minTickGap={16} dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} />
                <YAxis width={40} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} />
                <RechartsTooltip
                  formatter={(value) => Number(value ?? 0).toLocaleString()}
                  labelStyle={{ color: 'var(--color-ink-gray-8)', fontSize: 12 }}
                  itemStyle={chartTooltipItemStyle}
                  contentStyle={chartTooltipStyle}
                />
                <Legend />
                {selection.map((name, index) => (
                  <Line
                    key={name}
                    type="monotone"
                    dataKey={name}
                    name={name}
                    stroke={seriesColor(colors, index)}
                    strokeWidth={2}
                    dot={{ r: 2 }}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <ChartDataDetails
            label="Product trend chart data"
            columns={['Period', ...selection]}
            rows={rows.map(row => [String(row.label), ...selection.map(name => Number(row[name]).toLocaleString())])}
          />
          <TableContainer className="mt-4">
            <Table compact>
              <colgroup>
                <col style={{ width: '70px' }} />
                <col style={{ width: '220px' }} />
                <col style={{ width: '100px' }} />
                <col style={{ width: '170px' }} />
              </colgroup>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Rank</TableHead>
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">Units</TableHead>
                  <TableHead className="text-right">Change</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((row, index) => {
                  // Ranks are GLOBAL: page two starts at 21, not at 1.
                  const rank = (safePage - 1) * TREND_PAGE_SIZE + index + 1;
                  return (
                    <TableRow key={row.name}>
                      <TableCell recordLabel="Rank" title={cellTitle('Rank', rank)}>{rank}</TableCell>
                      <TableCell className="text-ink-gray-8" recordLabel="Product" recordPrimary title={cellTitle('Product', row.name)}>{row.name}</TableCell>
                      <TableCell className="text-right tabular-nums text-ink-gray-8" recordLabel="Units" title={cellTitle('Units', row.total.toLocaleString())}>{row.total.toLocaleString()}</TableCell>
                      <TableCell className="text-right tabular-nums text-ink-gray-8" recordLabel="Change" title={cellTitle('Change', changeText(row.change))}>{changeText(row.change)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
          {ranked.length > TREND_PAGE_SIZE && (
            <Pagination page={safePage} limit={TREND_PAGE_SIZE} total={ranked.length} onPageChange={setPage} className="mt-3" />
          )}
          {/*
            Beneath the table (and its pagination), per the Boss's follow-up
            (2026-10-17): the reading order for the two sections that carry a
            chart AND a table is the switchers, the chart, the table, then the
            AI-generated insights. (Sales Comparison has no table; its panel
            stays beneath the chart.)
          */}
          <InsightPanel
            state={trendInsight.state}
            onGenerate={generateTrendInsight}
            onClear={trendInsight.clear}
            onViewEntry={trendInsight.view}
            onViewHistory={() => navigate(withBranchScope('/analytics/products/history', branchScope))}
            historyError={trendInsight.historyError}
          />
        </>
      )}
    </SectionCard>
  );
}
