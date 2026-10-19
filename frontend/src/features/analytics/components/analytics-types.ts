import type { AnalyticsBucket, InsightRequest } from '../api/analyticsApi';
import { analyticsApi } from '../api/analyticsApi';
import { describeApiError } from '../../../shared/api/errors';

export type Period = 'weekly' | 'monthly' | 'yearly';

/**
 * The bucket size each period name asks for — the whole period the switcher
 * names: a week, a month, a year.
 *
 * Both period-bucketed analytics surfaces read this map: the sales
 * comparison's Timeline dropdowns and the product trends' segment dropdown.
 * It used to sit one granularity finer (weekly→day, monthly→week,
 * yearly→quarter), so the "Weekly" switcher offered single days and the
 * "Monthly" switcher offered weeks — a label that promised periods it could
 * not deliver. The forecast keeps its own horizon days and is unaffected.
 */
export const periodToBucket: Record<Period, AnalyticsBucket> = {
  weekly: 'week',
  monthly: 'month',
  yearly: 'year',
};

/**
 * The horizon, in days, that each picker position selects for the forecast.
 *
 * The forecast's picker is the SAME Weekly/Monthly/Yearly control the other
 * two analytics sections use, so each position must select the horizon its
 * name promises. `yearly` used to select 90 days — a label that lied, the
 * same defect class `periodToBucket` above was fixed for. The route already
 * caps `horizonDays` at 365, so a year needs no server change.
 *
 * `analytics-types.test.ts` pins these three values: a horizon edit must be
 * a deliberate act, because it silently makes a label untrue.
 */
export const periodToHorizonDays: Record<Period, number> = {
  weekly: 7,
  monthly: 30,
  yearly: 365,
};

export const periodLabel: Record<Period, string> = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  yearly: 'Yearly',
};

/** The noun the comparison's copy uses — "Compare two weeks by revenue…". */
export const periodNoun: Record<Period, string> = {
  weekly: 'week',
  monthly: 'month',
  yearly: 'year',
};

export const periods: Period[] = ['weekly', 'monthly', 'yearly'];

/**
 * The two change figures the comparison's tiles show, measured against
 * timeline A.
 *
 * A is the baseline — the earlier of the two periods, the one B is compared
 * against — so `difference` is B − A and `growth` is that difference over A.
 * That is the reading the switcher promises: with A = ₱5,818 and B = ₱6,535
 * the tiles say "+₱717" and "+12.3%".
 *
 * Both used to be computed the other way round (`A − B`, divided by **B**),
 * which made every improvement read as a loss: the same two periods displayed
 * "−₱717" and "−11.0%" — a period that outsold its baseline, reported as a
 * decline. The Growth figure is also what the insight report is sent, so the
 * written report repeated the backwards number.
 *
 * `growth` is `null` when A is zero: there is no baseline to divide by, and
 * the arithmetic would produce Infinity%. The Difference tile still shows B.
 */
export function comparisonFigures(totalA: number, totalB: number): {
  difference: number;
  growth: number | null;
} {
  const difference = totalB - totalA;
  const growth = totalA === 0 ? null : (difference / totalA) * 100;
  return { difference, growth };
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** ISO-8601 week number of a LOCAL calendar date (the shop reads its own clock). */
function isoWeekOfLocalDate(date: Date): number {
  const thursday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dayNum = thursday.getDay() || 7;
  thursday.setDate(thursday.getDate() + 4 - dayNum);
  const yearStart = new Date(thursday.getFullYear(), 0, 1);
  return Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

/**
 * The bucket label of the period that is still running right now — the week,
 * month or year containing `now`, in the same shape the server labels its
 * buckets.
 *
 * Both analytics sections use it to mark a selection as partial: a period that
 * is still accumulating sales is not comparable to a finished one, and the
 * default comparison (newest period against the previous) usually includes it.
 * A running period only has a bucket at all when it has already made a sale,
 * so the label simply matches nothing until then — no note, no special case.
 *
 * Local date parts, not UTC: the shop's day is the shop's own, and a Manila
 * manager browsing at 07:00 is in the day the server would call tomorrow.
 */
export function currentPeriodLabel(period: Period, now: Date): string {
  const year = now.getFullYear();

  if (period === 'yearly') return String(year);
  if (period === 'monthly') return `${MONTH_NAMES[now.getMonth()]} ${year}`;
  return `${year} W${String(isoWeekOfLocalDate(now)).padStart(2, '0')}`;
}

export const money = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  maximumFractionDigits: 0,
});

export const chartTooltipStyle = {
  border: '1px solid var(--color-outline-gray-1)',
  borderRadius: '14px',
  fontSize: '12px',
  background: 'var(--color-surface-elevation-1)',
};

/**
 * Tooltip **item** text colour — the series name and value.
 *
 * Recharts' default item style hard-codes `color: '#000'` and merges last,
 * so it beats inheritance: the tooltip's label picks up the theme's ink (it
 * is styled explicitly) but the items render pure black — invisible on the
 * dark tooltip surface. The wrapper cannot fix this for them because the
 * items carry their own colour; every `<Tooltip>` therefore passes this
 * `itemStyle`, which recharts merges over its own default.
 */
export const chartTooltipItemStyle = {
  color: 'var(--color-ink-gray-8)',
};

/**
 * The one place a chart colour is written down.
 *
 * Recharts paints its lines, bars and axis labels as SVG attributes, and an SVG
 * attribute cannot read a CSS variable the way a div's `background` can — so
 * these are literal values rather than tokens, and they have to live somewhere.
 * That place is here, not typed out at each `<Line>`/`<Bar>`/`<XAxis>`.
 *
 * `getChartColors()` is a FUNCTION on purpose. Today it simply returns the
 * palette below, which is enough to remove the duplication. When the charts
 * need to follow a theme change live, swap this body for the real token read
 * (`getComputedStyle`) — every call site keeps working, because they already ask
 * for the colours rather than importing frozen strings. That is the migration
 * path from "written once" to "actually theme-driven".
 */
export interface ChartColors {
  /** Neutral series — the "actual" / "revenue" / first-timeline line. */
  neutral: string;
  /** Positive series — success green. */
  positive: string;
  /** Secondary series — violet, for a second comparison line. */
  secondary: string;
  /**
   * Third, fourth and fifth series — blue, amber, rose.
   *
   * The product-trend panel plots one line per selected product (up to six),
   * so the palette grew past three. The final values were settled by the
   * live census (see `getChartColors`): each is legible on both canvases and
   * the six are distinguishable by hue family. They continue the system
   * colours the first three were chosen from, at a lightness that reads on
   * both the white and the dark canvas.
   */
  tertiary: string;
  quaternary: string;
  quinary: string;
  /** Axis tick labels. */
  axis: string;
}

export function getChartColors(): ChartColors {
  return {
    /*
     * Final values, settled by the live census on 2026-10-13 (phase 5):
     * every series stroke is >= 3:1 against the measured canvases — white
     * (255,255,255) in light, #171717 (23,23,23) in dark — and the six stay
     * distinguishable by hue family (grey / green / violet / blue / amber /
     * rose, the closest hue pair 56-70 degrees apart) with neutral vs any
     * saturated colour separated by saturation alone.
     *
     * The phase-1 candidates failed that census: the old green (2.22:1) and
     * amber (2.06:1) washed out on white, the old grey (2.41:1) sank into
     * the dark canvas, and blue-violet sat at 1.04:1. Green darkened, grey
     * lightened, amber became bronze, rose replaced pink. The families are
     * unchanged — only the legibility moved.
     */
    neutral: '#6e6e73',
    positive: '#248a3d',
    secondary: '#af52de',
    tertiary: '#0a84ff',
    quaternary: '#b8860b',
    quinary: '#db2777',
    axis: '#86868B',
  };
}

/**
 * The status hues the forecast chart paints its stock bars with — the same
 * red/orange/green mapping the app's StatusLabel pills use (`ink-red-8` /
 * `ink-orange-8` / `ink-green-8`), as literals for the same reason the
 * palette above is literal: Recharts paints SVG `fill` as an ATTRIBUTE,
 * and an attribute cannot read a CSS variable.
 *
 * A healthy item draws the neutral grey, not the green: colour on the
 * chart means "flagged", and the green bar would otherwise collide with
 * the "Projected need" green in the same row. The red and orange are the
 * app's status hues at a lightness that reads on the dark canvas the way
 * the census settled the palette's own values; a census pass over the
 * forecast chart re-confirms them like the 2026-10-13 pass did.
 */
export const statusChartColors: Record<'critical' | 'warning' | 'healthy', string> = {
  critical: '#d93025',
  warning: '#e8590c',
  healthy: '#6e6e73',
};

// ⚠ Type-only. The report and the history record are the PUBLISHED CONTRACT —
// the backend stores them and two screens render them, so the package owns the
// shapes. This module re-exports rather than declaring: a local copy is exactly
// the drift `scripts/check-shared-types.mjs` exists to catch, and the re-export
// is the pattern it asks for.
import type { InsightHistoryRecord, InsightReport } from '@printsync/shared-types';
export type { InsightHistoryRecord, InsightReport };

/**
 * How many past reports the section panel keeps in its picker.
 *
 * The database keeps every row; this is the newest page the panel loads, so
 * the dropdown answers "what did it say recently" without an unbounded list.
 * The full history — every report ever generated — is the "View History" page,
 * which pages through the same rows.
 */
export const INSIGHT_HISTORY_LIMIT = 50;

export type InsightState = {
  isLoading: boolean;
  /**
   * The newest page of this section's saved reports, NEWEST FIRST.
   *
   * A single `report` field used to be the whole model: generate, and the last
   * report silently replaced the one before it. The manager could not check
   * what the insight had said an hour ago — the comparison a decision was made
   * from. This list is that record, and it is what the "Clear Insights" button
   * clears. It is the same data the database holds, fetched through
   * `useInsightState` — a reload re-reads it, and a clear deletes it.
   */
  history: InsightHistoryRecord[];
  /**
   * The entry currently on screen, by its row id. `null` means the newest one,
   * which is also what a fresh mount and a fresh generation show.
   *
   * `null`-means-newest rather than "always set" so the empty state is one
   * field, not a special case, and so arriving on a section can never resurrect
   * whichever entry happened to be open the last time.
   */
  viewingId: string | null;
  /**
   * True once "Clear Insights" has been pressed and no report has been shown
   * since.
   *
   * "Clear Insights" clears the report TEXT on the panel — the records stay in
   * the database, listed in full on the section's history page. So the panel
   * has three display states, not two: showing the newest, showing a picked
   * one, and showing nothing while the history still exists. A deleted record
   * (from the history table) needs no such flag: the list simply comes back
   * without it.
   */
  isReportCleared: boolean;
  /**
   * A sentence to show when the last attempt failed, or `null` when it did not.
   *
   * Held in state rather than thrown so the section keeps rendering: a manager
   * whose AI report is unavailable should still see the chart and the tiles
   * behind it, with one line explaining what happened. Deliberately NOT part of
   * the history — a failed call produced no report to keep.
   */
  error: string | null;
};

export const createEmptyInsightState = (): InsightState => ({
  isLoading: false,
  history: [],
  viewingId: null,
  isReportCleared: false,
  error: null,
});

/** Prepend a freshly saved record to the panel's history, keeping it within the limit. */
export function appendInsightHistory(
  history: InsightHistoryRecord[],
  record: InsightHistoryRecord,
): InsightHistoryRecord[] {
  return [record, ...history].slice(0, INSIGHT_HISTORY_LIMIT);
}

/**
 * The entry the panel shows: the one picked out of the history, or the newest
 * — unless "Clear Insights" has been pressed, in which case nothing is shown
 * even though the records still exist.
 *
 * Falls back to the newest when the viewed entry is gone (it was deleted from
 * the history table, or a newer generation replaced the view), so the panel
 * can never point at nothing while the history still has something to read.
 */
export function displayedInsightEntry(state: InsightState): InsightHistoryRecord | null {
  const [newest] = state.history;
  if (!newest || state.isReportCleared) return null;
  if (state.viewingId === null) return newest;
  return state.history.find((entry) => entry.id === state.viewingId) ?? newest;
}

export const formatInsightTime = (timestamp: string | null) => {
  if (!timestamp) return 'Not generated yet';
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

/**
 * The same instant, but dated — "Oct 12, 9:31 AM".
 *
 * `formatInsightTime` shows only the clock, which is all "Last generated" needs.
 * A list of entries needs more: yesterday 9:31 AM and today 9:31 AM are two
 * different reports, and without the date they would read as one label.
 */
export const formatInsightStamp = (timestamp: string) =>
  new Date(timestamp).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * Ask the backend for an insight report, and get back the saved row.
 *
 * The server stores every report in `insight_reports` before answering, so the
 * value that comes back IS the history entry: the same id, the same
 * `createdAt`, the same bytes the "View History" page will list. The panel's
 * picker and that page can therefore never disagree, and a reload re-reads the
 * same rows rather than a browser-local copy that only one tab ever saw.
 *
 * A failure is left to propagate: the panel shows it inline rather than this
 * function inventing a fallback report, because a fabricated insight attributed
 * to the AI would be worse than an honest error.
 */
export async function generateInsight(context: InsightRequest): Promise<InsightHistoryRecord> {
  return analyticsApi.insight(context);
}

/**
 * Runs one insight request and folds the outcome back into `InsightState`.
 *
 * Shared by `useInsightState`, which the three sections use, because they differ
 * only in which figures they send — the loading flag, the error handling, the
 * history append and the report all behave identically, and three copies of that
 * is three places for the error path to be forgotten in.
 *
 * ### Why the failure is stored rather than thrown
 *
 * `generateInsight` rejects on a 503 (no key, or the whole model chain out of
 * quota). Letting that escape would leave the section stuck on `isLoading` with
 * an unhandled rejection, and the chart behind it would have no reason to
 * disappear. So it is caught here, turned into a sentence for a person, and put
 * in state for the panel to show.
 *
 * ### What the success path writes
 *
 * The row the server returns goes to the TOP of the section's history and
 * becomes the one on screen, even when an older one was being read — what you
 * just asked for is what you see. The timestamp is the server's `createdAt`,
 * not a client clock, so the panel's caption and the history page's rows are
 * literally the same value.
 *
 * The message comes from the server where it has one: `describeApiError` prefers
 * the server's own words for a 4xx/5xx and only falls back to the generic
 * "try again" when there is nothing better. Either way the report is **not**
 * replaced by an invented one — a fabricated insight attributed to the AI would
 * be worse than an honest error.
 */
export async function runInsightRequest(
  context: InsightRequest,
  setState: (updater: (previous: InsightState) => InsightState) => void,
): Promise<void> {
  setState((previous) => ({ ...previous, isLoading: true, error: null }));
  try {
    const record = await generateInsight(context);
    setState((previous) => ({
      ...previous,
      isLoading: false,
      history: appendInsightHistory(previous.history, record),
      viewingId: record.id,
      // A fresh report is on screen, so a cleared panel fills again.
      isReportCleared: false,
      error: null,
    }));
  } catch (error) {
    setState((previous) => ({
      ...previous,
      isLoading: false,
      error: describeApiError(error, 'The insight report could not be generated.'),
    }));
  }
}
