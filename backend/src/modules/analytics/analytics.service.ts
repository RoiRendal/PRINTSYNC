import type { SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import { fetchAllPages } from '../../shared/pagination.js';
import { getShopTimeZone, shopDateParts, shopDayEnd, shopDayStart, toShopDateKey } from '../../shared/shopClock.js';

export interface AnalyticsRange {
  from: string;
  to: string;
}

export function analyticsYearToDate(timeZone: string, now = new Date()): AnalyticsRange {
  const today = toShopDateKey(now, timeZone);
  return { from: `${today.slice(0, 4)}-01-01`, to: today };
}

/**
 * The granularity an analytics series is bucketed at.
 *
 * `month` and `year` exist for the Comparative Sales Performance section: its
 * period switcher compares two periods *of the chosen size* — two weeks, two
 * months, two years — so the bucket list has to be able to name a whole month
 * or a whole year. Before they existed the switcher could only offer the next
 * size down (a week inside "monthly", a quarter inside "yearly").
 */
export type AnalyticsBucket = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface AnalyticsSummary {
  range: AnalyticsRange;
  revenue: number;
  transactionCount: number;
  orderCount: number;
  averageTransactionValue: number;
  salesByDay: Array<{ date: string; revenue: number; transactions: number }>;
  ordersByStatus: Array<{ status: string; count: number }>;
  topItems: Array<{ name: string; quantity: number; revenue: number }>;
  inventoryAlerts: number;
}

export interface SalesTimelineBucket {
  label: string;
  revenue: number;
  transactionCount: number;
}

export interface SalesTimeline {
  range: AnalyticsRange;
  bucket: AnalyticsBucket;
  buckets: SalesTimelineBucket[];
}

export interface ProductTrendBucket {
  label: string;
  items: Array<{ name: string; quantity: number }>;
}

export interface ProductTrends {
  range: AnalyticsRange;
  bucket: AnalyticsBucket;
  buckets: ProductTrendBucket[];
}

export interface InventoryForecastItem {
  name: string;
  sku: string;
  currentStock: number;
  reorderLevel: number;
  /** Units actually sold per day across the historical range — the observed rate. */
  avgDailyDemand: number;
  /** Units the fitted trend line predicts will be needed across the horizon. */
  forecastDemand: number;
  recommendedReorder: number;
  unitPrice: number;
  status: 'healthy' | 'warning' | 'critical';
  /**
   * How much of the per-period movement the fitted line explains, 0–1.
   *
   * `null` when the history has no variance to explain — every period sold
   * the same amount, including the all-zero case. `null` is honest ("the line
   * is the data"); 0 would claim a bad fit, which is a different statement.
   *
   * This is the legitimate replacement for the "forecast confidence" the old
   * panel showed, which was `100 - |delta| / forecast × 100` — a distance from
   * the recent average wearing the name of a statistical confidence.
   */
  r2: number | null;
  /**
   * True when the line was fitted on fewer than `MIN_FORECAST_PERIODS` periods
   * that actually sold. The projection still ships (a flat line at the mean is
   * the least-wrong answer), but the panel can say it rests on almost nothing.
   */
  thinHistory: boolean;
}

/**
 * The forecast answers one question — *how much stock will be needed* — so it
 * carries units, not money.
 *
 * `projectedRevenue` and `projectedCogs` used to ride along. Both were financial
 * projections, which is not what Objective 3 asks for ("forecast future inventory
 * requirements"), and the figures behind them came from a hardcoded `0.63` cost
 * ratio rather than from any real cost. Units are what the trend line actually
 * produces.
 */
export interface InventoryForecast {
  range: AnalyticsRange;
  horizonDays: number;
  items: InventoryForecastItem[];
}

interface TransactionRow {
  total: number;
  created_at: string;
}

/**
 * One custom-job payment, read for the sales timeline.
 *
 * The timeline used to be built from `sales_transactions` alone — the walk-in
 * receipts. That left the money a shop earns on custom jobs out of every
 * chart: a ₱200 payment recorded against a ₱862.40 order moved no figure
 * anywhere, while a ₱200 walk-in sale moved them all. Since the summary's
 * revenue counts both sources (see
 * `20261021000100_analytics_revenue_order_payments.sql`), the timeline has to
 * as well, or the tile and the chart it opens would disagree.
 *
 * Amounts ride the payment's own `created_at` — the day the money arrived —
 * for the same reason a receipt rides its own: the range answers "what came
 * in during these dates", not "what was booked".
 */
interface OrderPaymentRow {
  amount: number;
  created_at: string;
}

interface TransactionItemRow {
  /** Read only as the paging tiebreaker — the offset order must be total. */
  id: string;
  name: string;
  quantity: number;
  unit_price: number;
  inventory_item_id: string | null;
  transaction: { total: number; created_at: string } | null;
}

interface ForecastItemRow {
  /** Read only as the paging tiebreaker — the offset order must be total. */
  id: string;
  inventory_item_id: string | null;
  name: string;
  quantity: number;
  unit_price: number;
  transaction: { created_at: string } | null;
}

/**
 * One custom-job line item, read for the product-trends series.
 *
 * Trends used to be built from `sales_transaction_items` alone, so every
 * product a shop earns its money on through custom jobs trended at zero.
 * `order_items` is the other half of demand, and it is the half that moves
 * the most material in a print shop.
 *
 * The item carries no timestamp of its own — its parent order does, and that
 * is the honest one: the RPC commits the stock when the job is written
 * (`stock = stock - item_quantity` inside the item loop), so the demand
 * exists from the day the order was taken. Same anchor `intake14` uses in
 * `get_orders_summary`.
 */
interface OrderItemTrendRow {
  /** Read only as the paging tiebreaker — the offset order must be total. */
  id: string;
  name: string;
  quantity: number;
  order: { created_at: string } | null;
}

/**
 * The same line item read for the forecast, with the columns the regression
 * needs — the demand is attributed per `inventory_item_id`, so a row without
 * one cannot inform any stock line and is skipped (documented on the reader).
 */
interface OrderItemDemandRow {
  /** Read only as the paging tiebreaker — the offset order must be total. */
  id: string;
  inventory_item_id: string | null;
  name: string;
  quantity: number;
  unit_price: number;
  order: { created_at: string } | null;
}

interface InventoryItemRow {
  id: string;
  name: string;
  sku: string;
  stock: number;
  reorder_level: number;
  price: number;
}

/**
 * Adds a branch predicate to a query, or leaves it alone for the combined view.
 *
 * A tiny helper with a large job: it is the difference between "this read is scoped
 * to a branch" and "this read aggregates everything". Writing the ternary at each
 * of the six call sites invites one of them to be written the other way round — and
 * a missing branch predicate on an analytics query does not throw, it just returns
 * a bigger number. Keeping it in one function means the check has one place to be
 * wrong, and that place is tested.
 *
 * `column` is a parameter because `sales_transaction_items` has no `branch_id` of
 * its own and is scoped through its embedded parent (`transaction.branch_id`).
 *
 * ### Why the parameter is typed as a bare `.eq()` shape, not the builder
 *
 * The obvious signature is `<T extends { eq(...): T }>(query: T): T`. It does not
 * compile: PostgREST's query builder is a recursively nested generic, and asking
 * TypeScript to prove it satisfies a self-referential constraint makes it give up
 * with `TS2589: Type instantiation is excessively deep and possibly infinite`.
 *
 * The signature below retains the caller's concrete type with `query: T` (no
 * constraint) and reads `.eq` through a narrow cast *inside* the function, so the
 * call site keeps the builder's real type — including its `PromiseLike` surface,
 * which is what `await` needs — while the type-checker is never asked to relate the
 * two. The cast is confined to one expression and is honest: `.eq()` returns the
 * same builder in every PostgREST overload.
 */
interface BranchFilterable {
  eq(column: string, value: string): unknown;
}

function applyBranch<T>(query: T, branchId: string | null | undefined, column = 'branch_id'): T {
  if (!branchId) return query;
  return (query as unknown as BranchFilterable).eq(column, branchId) as T;
}

/**
 * Widens `YYYY-MM-DD` endpoints to whole days **in the shop's zone**.
 *
 * Previously the boundaries were UTC (`T00:00:00.000Z` / `T23:59:59.999Z`). For a
 * UTC+8 shop that is an eight-hour error at each end: the range
 * `2026-09-01..2026-09-30` started eight hours into the 1st and ended eight hours
 * before the end of the 30th, so a morning sale on the 1st fell outside the window
 * entirely and a late-evening sale on the 30th was counted a day early.
 */
function normalizeRange(range: AnalyticsRange, timeZone: string): AnalyticsRange {
  const from = shopDayStart(range.from, timeZone);
  const to = shopDayEnd(range.to, timeZone);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    throw new AppError(400, 'INVALID_ANALYTICS_RANGE', 'The analytics date range is invalid.');
  }
  return { from: from.toISOString(), to: to.toISOString() };
}

/**
 * `branchId` is now the effective branch, resolved by
 * `resolveBranchScope` — the caller's own branch for staff, an explicitly
 * chosen one (or `null`, meaning "all branches") for a head-office account.
 *
 * `null` therefore reaches this function only from a head-office combined view,
 * never from a staff request: the resolver refuses that combination with a 403
 * before the call is made. The RPC reads `null` as "no branch predicate", which is
 * the whole point of the nullable parameter (see
 * `20261002000600_analytics_summary_branch.sql`).
 *
 * The **same** `branchId` drives the time zone. It has to: the range is widened to
 * whole days in that zone before the RPC sees it, and the RPC buckets `salesByDay`
 * in the same zone. Two different branches in two zones would each expand their own
 * range correctly; the combined view has no zone of its own, so `getShopTimeZone`
 * falls back to the oldest settings row (Balayan's), matching the RPC.
 *
 * ⚠ **`salesByDay` has a second implementation in this file** — `getSalesTimeline`,
 * which draws the chart beneath this tile. Read the block on that function before
 * changing either: it lists the three rules the two must share, and why they were
 * not consolidated into one.
 */
export async function getAnalyticsSummary(
  supabase: SupabaseClient,
  range: AnalyticsRange,
  branchId?: string | null,
): Promise<AnalyticsSummary> {
  const timeZone = await getShopTimeZone(supabase, branchId ?? undefined);
  const normalizedRange = normalizeRange(range, timeZone);

  const { data: rpcData, error: rpcError } = await supabase
    .rpc('get_analytics_summary', {
      p_from: normalizedRange.from,
      p_to: normalizedRange.to,
      // Null means "every branch" — see the migration header. Sent explicitly so a
      // combined read and a branch read are the same call shape.
      p_branch_id: branchId ?? null,
    });

  /*
   * One implementation, or an error. There is deliberately no fallback here.
   *
   * There used to be one: on RPC failure the service re-aggregated the same
   * numbers from four table reads. It looked harmless, and it was the opposite.
   *
   * The deployed function raised `42803 aggregate function calls cannot be
   * nested`. The service logged a warning nobody read and the dashboard kept
   * drawing charts — from the fallback — so a broken function was
   * indistinguishable from a working one at every vantage point a person has.
   * That is how it survived long enough to be found by an audit rather than by
   * somebody using the system.
   *
   * The two paths could also disagree: they grouped days differently, computed
   * `topItems` differently, and read different columns. So which revenue figure
   * appeared depended on whether an error nobody was told about had happened.
   * For a money number that is worse than having no number at all — a figure
   * quietly produced by a second implementation is one nobody knows to distrust.
   *
   * So it fails loudly instead. The caller gets a 503, the operator gets the
   * function's own error message in the log, and these numbers come from exactly
   * one place.
   */
  if (rpcError || !rpcData) {
    logger.error('Analytics summary RPC failed', { error: rpcError?.message });
    throw new AppError(503, 'ANALYTICS_LOOKUP_FAILED', 'Analytics could not be generated.');
  }

  const summary = rpcData as {
    revenue: number;
    transactionCount: number;
    orderCount: number;
    salesByDay: Array<{ date: string; revenue: number; transactions: number }>;
    ordersByStatus: Array<{ status: string; count: number }>;
    topItems: Array<{ name: string; quantity: number; revenue: number }>;
    inventoryAlerts: number;
  };
  const refunds = await fetchAllPages(async (start, end) => {
    const { data, error } = await applyBranch(
      supabase.from('order_payment_refunds').select('amount, created_at, order:orders!inner(branch_id)')
        .gte('created_at', normalizedRange.from).lte('created_at', normalizedRange.to)
        .order('created_at', { ascending: true }).order('id', { ascending: true }),
      branchId,
      'order.branch_id',
    ).range(start, end);
    if (error) throw new AppError(503, 'ANALYTICS_LOOKUP_FAILED', 'Order refunds could not be loaded.');
    return data as Array<{ amount: number; created_at: string }>;
  });
  const refundTotal = refunds.reduce((total, refund) => total + Number(refund.amount), 0);
  const revenue = Number(summary.revenue) - refundTotal;
  const transactionCount = Number(summary.transactionCount) + refunds.length;
  const salesByDay = new Map((summary.salesByDay ?? []).map((day) => [day.date, { ...day }]));
  for (const refund of refunds) {
    const date = toShopDateKey(refund.created_at, timeZone);
    const day = salesByDay.get(date) ?? { date, revenue: 0, transactions: 0 };
    day.revenue -= Number(refund.amount);
    day.transactions += 1;
    salesByDay.set(date, day);
  }

  return {
    range,
    revenue,
    transactionCount,
    orderCount: Number(summary.orderCount),
    averageTransactionValue: transactionCount === 0 ? 0 : revenue / transactionCount,
    salesByDay: [...salesByDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
    ordersByStatus: summary.ordersByStatus ?? [],
    topItems: summary.topItems ?? [],
    inventoryAlerts: Number(summary.inventoryAlerts),
  };
}

/* ---------------------------------------------------------------------------
 * Feature 1 — Historical POS Data (Descriptive Analytics)
 *
 * Buckets the money received per day/week/month/quarter/year and reports
 * revenue and the number of money events per bucket.
 *
 * Two sources, one series: completed walk-in receipts (`sales_transactions`)
 * and custom-job payments (`order_payments`). Before 2026-10-21 the chart was
 * built from the receipts alone, so a branch earning most of its money on
 * custom jobs charted a fraction of its takings — with the summary's revenue
 * figures (which now count both) right beside it on the same screen.
 * ------------------------------------------------------------------------ */

/**
 * Month names for the `month` bucket's label.
 *
 * The label is what a reader picks in the comparison's Timeline dropdown, so it
 * is written for a person ("February 2026"), not as a sortable key. Ordering
 * never reads these strings: buckets are sorted by the first sale in them.
 */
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

/**
 * The bucket an instant belongs to, in the shop's zone.
 *
 * This replaces a `bucketKey` / `bucketLabel` pair whose bodies were identical for
 * all three buckets — the day key and the day label were the same string, and the
 * other two just delegated. Two names for one answer is how they drift, so there
 * is one function now.
 *
 * The calendar parts come from the shop's zone rather than `getUTC*`. That matters
 * most for `day`: bucketing a 07:00 Manila sale under the previous UTC date split
 * one business morning across two points on the chart.
 */
function bucketKey(value: string | Date, bucket: AnalyticsBucket, timeZone: string): string {
  const { year, month, day } = shopDateParts(value, timeZone);
  const paddedYear = String(year).padStart(4, '0');

  if (bucket === 'day') {
    return `${paddedYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  if (bucket === 'week') {
    return isoWeekKey(year, month, day);
  }
  if (bucket === 'month') {
    return `${MONTH_NAMES[month - 1]} ${paddedYear}`;
  }
  if (bucket === 'year') {
    return paddedYear;
  }
  return `${paddedYear} Q${Math.floor((month - 1) / 3) + 1}`;
}

/**
 * ISO-8601 week-year and week number for a calendar date.
 *
 * Takes the shop-local year/month/day rather than reading them off a `Date` with
 * `getUTC*`: the week a sale belongs to is a property of the local calendar date,
 * so the local date has to be the input. The arithmetic is the standard
 * "move to the Thursday of this week, then count from January 1".
 */
function isoWeekKey(year: number, month: number, day: number): string {
  const thursday = new Date(Date.UTC(year, month - 1, day));
  const weekday = thursday.getUTCDay() || 7;
  thursday.setUTCDate(thursday.getUTCDate() + 4 - weekday);
  const weekYear = thursday.getUTCFullYear();
  const yearStart = Date.UTC(weekYear, 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${String(weekYear).padStart(4, '0')} W${String(week).padStart(2, '0')}`;
}

/**
 * ⚠ **This is one of TWO implementations of revenue-by-day. The other is SQL.**
 *
 * `get_analytics_summary` (`supabase/schema-functions.sql`, last defined in
 * `20261021000100_analytics_revenue_order_payments.sql`) computes `salesByDay`
 * over the same rows, and the analytics page renders **both** on one screen: the
 * revenue tile comes from that function, the chart below it comes from this
 * function. Two implementations of one money figure, side by side.
 *
 * They agree today. Nothing in the unit suite can prove that — the SQL runs in
 * the database — so the agreement is held by the three rules below, and any change
 * to either side has to keep all three:
 *
 *   1. **Revenue is BOTH money sources.** Completed `sales_transactions.total`
 *      plus `order_payments.amount`. Counting only walk-in receipts is the bug the
 *      Boss reported: a ₱862.40 custom order with ₱200 recorded moved no figure.
 *   2. **`transactionCount` counts money events, not sales.** A custom-job payment
 *      is one event on the day it was received, so it increments the count — in
 *      both implementations. If one side counted only sales, a day's tooltip would
 *      disagree with the tile.
 *   3. **A day is a shop-local calendar day.** `created_at at time zone <the
 *      branch's zone>` in SQL; `bucketKey`/`shopDateParts` here. UTC days split a
 *      Manila morning shift across two points.
 *
 * ### Why the duplication was not removed
 *
 * The obvious fix is for this function to read `salesByDay` and re-bucket it,
 * leaving one implementation. It was deliberately not done, and the reason is
 * worth knowing before someone does it:
 *
 * the SQL is the **primary** implementation (it drives the tile) and has no unit
 * test at all, while this JavaScript is the only implementation the unit suite can
 * reach — the tests below pin both money sources and the payment's own day, which
 * is exactly the behaviour of a reported bug. Delegating to SQL would delete the
 * only tested implementation and leave the untested one, with the acceptance suite
 * asserting nothing beyond `typeof revenue === 'number'`.
 *
 * So the guard was kept and the duplication documented instead. If this is ever
 * consolidated, **the invariants above must be re-verified against a real
 * database in the same change** — otherwise the money semantics become
 * unchecked, which is a worse trade than the duplication.
 */
export async function getSalesTimeline(
  supabase: SupabaseClient,
  range: AnalyticsRange,
  bucket: AnalyticsBucket,
  branchId?: string | null,
): Promise<SalesTimeline> {
  const timeZone = await getShopTimeZone(supabase, branchId ?? undefined);
  const normalizedRange = normalizeRange(range, timeZone);
  /*
   * Two reads, one per money source, fetched together — the same pairing
   * `getInventoryForecast` uses for its demand and stock reads.
   *
   * **Receipts** (`sales_transactions`, status `completed`) and **custom-job
   * payments** (`order_payments`) are the two ways money enters this shop; the
   * summary's revenue counts both, so the timeline counts both, or the tile
   * and the chart it opens disagree. The payments read is branch-scoped
   * through the parent order — `order_payments` has no `branch_id` of its own
   * — the same rule the product-trends read uses for `transaction.branch_id`.
   *
   * Both are paged, because PostgREST caps an un-ranged read at 1,000 rows
   * **silently**. Left unbounded, a range with more than 1,000 rows of money
   * returned the first 1,000 and computed the series from them — a smaller
   * number, drawn as a chart, with no error to say part of the range was
   * missing. `id` breaks ties in the sort because offset paging needs a total
   * order: two rows can share a `created_at`, and a duplicate sort key lets a
   * page skip one row and repeat another.
   */
  const [transactions, orderPayments, refunds] = await Promise.all([
    fetchAllPages(async (start, end) => {
      const { data, error } = await applyBranch(
        supabase
          .from('sales_transactions')
          .select('total, created_at')
          .eq('status', 'completed')
          .gte('created_at', normalizedRange.from)
          .lte('created_at', normalizedRange.to)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true }),
        branchId,
      ).range(start, end);

      if (error) {
        throw new AppError(503, 'ANALYTICS_LOOKUP_FAILED', 'Sales timeline could not be generated.');
      }
      return data as TransactionRow[];
    }),
    fetchAllPages(async (start, end) => {
      const { data, error } = await applyBranch(
        supabase
          .from('order_payments')
          .select('amount, created_at, order:orders!inner(branch_id)')
          .gte('created_at', normalizedRange.from)
          .lte('created_at', normalizedRange.to)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true }),
        branchId,
        'order.branch_id',
      ).range(start, end);

      if (error) {
        throw new AppError(503, 'ANALYTICS_LOOKUP_FAILED', 'Sales timeline could not be generated.');
      }
      return data as OrderPaymentRow[];
    }),
    fetchAllPages(async (start, end) => {
      const { data, error } = await applyBranch(
        supabase.from('order_payment_refunds').select('amount, created_at, order:orders!inner(branch_id)')
          .gte('created_at', normalizedRange.from).lte('created_at', normalizedRange.to)
          .order('created_at', { ascending: true }).order('id', { ascending: true }),
        branchId,
        'order.branch_id',
      ).range(start, end);
      if (error) throw new AppError(503, 'ANALYTICS_LOOKUP_FAILED', 'Order refunds could not be loaded.');
      return data as OrderPaymentRow[];
    }),
  ]);

  const revenueByBucket = new Map<string, { revenue: number; transactionCount: number; firstDate: Date }>();
  for (const txn of transactions) {
    const date = new Date(txn.created_at);
    const key = bucketKey(date, bucket, timeZone);
    const current = revenueByBucket.get(key) ?? { revenue: 0, transactionCount: 0, firstDate: date };
    current.revenue += Number(txn.total);
    current.transactionCount += 1;
    if (date < current.firstDate) current.firstDate = date;
    revenueByBucket.set(key, current);
  }

  // Custom-job payments fold into the same buckets: a ₱200 payment is one money
  // event on the day it was received, exactly like a ₱200 walk-in sale. A
  // payment lands in the bucket of its own `created_at` — not its order's —
  // because the chart answers "what came in during these dates".
  for (const payment of orderPayments) {
    const date = new Date(payment.created_at);
    const key = bucketKey(date, bucket, timeZone);
    const current = revenueByBucket.get(key) ?? { revenue: 0, transactionCount: 0, firstDate: date };
    current.revenue += Number(payment.amount);
    current.transactionCount += 1;
    if (date < current.firstDate) current.firstDate = date;
    revenueByBucket.set(key, current);
  }

  // Refunds are negative money events on the day they are recorded, so the
  // period that made the original sale stays intact and the refund period shows
  // the cash leaving the business.
  for (const refund of refunds) {
    const date = new Date(refund.created_at);
    const key = bucketKey(date, bucket, timeZone);
    const current = revenueByBucket.get(key) ?? { revenue: 0, transactionCount: 0, firstDate: date };
    current.revenue -= Number(refund.amount);
    current.transactionCount += 1;
    if (date < current.firstDate) current.firstDate = date;
    revenueByBucket.set(key, current);
  }

  const sortedKeys = [...revenueByBucket.keys()].sort((a, b) => {
    const dateA = revenueByBucket.get(a)!.firstDate;
    const dateB = revenueByBucket.get(b)!.firstDate;
    return dateA.getTime() - dateB.getTime();
  });

  const buckets: SalesTimelineBucket[] = sortedKeys.map((key) => {
    const entry = revenueByBucket.get(key)!;
    return {
      label: bucketKey(entry.firstDate, bucket, timeZone),
      revenue: Math.round(entry.revenue * 100) / 100,
      transactionCount: entry.transactionCount,
    };
  });

  return { range, bucket, buckets };
}

/* ---------------------------------------------------------------------------
 * Feature 2 — Product Demand Trend Identification
 *
 * Joins sale line items to their parent transaction, groups by product name
 * and time bucket, returns per-bucket per-product quantities.
 *
 * Two sources, one series: walk-in line items (`sales_transaction_items`)
 * and custom-job line items (`order_items`). Before 2026-10-21 only the
 * walk-in half was read, so a branch earning most of its money on custom
 * jobs charted those products at zero — the trend line the shop most needed
 * to see was the one it could not.
 *
 * Quantities only, deliberately: an order line's price is a quoted job price,
 * not a till price, so money from the two sources does not add up. Units do.
 * ------------------------------------------------------------------------ */

export async function getProductTrends(
  supabase: SupabaseClient,
  range: AnalyticsRange,
  bucket: AnalyticsBucket,
  branchId?: string | null,
): Promise<ProductTrends> {
  const timeZone = await getShopTimeZone(supabase, branchId ?? undefined);
  const normalizedRange = normalizeRange(range, timeZone);
  // Scoped through the joined parent — `sales_transaction_items` has no
  // `branch_id` of its own. See `getSalesTimeline` for the full reasoning.
  //
  // Paged for the same reason: a range that sold more than 1,000 line items used
  // to be trended on its first 1,000, which understates demand for every product
  // outside that slice while still rendering a plausible chart. Ordered by `id`
  // for a total order — the join multiplies rows, so ties are likely here.
  //
  // The second read is the custom-job half: `order_items`, scoped through its
  // parent order the same way, and bucketed on the order's `created_at` — the
  // day the RPC committed the stock. Pending jobs remain demand because they
  // hold stock; cancelled jobs are excluded because cancellation returned it. No
  // archived filter either: archiving a finished job never released its stock
  // (`archiveOrder` deliberately does not), so the material it consumed still
  // has to appear in the trend — the same call `intake14` makes.
  const [items, orderItems] = await Promise.all([
    fetchAllPages(async (start, end) => {
      const { data, error } = await applyBranch(
        supabase
          .from('sales_transaction_items')
          .select('id, name, quantity, transaction:sales_transactions!inner(total, created_at)')
          .eq('transaction.status', 'completed')
          .gte('transaction.created_at', normalizedRange.from)
          .lte('transaction.created_at', normalizedRange.to)
          .order('id', { ascending: true }),
        branchId,
        'transaction.branch_id',
      ).range(start, end);

      if (error) {
        throw new AppError(503, 'ANALYTICS_LOOKUP_FAILED', 'Product trends could not be generated.');
      }
      return data as unknown as TransactionItemRow[];
    }),
    fetchAllPages(async (start, end) => {
      const { data, error } = await applyBranch(
        supabase
          .from('order_items')
          .select('id, name, quantity, order:orders!inner(created_at, branch_id)')
          .neq('order.status', 'Cancelled')
          .gte('order.created_at', normalizedRange.from)
          .lte('order.created_at', normalizedRange.to)
          .order('id', { ascending: true }),
        branchId,
        'order.branch_id',
      ).range(start, end);

      if (error) {
        throw new AppError(503, 'ANALYTICS_LOOKUP_FAILED', 'Product trends could not be generated.');
      }
      return data as unknown as OrderItemTrendRow[];
    }),
  ]);

  const bucketMap = new Map<string, { firstDate: Date; items: Map<string, number> }>();

  for (const item of items) {
    if (!item.transaction) continue;
    const date = new Date(item.transaction.created_at);
    const key = bucketKey(date, bucket, timeZone);
    let entry = bucketMap.get(key);
    if (!entry) {
      entry = { firstDate: date, items: new Map() };
      bucketMap.set(key, entry);
    }
    if (date < entry.firstDate) entry.firstDate = date;
    entry.items.set(item.name, (entry.items.get(item.name) ?? 0) + Number(item.quantity));
  }

  // Custom-job lines fold into the same per-bucket quantity map, by the same
  // product name — a jersey sold at the till and a jersey cut for a job are
  // one product's demand. The bucket is the parent order's `created_at`: the
  // day the job was taken and its stock committed.
  for (const item of orderItems) {
    if (!item.order) continue;
    const date = new Date(item.order.created_at);
    const key = bucketKey(date, bucket, timeZone);
    let entry = bucketMap.get(key);
    if (!entry) {
      entry = { firstDate: date, items: new Map() };
      bucketMap.set(key, entry);
    }
    if (date < entry.firstDate) entry.firstDate = date;
    entry.items.set(item.name, (entry.items.get(item.name) ?? 0) + Number(item.quantity));
  }

  const sortedKeys = [...bucketMap.keys()].sort((a, b) => {
    const dateA = bucketMap.get(a)!.firstDate;
    const dateB = bucketMap.get(b)!.firstDate;
    return dateA.getTime() - dateB.getTime();
  });

  const resultBuckets: ProductTrendBucket[] = sortedKeys.map((key) => {
    const entry = bucketMap.get(key)!;
    return {
      label: bucketKey(entry.firstDate, bucket, timeZone),
      items: [...entry.items.entries()]
        .map(([name, quantity]) => ({ name, quantity: Number(quantity) }))
        .sort((a, b) => b.quantity - a.quantity),
    };
  });

  return { range, bucket, buckets: resultBuckets };
}

/* ---------------------------------------------------------------------------
 * Feature 3 — Inventory Requirement Forecasting (Predictive Analytics)
 *
 * Projects demand per inventory item over a configurable horizon and recommends
 * reorder quantities.
 *
 * ### The projection is a linear regression, and that is the paper's choice
 *
 * §1.3: "the amount sold for a particular time period, for weeks, months,
 * quarters, etc., is the x (independent) variable, and the amount sold for the
 * garment or material is the y (dependent) variable… thanks to the identification
 * of the trend line through the numbers from the past sales." §3.4 repeats it: "a
 * regression analysis algorithm implemented in the system." The RRL uses the same
 * word to say what makes this system different from the studies it sits beside.
 *
 * ### Why it stopped being a moving average
 *
 * The previous implementation divided total quantity by the range and multiplied
 * by the horizon — a flat rate scaled forward. That answers "what did we sell per
 * day recently", and it cannot tell a growing item from a dying one: a line rising
 * from 2 to 20 and one falling from 20 to 2 have the same mean and so produced the
 * same reorder number. The study's claim is specifically about the *trend*, which
 * is the part a mean discards.
 *
 * ### Fit quality, reported rather than guessed
 *
 * Each item also carries R² — how much of the per-period movement the line
 * explains — and a thin-history flag. They are the honest replacement for the
 * "forecast confidence" the old panel showed, which was a distance from the
 * recent average wearing a statistical name. Both come from the same fit that
 * produces the projection: no second model, no invented number. `r2` is `null`
 * when the history has no variance to explain, and a thin flag says the line
 * rests on fewer periods than the fit considers a sample.
 * ------------------------------------------------------------------------ */

/**
 * The width of one historical period, in days.
 *
 * §1.3 names "weeks, months, quarters, etc." as the granularity of the independent
 * variable. A week is the default because it is the finest period that still
 * smooths this shop's day-to-day noise — a Tuesday with one walk-in sitting
 * beside a Saturday with twenty.
 */
export const FORECAST_PERIOD_DAYS = 7;

/**
 * The fewest periods a line is fitted over.
 *
 * Two points always define a line, and a line through two noisy weeks is a
 * confident answer built on almost nothing: one busy week reads as "growing fast".
 * Three is the smallest sample in which a single outlier cannot be the trend.
 */
export const MIN_FORECAST_PERIODS = 3;

/**
 * Least-squares fit of `y = slope · x + intercept` over `x = 0 … n-1`.
 *
 * `values` holds one entry per historical period, so `x` is the period index — the
 * paper's independent variable — and `y` is the quantity sold in that period, its
 * dependent variable.
 *
 * A sample with no spread (every period identical) has no variance to divide by; a
 * flat line at the mean is returned instead of `NaN`, because one `NaN` here would
 * propagate silently through every figure computed from it.
 *
 * The two sums of squares ride along so the caller can report R² without a second
 * pass: `ssRes` is what the line leaves unexplained, `ssTot` is what there was to
 * explain. A flat series has `ssTot = 0` and therefore no meaningful R² — the
 * caller reports `null`, never 1 or 0, because neither is true.
 */
export function fitLinearTrend(values: readonly number[]): {
  slope: number;
  intercept: number;
  ssRes: number;
  ssTot: number;
} {
  const count = values.length;
  const meanX = (count - 1) / 2;
  const meanY = values.reduce((sum, value) => sum + value, 0) / count;

  let covariance = 0;
  let variance = 0;
  let ssTot = 0;
  for (let x = 0; x < count; x += 1) {
    const dx = x - meanX;
    const dy = (values[x] ?? 0) - meanY;
    covariance += dx * dy;
    variance += dx * dx;
    ssTot += dy * dy;
  }

  if (variance === 0) return { slope: 0, intercept: meanY, ssRes: 0, ssTot };

  const slope = covariance / variance;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  for (let x = 0; x < count; x += 1) {
    const residual = (values[x] ?? 0) - (slope * x + intercept);
    ssRes += residual * residual;
  }

  return { slope, intercept, ssRes, ssTot };
}

/**
 * Total demand the fitted line predicts across the next `periods` periods.
 *
 * `startPeriod` is the index of the first period *after* the observed ones, so a
 * four-period history projecting forward evaluates at `x = 4, 5, 6…` — the line is
 * continued, not re-fitted onto the future.
 *
 * Each period is floored at zero. A steeply falling item would otherwise
 * contribute a negative requirement, quietly cancelling out an item that is
 * growing.
 *
 * A fractional tail is carried as a fraction rather than rounded up: the horizon
 * is expressed in days and rarely lands exactly on a period boundary, so 4.3
 * periods contributes 0.3 of the fifth rather than a whole one.
 */
export function projectDemand(
  line: { slope: number; intercept: number },
  startPeriod: number,
  periods: number,
): number {
  const wholePeriods = Math.floor(periods);
  let total = 0;

  for (let offset = 0; offset < wholePeriods; offset += 1) {
    total += Math.max(0, line.slope * (startPeriod + offset) + line.intercept);
  }

  const remainder = periods - wholePeriods;
  if (remainder > 0) {
    total += Math.max(0, line.slope * (startPeriod + wholePeriods) + line.intercept) * remainder;
  }

  return total;
}

/**
 * Which historical period a sale falls in.
 *
 * Clamped rather than discarded. The query already bounds the rows to the range,
 * so an index outside `0 … periodCount-1` can only be a rounding artefact at an
 * edge — and dropping such a sale would understate that item's demand.
 */
export function periodIndexFor(
  createdAt: string | undefined,
  from: Date,
  periodDays: number,
  periodCount: number,
): number {
  if (!createdAt) return 0;
  const at = new Date(createdAt).getTime();
  if (!Number.isFinite(at)) return 0;
  const index = Math.floor((at - from.getTime()) / 86_400_000 / periodDays);
  return Math.min(periodCount - 1, Math.max(0, index));
}

export async function getInventoryForecast(
  supabase: SupabaseClient,
  range: AnalyticsRange,
  horizonDays: number,
  branchId?: string | null,
): Promise<InventoryForecast> {
  const timeZone = await getShopTimeZone(supabase, branchId ?? undefined);
  const normalizedRange = normalizeRange(range, timeZone);

  const from = new Date(normalizedRange.from);
  const to = new Date(normalizedRange.to);
  const rangeSpanDays = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000));

  /*
   * The historical periods the line is fitted over.
   *
   * `periodDays` is derived from the count rather than fixed at 7, so the periods
   * tile the range exactly: a 30-day range is four 7.5-day periods, and its last
   * day is inside a period instead of in a ragged remainder no period claims.
   */
  const periodCount = Math.max(
    MIN_FORECAST_PERIODS,
    Math.floor(rangeSpanDays / FORECAST_PERIOD_DAYS),
  );
  const periodDays = rangeSpanDays / periodCount;
  const horizonPeriods = horizonDays / periodDays;

  /*
   * The demand read is of BOTH sources, for the reason given on
   * `getProductTrends`: a shop's biggest material consumer is its custom work,
   * and a forecast fitted on walk-in sales alone under-recommends stock for
   * exactly the items the shop runs out of. Each read is paged, for the reason
   * given on `getSalesTimeline` — and here the failure is worse than a smaller
   * total. The forecast is a regression fitted to the per-period demand series;
   * if the history is truncated at 1,000 rows, the last periods read as *zero
   * demand* and the fitted line slopes down. A growing item then forecasts less
   * than it sold, and the reorder recommendation is short.
   *
   * The custom-job read is scoped through its parent order and bucketed on the
   * order's `created_at` — the day its stock was committed. Same rules as the
   * trends: exclude cancelled jobs (their reserved stock was returned), but no
   * archived filter (archiving never released stock).
   *
   * The inventory read is bounded too, though it is small today: it has no
   * filter of its own, so it is the read most likely to cross 1,000 rows as
   * lines are added, and it would do so silently.
   */
  const [items, orderItems, inventoryItems] = await Promise.all([
    // Demand comes from the branch's own completed sales; stock on hand from the
    // branch's own inventory. Leaving either unscoped would forecast one shop's
    // demand against the other shop's stock — a recommendation that is wrong twice.
    fetchAllPages(async (start, end) => {
      const { data, error } = await applyBranch(
        supabase
          .from('sales_transaction_items')
          .select(
            'id, inventory_item_id, name, quantity, unit_price, transaction:sales_transactions!inner(created_at)',
          )
          .eq('transaction.status', 'completed')
          .gte('transaction.created_at', normalizedRange.from)
          .lte('transaction.created_at', normalizedRange.to)
          // `id` last, as a total order for the offset paging.
          .order('id', { ascending: true }),
        branchId,
        'transaction.branch_id',
      ).range(start, end);

      if (error) {
        throw new AppError(503, 'ANALYTICS_LOOKUP_FAILED', 'Inventory forecast could not be generated.');
      }
      return data as unknown as ForecastItemRow[];
    }),
    fetchAllPages(async (start, end) => {
      const { data, error } = await applyBranch(
        supabase
          .from('order_items')
          .select(
            'id, inventory_item_id, name, quantity, unit_price, order:orders!inner(created_at, branch_id)',
          )
          .neq('order.status', 'Cancelled')
          .gte('order.created_at', normalizedRange.from)
          .lte('order.created_at', normalizedRange.to)
          // `id` last, as a total order for the offset paging.
          .order('id', { ascending: true }),
        branchId,
        'order.branch_id',
      ).range(start, end);

      if (error) {
        throw new AppError(503, 'ANALYTICS_LOOKUP_FAILED', 'Inventory forecast could not be generated.');
      }
      return data as unknown as OrderItemDemandRow[];
    }),
    fetchAllPages(async (start, end) => {
      const { data, error } = await applyBranch(
        supabase
          .from('inventory_items')
          .select('id, name, sku, stock, reorder_level, price')
          .order('id', { ascending: true }),
        branchId,
      ).range(start, end);

      if (error) {
        throw new AppError(503, 'ANALYTICS_LOOKUP_FAILED', 'Inventory forecast could not be generated.');
      }
      return data as InventoryItemRow[];
    }),
  ]);

  // Aggregate quantity sold per inventory_item_id, kept **per period** — the
  // per-period series is what the regression is fitted to, so collapsing it to a
  // total here would throw away the trend the projection exists to measure.
  const demandByItemId = new Map<string, {
    name: string;
    unitPrice: number;
    periodTotals: number[];
    totalQuantity: number;
  }>();
  for (const item of items) {
    if (!item.inventory_item_id) continue;
    let existing = demandByItemId.get(item.inventory_item_id);
    if (!existing) {
      existing = {
        name: item.name,
        unitPrice: Number(item.unit_price),
        periodTotals: new Array<number>(periodCount).fill(0),
        totalQuantity: 0,
      };
      demandByItemId.set(item.inventory_item_id, existing);
    }
    const quantity = Number(item.quantity);
    const period = periodIndexFor(item.transaction?.created_at, from, periodDays, periodCount);
    existing.periodTotals[period] = (existing.periodTotals[period] ?? 0) + quantity;
    existing.totalQuantity += quantity;
  }

  // The custom-job half of demand, folded into the same per-item series. Two
  // deliberate rules, both mirroring the trends reader:
  //
  // * A row with no `inventory_item_id` is skipped — a line the staff renamed
  //   without linking stock cannot be attributed to any inventory row, and
  //   guessing would put demand on the wrong item's trend line.
  // * The period is the parent order's `created_at` — the day the RPC
  //   committed the stock — so a job's material lands in the period it was
  //   booked in, the same day `intake14` counts it as demand.
  //
  // `name` keeps the first value seen: walk-in sales are aggregated first, and
  // for a linked item the two names agree anyway. A renamed custom line
  // therefore never relabels the inventory item on the forecast's table.
  for (const item of orderItems) {
    if (!item.inventory_item_id) continue;
    const quantity = Number(item.quantity);
    const period = periodIndexFor(item.order?.created_at, from, periodDays, periodCount);
    let existing = demandByItemId.get(item.inventory_item_id);
    if (!existing) {
      existing = {
        name: item.name,
        unitPrice: Number(item.unit_price),
        periodTotals: new Array<number>(periodCount).fill(0),
        totalQuantity: 0,
      };
      demandByItemId.set(item.inventory_item_id, existing);
    }
    existing.periodTotals[period] = (existing.periodTotals[period] ?? 0) + quantity;
    existing.totalQuantity += quantity;
  }

  const forecastItems: InventoryForecastItem[] = inventoryItems.map((inv) => {
    const demand = demandByItemId.get(inv.id);

    // The observed rate, unchanged in meaning: what this item actually sold per
    // day over the range. It sits beside the forecast on screen, and the two are
    // different numbers on purpose — comparing them is how a manager sees whether
    // an item is accelerating or fading.
    const avgDailyDemand = demand ? demand.totalQuantity / rangeSpanDays : 0;

    // The projection: the trend line fitted to the per-period series, evaluated
    // across the horizon. An item with no sales history fits a flat line at zero
    // and forecasts nothing, rather than borrowing another item's rate.
    const periodTotals = demand?.periodTotals ?? new Array<number>(periodCount).fill(0);
    const trend = fitLinearTrend(periodTotals);
    const forecastDemand = Math.round(
      projectDemand(trend, periodCount, horizonPeriods),
    );

    /*
     * Fit quality, reported per item so the panel can say which lines to trust.
     *
     * R² is `1 - ssRes/ssTot`, rounded to two places. A series with no variance
     * (`ssTot === 0` — every period identical, including all zeros) has no
     * meaningful R², so it is `null` rather than a fabricated 1 or 0: both would
     * be claims about a line that is simply the data.
     *
     * `thinHistory` counts periods that actually sold. `MIN_FORECAST_PERIODS` is
     * the same threshold the fit treats as its smallest honest sample, so the
     * flag means exactly "this line was fitted on fewer periods than the fit
     * itself considers enough".
     */
    const r2 = trend.ssTot === 0 ? null : Math.round((1 - trend.ssRes / trend.ssTot) * 100) / 100;
    const thinHistory = periodTotals.filter((total) => total > 0).length < MIN_FORECAST_PERIODS;

    const currentStock = Number(inv.stock);
    const reorderLevel = Number(inv.reorder_level);
    const unitPrice = Number(inv.price);

    const recommendedReorder = Math.max(0, reorderLevel + forecastDemand - currentStock);

    let status: InventoryForecastItem['status'] = 'healthy';
    if (currentStock <= reorderLevel) {
      status = 'critical';
    } else if (currentStock <= forecastDemand) {
      status = 'warning';
    }

    return {
      name: inv.name,
      sku: inv.sku,
      currentStock,
      reorderLevel,
      avgDailyDemand: Math.round(avgDailyDemand * 100) / 100,
      forecastDemand,
      recommendedReorder,
      unitPrice,
      status,
      r2,
      thinHistory,
    };
  });

  // Sort by status priority (critical first), then by recommended reorder descending
  const statusOrder = { critical: 0, warning: 1, healthy: 2 };
  forecastItems.sort((a, b) => {
    if (statusOrder[a.status] !== statusOrder[b.status]) {
      return statusOrder[a.status] - statusOrder[b.status];
    }
    return b.recommendedReorder - a.recommendedReorder;
  });

  return { range, horizonDays, items: forecastItems };
}
