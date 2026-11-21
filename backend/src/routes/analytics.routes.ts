import { Router } from 'express';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission, requireHeadOffice } from '../middleware/authorize.js';
import {
  analyticsYearToDate,
  getAnalyticsSummary,
  getInventoryForecast,
  getProductTrends,
  getSalesTimeline,
  type AnalyticsBucket,
  type AnalyticsRange,
} from '../modules/analytics/analytics.service.js';
import {
  generateInsightReport,
  type InsightContext,
} from '../modules/analytics/insight.service.js';
import {
  deleteInsightReport,
  listInsightHistory,
  saveInsightReport,
} from '../modules/analytics/insightHistory.service.js';import { AppError } from '../shared/errors.js';
import {
  ALL_BRANCHES,
  resolveBranchScope,
  type BranchScope,
} from '../shared/branchScope.js';
import { sendSuccess } from '../shared/apiResponse.js';
import { getShopTimeZone } from '../shared/shopClock.js';

export const analyticsRouter = Router();

/**
 * The head-office branch selector — **the one place in this backend a branch may be
 * read from the client.**
 *
 * It is safe here and nowhere else because:
 *
 *   1. It is **read-only.** No write path consults it; writes take their branch from
 *      `getCallerBranch` and give head office the same 403 a staff member gets.
 *   2. It is **gated by permission.** `resolveBranchScope` refuses any
 *      account without `canViewAllBranches` with a 403, so the parameter is
 *      reachable by exactly the accounts the plan intends.
 *   3. It is **analytics-only.** Only this router reads it.
 *
 * `scripts/check-branch-source.mjs` fails the build if a branch is read from a
 * client-controlled source anywhere else in `src/routes` or `src/modules`. Because
 * this is a deliberate exception, the gate carries an explicit `ALLOWED` entry
 * naming this file and the line below, with a written reason — so widening it
 * further is a visible edit to a security gate rather than a quiet new read.
 */
const branchQuerySchema = z.object({
  branch: z.string().min(1).max(100).optional(),
});

/**
 * Resolve `?branch=` against the caller's permissions into an effective branch.
 *
 * Called by every analytics handler so the rule lives in one place. A `?branch=`
 * the caller may not have is a 403, thrown here, before any query runs.
 */
function effectiveBranch(request: {
  auth?: { profile: { canViewAllBranches: boolean; branchId: string | null } };
  query: Record<string, unknown>;
}): BranchScope {
  const parsed = branchQuerySchema.safeParse(request.query);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_ANALYTICS_QUERY', 'The branch filter is not valid.');
  }
  return resolveBranchScope({
    canViewAllBranches: request.auth?.profile.canViewAllBranches === true,
    ownBranchId: request.auth?.profile.branchId ?? null,
    requestedBranchId: parsed.data.branch,
  });
}

const overviewQuerySchema = z.object({
  from: z.string().date().optional(),
  to: z.string().date().optional(),
}).refine(({ from, to }) => Boolean(from) === Boolean(to));

async function overviewRange(
  supabase: ReturnType<typeof getSupabase>,
  query: z.infer<typeof overviewQuerySchema>,
  branchId: string | null,
): Promise<AnalyticsRange> {
  if (query.from && query.to) return { from: query.from, to: query.to };
  return analyticsYearToDate(await getShopTimeZone(supabase, branchId ?? undefined));
}

const bucketQuerySchema = z.object({
  from: z.string().date(),
  to: z.string().date(),
  bucket: z.enum(['day', 'week', 'month', 'quarter', 'year']).default('day'),
});

const forecastQuerySchema = z.object({
  from: z.string().date(),
  to: z.string().date(),
  horizonDays: z.coerce.number().int().min(1).max(365).default(30),
});

/**
 * The body of an insight request.
 *
 * ### Why the body is a discriminated union, not a loose object
 *
 * This schema is the **outer edge of the B3 data rule** (see
 * `insight.service.ts`): whatever it accepts is what may be sent to Gemini. A
 * permissive shape — `z.record(z.unknown())`, or a `context` object with free
 * keys — would let any caller push arbitrary data through to a third party,
 * including a customer name, and it would type-check. Declaring each feature's
 * figures explicitly means the set of things that can leave the system is
 * readable here, in one place, and enforced before the service is reached.
 *
 * The union mirrors `InsightContext` exactly. The `satisfies` check below keeps
 * the two from drifting: if the service's type gains a field, this stops
 * compiling rather than silently rejecting a request the frontend is entitled to
 * send.
 *
 * Deliberately **no `branch` field**. The branch is resolved server-side by
 * `effectiveBranch()` from the caller's session — the same rule every other
 * analytics route follows, and the one `check-branch-source.mjs` enforces.
 */
const insightBodySchema = z.discriminatedUnion('feature', [
  z.object({
    feature: z.literal('sales'),
    totalA: z.number(),
    totalB: z.number(),
    growth: z.number(),
    selectionA: z.string().min(1).max(120),
    selectionB: z.string().min(1).max(120),
  }),
  z.object({
    feature: z.literal('trend'),
    // Trend figures — see the trend variant of `InsightContext` for why the
    // percents and the mover names are nullable (a null is the honest "this
    // figure does not exist"; a 0 would be read as a measured value).
    period: z.enum(['weekly', 'monthly', 'yearly']),
    latestSegment: z.string().min(1).max(200),
    latestUnits: z.number(),
    changeVsPrevious: z.number().nullable(),
    productsTracked: z.number(),
    leadingProduct: z.string().min(1).max(200),
    leadingUnits: z.number(),
    biggestRiser: z.string().min(1).max(200).nullable(),
    biggestRiserPercent: z.number().nullable(),
    biggestFaller: z.string().min(1).max(200).nullable(),
    biggestFallerPercent: z.number().nullable(),
  }),
  z.object({
    feature: z.literal('forecast'),
    // Forecast figures — see the forecast variant of `InsightContext` for why
    // the report carries item names and a soonest stock-out. The stock-out is
    // nullable (null = no item has computable cover, never a fabricated date),
    // and topReorderItems is capped at five by the schema, not by convention.
    horizonDays: z.number().int().min(1).max(365),
    windowLabel: z.string().min(1).max(120),
    totalForecastDemand: z.number(),
    unitsToReorder: z.number(),
    itemsToReorder: z.number(),
    soonestStockout: z
      .object({ name: z.string().min(1).max(200), date: z.string().min(1).max(40) })
      .nullable(),
    topReorderItems: z
      .array(
        z.object({
          name: z.string().min(1).max(200),
          status: z.enum(['critical', 'warning', 'healthy']),
          qty: z.number(),
        }),
      )
      .max(5),
  }),
]);

/**
 * Compile-time proof that the accepted body and the service's input are the same
 * set of fields. If one changes without the other, this line is the error.
 *
 * ⚠ And the OTHER direction, because one direction alone has a hole: the check
 * above asks "is the schema no WIDER than the contract", and a NARROWER schema
 * passes it — `number` extends `number | null`. Proven live on 2026-10-13: the
 * trend context's percents are nullable ("no baseline to divide by"), and a
 * schema written without `.nullable()` satisfied the check above while the
 * route would have REJECTED every null payload the frontend is entitled to
 * send. The reverse line closes that: it asks "is the contract no wider than
 * the schema", so neither side can drift stricter than the other.
 */
const _insightBodyMatchesContext: z.infer<typeof insightBodySchema> extends InsightContext
  ? true
  : never = true;
const _contextMatchesInsightBody: InsightContext extends z.infer<typeof insightBodySchema>
  ? true
  : never = true;
void _insightBodyMatchesContext;
void _contextMatchesInsightBody;

function getSupabase() {
  const supabase = getSupabaseAdminClient();
  if (!supabase) throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  return supabase;
}

analyticsRouter.get('/summary', authenticate, requirePermission('analytics.read'), async (request, response) => {
  const parsed = overviewQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new AppError(400, 'INVALID_ANALYTICS_QUERY', 'Both from and to dates are required.');
  const branch = effectiveBranch(request);
  const supabase = getSupabase();
  const range = await overviewRange(supabase, parsed.data, branch.branchId);
  response.set('Cache-Control', 'private, no-store');
  sendSuccess(response, await getAnalyticsSummary(supabase, range, branch.branchId));
});

analyticsRouter.get('/sales-timeline', authenticate, requirePermission('analytics.read'), async (request, response) => {
  const parsed = bucketQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new AppError(400, 'INVALID_ANALYTICS_QUERY', 'Both from and to dates are required. Bucket must be day, week, month, quarter, or year.');
  const branch = effectiveBranch(request);
  sendSuccess(response, await getSalesTimeline(getSupabase(), parsed.data, parsed.data.bucket as AnalyticsBucket, branch.branchId));
});

analyticsRouter.get('/product-trends', authenticate, requirePermission('analytics.read'), async (request, response) => {
  const parsed = bucketQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new AppError(400, 'INVALID_ANALYTICS_QUERY', 'Both from and to dates are required. Bucket must be day, week, month, quarter, or year.');
  const branch = effectiveBranch(request);
  sendSuccess(response, await getProductTrends(getSupabase(), parsed.data, parsed.data.bucket as AnalyticsBucket, branch.branchId));
});

analyticsRouter.get('/inventory-forecast', authenticate, requirePermission('analytics.read'), async (request, response) => {
  const parsed = forecastQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new AppError(400, 'INVALID_ANALYTICS_QUERY', 'Both from and to dates are required. horizonDays must be between 1 and 365.');
  const branch = effectiveBranch(request);
  sendSuccess(response, await getInventoryForecast(getSupabase(), parsed.data, parsed.data.horizonDays, branch.branchId));
});

/**
 * The branch comparison the owner actually asked for: Balayan vs Nasugbu over one
 * period, side by side.
 *
 * ### Why one endpoint rather than three client-side calls
 *
 * The obvious build is for the page to call `/analytics/summary` once per branch and
 * line them up. That repeats the date-range widening three times, produces three
 * `salesByDay` series that have to be aligned by the client, and — the part that
 * decides it — **lets the client decide which branches to compare.** The endpoint
 * below reads the branch list from the database instead, so the set being compared
 * is not something a request can influence beyond the period.
 *
 * It returns `salesByDay`, `revenue`, `orderCount` and `topItems` per branch plus a
 * combined total, which is the shape the comparison table and the stacked chart both
 * need. The per-branch numbers are produced by the *same* `getAnalyticsSummary` the
 * single-branch view uses, so a branch's total cannot disagree between the two
 * screens — the failure mode a second aggregation would introduce.
 */
analyticsRouter.get('/branch-comparison', authenticate, requireHeadOffice, async (request, response) => {
  const parsed = overviewQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new AppError(400, 'INVALID_ANALYTICS_QUERY', 'Both from and to dates are required.');
  const supabase = getSupabase();
  const range = await overviewRange(supabase, parsed.data, null);

  // The comparison is a head-office screen by definition, so `requireHeadOffice`
  // above already guarantees the caller may cross branches — there is no `?branch=`
  // to resolve here, and the caller's own branch is deliberately *not* privileged
  // over the other one.
  const { data, error } = await supabase
    .from('branches')
    .select('id, code, name')
    .eq('is_active', true)
    .order('code', { ascending: true });
  if (error) throw new AppError(503, 'BRANCHES_LOOKUP_FAILED', 'Branches could not be loaded.');

  const branches = (data ?? []) as Array<{ id: string; code: string; name: string }>;

  const perBranch = await Promise.all(
    branches.map(async (branch) => {
      const summary = await getAnalyticsSummary(supabase, range, String(branch.id));
      return {
        branchId: String(branch.id),
        code: String(branch.code),
        name: String(branch.name),
        revenue: summary.revenue,
        transactionCount: summary.transactionCount,
        orderCount: summary.orderCount,
        averageTransactionValue: summary.averageTransactionValue,
        salesByDay: summary.salesByDay,
        topItems: summary.topItems,
      };
    }),
  );

  // The combined figure is its own call — not the sum of the per-branch results —
  // so a branch added or deactivated mid-request cannot make "the total" disagree
  // with "all branches" on the single-branch view. It is the same read either way.
  const combined = await getAnalyticsSummary(supabase, range, null);

  response.set('Cache-Control', 'private, no-store');
  sendSuccess(response, {
    range,
    branches: perBranch,
    combined: {
      revenue: combined.revenue,
      transactionCount: combined.transactionCount,
      orderCount: combined.orderCount,
      averageTransactionValue: combined.averageTransactionValue,
      salesByDay: combined.salesByDay,
      topItems: combined.topItems,
    },
  });
});

/** Re-exported so the selector's vocabulary lives in one place. */
export { ALL_BRANCHES };

/**
 * The AI insight report — a POST, on request only.
 *
 * ### Why this is a request and not a background job
 *
 * The paper's Requirement 1.4 asks for an "option to generate" AI insights, and
 * §3.4 says the system "will only call the API" when users "take specific
 * actions". A POST driven by a button press is that sentence made literal. The
 * screen previously carried a checkbox that armed unattended generation; it was
 * removed (this branch, Phase A) precisely because it was the opposite —
 * and because, being driven by a recomputing effect, it could call the API an
 * unbounded number of times per session.
 *
 * ### What it does and does not do
 *
 * It does **not** read data. The figures arrive in the body because the browser
 * already holds them — they are the same totals the analytics sections have
 * been displaying. Asking the server to recompute them would mean a second
 * aggregation that could disagree with the screen the manager is looking at.
 *
 * What the body *cannot* influence is the **branch**. `effectiveBranch()` below
 * resolves it from the caller's session and the same `?branch=` rule every other
 * analytics route uses, so a staff account cannot cause another shop's figures to
 * be interpreted — or, more precisely, cannot cause the *service* to be reached
 * with a scope it may not have. (The figures themselves are the caller's to
 * send; the AI is not a data source and returns no rows from any branch.)
 *
 * ### The one write
 *
 * The generated report is stored in `insight_reports` before it is returned —
 * this endpoint is the only writer of that table, and the row is stamped with
 * the branch the request is ABOUT (`null` for the combined view, stored as null
 * rather than guessed) and the account that pressed the button. The history
 * the panel shows and the history the "View History" page pages through are
 * the same rows, so they cannot disagree; and a failed save fails the request,
 * because a report that exists only in this one response would vanish from the
 * history the moment the reader reloads — the localStorage bug this table
 * replaced, one layer down.
 *
 * ### Failure modes, and why they are distinct
 *
 *   - `400 INVALID_ANALYTICS_QUERY` — the body does not match a known feature.
 *   - `503 AI_NOT_CONFIGURED`     — no `GEMINI_API_KEY` in this environment.
 *   - `503 AI_SERVICE_UNAVAILABLE`— the whole model chain was out of quota.
 *   - `502 AI_RESPONSE_INVALID`   — the model answered, but not usably.
 *   - `503 INSIGHT_HISTORY_WRITE_FAILED` — the report was generated but could
 *     not be stored, so it is not returned either. Nothing is cached in the
 *     browser to paper over it.
 *
 * The 5xx codes are deliberate: nothing was written, but the caller cannot fix
 * any of them by changing the request, and the frontend shows "temporarily
 * unavailable" rather than a validation message that would blame the user.
 */
const insightFeatureSchema = z.enum(['sales', 'trend', 'forecast']);

const insightHistoryQuerySchema = z.object({
  feature: insightFeatureSchema,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  /*
   * Capped rather than unbounded: the term becomes part of a query expression,
   * and a caller has no reason to send a book. An empty or whitespace-only term
   * is dropped by the service, so `?search=` means "no search" rather than
   * "match nothing".
   */
  search: z.string().trim().max(200).optional(),
});

analyticsRouter.post('/insights', authenticate, requirePermission('analytics.read'), async (request, response) => {
  const parsed = insightBodySchema.safeParse(request.body);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_ANALYTICS_QUERY', 'The insight request is not valid.');
  }

  // Resolved on the server from the session. Reading a branch from the body
  // would be the exact defect `scripts/check-branch-source.mjs` exists to catch.
  const branch = effectiveBranch(request);
  const report = await generateInsightReport(parsed.data);

  /*
   * The actor. `authenticate` has already refused a request without one, so
   * this guard names an unreachable state rather than covering a real path —
   * but `request.auth` is optional in the Express type, and inserting an empty
   * string into a uuid column would fail as an opaque database error instead
   * of the sentence it deserves.
   */
  const createdBy = request.auth?.profile.id;
  if (!createdBy) {
    throw new AppError(403, 'PROFILE_NOT_PROVISIONED', 'The authenticated user has not been provisioned.');
  }

  sendSuccess(
    response,
    await saveInsightReport(getSupabase(), {
      feature: parsed.data.feature,
      report,
      branchScope: branch.branchId,
      createdBy,
    }),
  );
});

/**
 * The insight history for one section — the table behind "View History".
 *
 * ### The same branch answer as every other analytics read
 *
 * `effectiveBranch` resolves the scope from the session and the head-office
 * `?branch=` selector, exactly as the summary, timeline, trends and forecast
 * endpoints do, and the service applies it as an equality predicate. There is
 * deliberately no "every branch" mode here: the page sits under the same
 * layout as the section it belongs to, with the same selector, and a reader
 * who switched to Balayan's numbers sees Balayan's history. The combined
 * (`?branch=all`) view shows the reports generated in the combined view —
 * `branch_id is null` — which is the honest set, not a silent widening.
 */
analyticsRouter.get('/insights', authenticate, requirePermission('analytics.read'), async (request, response) => {
  const parsed = insightHistoryQuerySchema.safeParse(request.query);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_ANALYTICS_QUERY', 'The insight history query is not valid.');
  }

  // Resolved on the server from the session — the same sanctioned read every
  // analytics route uses, never a branch off the query string.
  const branch = effectiveBranch(request);

  sendSuccess(
    response,
    await listInsightHistory(getSupabase(), {
      feature: parsed.data.feature,
      page: parsed.data.page,
      pageSize: parsed.data.pageSize,
      branchScope: branch.branchId,
      search: parsed.data.search,
    }),
  );
});

/**
 * Delete ONE saved report — the history table's delete button, per row.
 *
 * ### Why there is no bulk or "delete all" route
 *
 * The panel's "Clear Insights" clears the report text on screen and keeps the
 * records; that is a local act, so it has no endpoint. Removing records is a
 * deliberate act on named rows, done from the history table — and the house
 * pattern for that (inventory, customers, designs, users) is one DELETE per
 * row, with the page looping the ids it ticked. A bulk route would be a second
 * way to do one thing; a "delete everything in scope" route, which this
 * endpoint used to be, made one careless press erase the whole history.
 *
 * The branch rides inside the service's predicate, so another branch's id
 * matches nothing and answers the 404 a missing id gets.
 */
analyticsRouter.delete('/insights/:id', authenticate, requirePermission('analytics.read'), async (request, response) => {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_ANALYTICS_QUERY', 'The insight report id is not valid.');
  }

  const branch = effectiveBranch(request);

  await deleteInsightReport(getSupabase(), { id: parsed.data.id, branchScope: branch.branchId });
  sendSuccess(response, { deleted: true });
});
