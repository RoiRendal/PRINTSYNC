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

export const periodToHorizonDays: Record<Period, number> = {
  weekly: 7,
  monthly: 30,
  yearly: 90,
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
  /** Axis tick labels. */
  axis: string;
}

export function getChartColors(): ChartColors {
  return {
    neutral: '#555558', // --app-text-muted (light)
    positive: '#34c759', // --app-success
    secondary: '#af52de', // --app-violet
    axis: '#86868B',
  };
}

export type InsightReport = {
  overview: string;
  keyFindings: [string, string, string];
  riskWatchout: string;
  recommendedAction: string;
  confidence: number;
};

/**
 * One entry in a section's insight history: a report and the moment it was
 * generated.
 *
 * The timestamp is the entry's identity as well as its label — it is what the
 * history picker addresses an entry by, and what the "previous insights" list
 * shows. `new Date().toISOString()` is millisecond-precise, and one report per
 * click over a network round trip makes two identical values practically
 * impossible.
 */
export type InsightHistoryEntry = {
  report: InsightReport;
  generatedAt: string;
};

/**
 * How many past reports a section keeps, newest first.
 *
 * The history exists so a manager can re-read the report behind a decision —
 * not as an archive. A manager generating twice a day keeps a quarter of them
 * here; past the cap the oldest simply fall off the end rather than growing
 * the saved payload without bound.
 */
export const INSIGHT_HISTORY_LIMIT = 50;

export type InsightState = {
  isLoading: boolean;
  /**
   * Every report this section has generated, NEWEST FIRST.
   *
   * A single `report` field used to be the whole model: generate, and the last
   * report silently replaced the one before it. The manager could not check
   * what the insight had said an hour ago — the comparison a decision was made
   * from. This list is that record, and it is what the "Clear Insights" button
   * clears.
   */
  history: InsightHistoryEntry[];
  /**
   * The entry currently on screen, by its `generatedAt`. `null` means the
   * newest one, which is also what a reload and a fresh generation show.
   *
   * `null`-means-newest rather than "always set" so the empty state is one
   * field, not a special case, and so a reload cannot resurrect whichever
   * entry happened to be open when the tab was closed.
   */
  viewingGeneratedAt: string | null;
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
  viewingGeneratedAt: null,
  error: null,
});

/** Prepend a fresh report to a history, keeping it within the limit. */
export function appendInsightHistory(
  history: InsightHistoryEntry[],
  entry: InsightHistoryEntry,
): InsightHistoryEntry[] {
  return [entry, ...history].slice(0, INSIGHT_HISTORY_LIMIT);
}

/**
 * The entry the panel shows: the one picked out of the history, or the newest.
 *
 * Falls back to the newest when the viewed entry is gone (it was cleared, or
 * aged past the limit), so the panel can never point at nothing while the
 * history still has something to read.
 */
export function displayedInsightEntry(state: InsightState): InsightHistoryEntry | null {
  const [newest] = state.history;
  if (!newest) return null;
  if (state.viewingGeneratedAt === null) return newest;
  return state.history.find((entry) => entry.generatedAt === state.viewingGeneratedAt) ?? newest;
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
 * Ask the backend for an insight report and return it.
 *
 * ### What changed, and why
 *
 * This function used to fabricate the report in the browser: it interpolated the
 * figures it was handed into fixed sentence templates, with a `sleep(240)` to
 * imitate latency, and never left the page. So "AI-assisted insights" was a
 * label rather than a capability, and the paper's §3.4 — which names Gemini and
 * describes the numbers being sent as "tailored prompts" — described something
 * that did not exist.
 *
 * It now posts those figures to `/analytics/insights`, which holds the API key
 * and calls Gemini. The key is deliberately **not** here: anything in this bundle
 * is readable by anyone who opens developer tools.
 *
 * ### Why this only sends aggregate figures
 *
 * The Gemini free tier may use submitted prompts to improve Google's products,
 * with human review. Under the project's decision **B3**, only figures the system
 * has already computed may leave it — never a customer name, a raw transaction
 * row, or an identifier. `InsightRequest` is a closed union for that reason, so
 * a caller cannot add a field to the payload without a type error.
 *
 * A failure is left to propagate: the panel shows it inline rather than this
 * function inventing a fallback report, because a fabricated insight attributed
 * to the AI would be worse than an honest error.
 */
export async function generateInsight(context: InsightRequest): Promise<InsightReport> {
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
 * The new report goes to the TOP of the section's history and becomes the one
 * on screen, even when an older report was being read — what you just asked for
 * is what you see. `lastGeneratedAt` was a separate field once; it is now the
 * top of `history`, so there is one source of truth for "when was this
 * generated" and the history can never disagree with the caption.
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
    const report = await generateInsight(context);
    const generatedAt = new Date().toISOString();
    setState((previous) => ({
      ...previous,
      isLoading: false,
      history: appendInsightHistory(previous.history, { report, generatedAt }),
      viewingGeneratedAt: generatedAt,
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
