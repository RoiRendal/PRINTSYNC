import { apiClient, type ApiClient } from '../../../shared/api/client';
import { formatWeekBucketLabel } from '../utils/analyticsWeek';
// ⚠ Type-only. `@printsync/shared-types` is the published contract — the report
// shape now lives there too, because the backend stores it and two screens
// render it. Vite has no alias for the package on purpose, so a value import
// would fail the build; types are erased and there is nothing to resolve.
import type {
  InsightFeature,
  InsightHistoryRecord,
  ListInsightHistoryResult,
} from '@printsync/shared-types';

export interface AnalyticsSummary {
  range: { from: string; to: string };
  revenue: number;
  transactionCount: number;
  orderCount: number;
  averageTransactionValue: number;
  salesByDay: Array<{ date: string; revenue: number; transactions: number }>;
  ordersByStatus: Array<{ status: string; count: number }>;
  topItems: Array<{ name: string; quantity: number; revenue: number }>;
  inventoryAlerts: number;
}

export type AnalyticsBucket = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface SalesTimelineBucket {
  label: string;
  revenue: number;
  transactionCount: number;
}

export interface SalesTimeline {
  range: { from: string; to: string };
  bucket: AnalyticsBucket;
  buckets: SalesTimelineBucket[];
}

export interface ProductTrendBucket {
  label: string;
  items: Array<{ name: string; quantity: number }>;
}

export interface ProductTrends {
  range: { from: string; to: string };
  bucket: AnalyticsBucket;
  buckets: ProductTrendBucket[];
}

export interface InventoryForecastItem {
  name: string;
  sku: string;
  currentStock: number;
  reorderLevel: number;
  avgDailyDemand: number;
  forecastDemand: number;
  recommendedReorder: number;
  unitPrice: number;
  status: 'healthy' | 'warning' | 'critical';
  /**
   * How much of the per-period movement the fitted line explains, 0–1.
   * `null` when the history has no variance (every period identical) —
   * there is no R² to report, and a fabricated 1 or 0 would be a claim.
   */
  r2: number | null;
  /** The line was fitted on fewer periods than the fit considers a sample. */
  thinHistory: boolean;
}

export interface InventoryForecast {
  range: { from: string; to: string };
  horizonDays: number;
  items: InventoryForecastItem[];
}

export interface BranchComparisonBranch {
  branchId: string;
  code: string;
  name: string;
  revenue: number;
  transactionCount: number;
  orderCount: number;
  averageTransactionValue: number;
  salesByDay: Array<{ date: string; revenue: number; transactions: number }>;
  topItems: Array<{ name: string; quantity: number; revenue: number }>;
}

export interface BranchComparison {
  range: { from: string; to: string };
  branches: BranchComparisonBranch[];
  combined: {
    revenue: number;
    transactionCount: number;
    orderCount: number;
    averageTransactionValue: number;
    salesByDay: Array<{ date: string; revenue: number; transactions: number }>;
    topItems: Array<{ name: string; quantity: number; revenue: number }>;
  };
}

/**
 * The body of an AI insight request.
 *
 * A discriminated union mirroring the backend's schema field for field. It is
 * typed rather than an open record for a privacy reason as much as a correctness
 * one: these values are sent to a third-party service on the free tier, so the
 * set of things that can leave the system should be enumerable at the type
 * level. Adding a field here without adding it server-side is a compile error,
 * not a silently-stripped one.
 *
 * There is deliberately no branch, customer, or identifier field — see the note
 * on `insight` below.
 */
export type InsightRequest =
  | {
      feature: 'sales';
      totalA: number;
      totalB: number;
      growth: number;
      selectionA: string;
      selectionB: string;
    }
  | {
      feature: 'trend';
      // Trend figures — the trend panel's rebuild. The nullable percents and
      // mover names mirror the backend's `InsightContext` trend variant: a
      // null says "this figure does not exist" (no baseline, no fair pair),
      // which is honest, where a 0 would read as a measured value.
      period: 'weekly' | 'monthly' | 'yearly';
      latestSegment: string;
      latestUnits: number;
      changeVsPrevious: number | null;
      productsTracked: number;
      leadingProduct: string;
      leadingUnits: number;
      biggestRiser: string | null;
      biggestRiserPercent: number | null;
      biggestFaller: string | null;
      biggestFallerPercent: number | null;
    }
  | {
      feature: 'forecast';
      // Forecast figures — the same set the backend's `InsightContext`
      // forecast variant declares, mirrored here because the client cannot
      // send a field the route does not know. `soonestStockout` is null when
      // no item has computable cover (null = the figure does not exist,
      // never a fabricated date); `topReorderItems` is capped at five and
      // carries the table's order, so the report names what to buy first.
      horizonDays: number;
      windowLabel: string;
      totalForecastDemand: number;
      unitsToReorder: number;
      itemsToReorder: number;
      soonestStockout: { name: string; date: string } | null;
      topReorderItems: Array<{ name: string; status: 'critical' | 'warning' | 'healthy'; qty: number }>;
    };

/**
 * The branch a request is *about*. `undefined` means "the caller's own branch" —
 * the server decides, and for staff that is the only thing it will ever return.
 * `'all'` is the head-office combined view. A specific branch id is honoured only
 * for an account the server recognises as head office; anyone else gets a 403.
 *
 * The client cannot decide this. It asks; the server answers or refuses.
 */
export type BranchScope = string | undefined;

/** Appends `&branch=` only when a scope was actually chosen. */
function branchParam(scope: BranchScope): string {
  return scope ? `&branch=${encodeURIComponent(scope)}` : '';
}

function formatWeeklyBuckets<T extends { buckets: { label: string }[] }>(series: T): T {
  return {
    ...series,
    buckets: series.buckets.map(bucket => ({ ...bucket, label: formatWeekBucketLabel(bucket.label) })),
  };
}

export function createAnalyticsApi(client: ApiClient = apiClient) {
  return {
    summary: (from: string, to: string, branch: BranchScope = undefined) =>
      client.get<AnalyticsSummary>(`/analytics/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${branchParam(branch)}`),
    salesTimeline: async (from: string, to: string, bucket: AnalyticsBucket, branch: BranchScope = undefined) => {
      const series = await client.get<SalesTimeline>(`/analytics/sales-timeline?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&bucket=${bucket}${branchParam(branch)}`);
      return bucket === 'week' ? formatWeeklyBuckets(series) : series;
    },
    productTrends: async (from: string, to: string, bucket: AnalyticsBucket, branch: BranchScope = undefined) => {
      const series = await client.get<ProductTrends>(`/analytics/product-trends?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&bucket=${bucket}${branchParam(branch)}`);
      return bucket === 'week' ? formatWeeklyBuckets(series) : series;
    },
    inventoryForecast: (from: string, to: string, horizonDays: number, branch: BranchScope = undefined) =>
      client.get<InventoryForecast>(`/analytics/inventory-forecast?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&horizonDays=${horizonDays}${branchParam(branch)}`),
    /**
     * The head-office band-by-band comparison. Not branch-parameterised on purpose:
     * the server reads the branch list itself, so the set being compared is not
     * something a request can widen.
     */
    branchComparison: (from: string, to: string) =>
      client.get<BranchComparison>(`/analytics/branch-comparison?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
    /**
     * The AI insight report for one analytics section.
     *
     * A POST because it asks the server to *do* something — call Gemini — rather
     * than to read a resource. The body is the figures the browser has already
     * computed and is displaying; the server never re-derives them, so the report
     * can never describe numbers that disagree with the screen behind it.
     *
     * The response is the SAVED ROW, not just the report: the server stores every
     * generated report in the database before returning it, so what the panel
     * shows and what the "View History" page lists are the same rows and cannot
     * drift apart. A failed save fails the request rather than returning a
     * report that would vanish on reload.
     *
     * Note what the body does **not** contain: a branch. The server resolves that
     * from the caller's session, exactly as every other analytics route does, so
     * this request cannot widen what it is allowed to see.
     */
    insight: (context: InsightRequest) =>
      client.post<InsightHistoryRecord, InsightRequest>('/analytics/insights', context),
    /**
     * One section's insight history — the table behind "View History", and the
     * same rows the section panel's picker reads.
     *
     * Scoped by the server from the caller's session and the head-office
     * `?branch=` selector, like every other analytics read: a manager who
     * switched to Balayan's numbers gets Balayan's history, and the combined
     * view gets only the reports generated in it.
     *
     * `search` narrows it server-side, so the page and the total describe the
     * matches rather than one page of them — a report on page 7 is found from
     * page 1. An empty or whitespace-only term is dropped by the caller rather
     * than sent: `?search=` means "no search", never "match nothing".
     */
    insightHistory: (
      feature: InsightFeature,
      page: number,
      pageSize: number,
      branch: BranchScope = undefined,
      search = '',
    ) =>
      client.get<ListInsightHistoryResult>(
        `/analytics/insights?feature=${feature}&page=${page}&pageSize=${pageSize}${branchParam(branch)}${
          search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''
        }`,
      ),
    /**
     * "Clear Insights" clears the report text on screen and keeps the records —
     * it is a local act, so it has no endpoint. Removing records is a
     * deliberate act on named rows in the history table, one row per call,
     * exactly like every other bulk delete in the app (the page loops the ids
     * it ticked).
     *
     * Scoped by the server from the caller's session, so another branch's id
     * answers the 404 a missing id gets.
     */
    deleteInsight: (id: string) =>
      client.delete<{ deleted: boolean }>(`/analytics/insights/${encodeURIComponent(id)}`),
  };
}

export const analyticsApi = createAnalyticsApi();
