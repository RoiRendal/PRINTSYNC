import type { SupabaseClient } from '@supabase/supabase-js';
// ⚠ Only TYPE imports from `@printsync/shared-types` — never a value import.
// The package is a type-only dependency: the backend declares no runtime
// dependency on it and does not resolve it, so importing a value compiles under
// `tsx` (which honours tsconfig paths) and then fails from `dist` at runtime.
import type {
  DeleteInsightReportParams,
  InsightFeature,
  InsightHistoryRecord,
  InsightReport,
  ListInsightHistoryParams,
  ListInsightHistoryResult,
} from '@printsync/shared-types';
import { AppError } from '../../shared/errors.js';
import { containsPattern } from '../../shared/likePattern.js';

/*
 * The insight history's storage layer: one table, three operations.
 *
 * The reports themselves are produced by `insight.service.ts`; this module is
 * only where they are kept. It follows `audit.service.ts` deliberately — the
 * paging, the branch scoping and the read-time name resolution are all the
 * same shapes, because they answer the same questions.
 */

interface InsightReportRow {
  id: string;
  branch_id: string | null;
  feature: string;
  report: InsightReport;
  created_by: string | null;
  created_at: string;
}

export interface SaveInsightReportInput {
  feature: InsightFeature;
  /** Already validated by `parseReport` — the service never stores raw model text. */
  report: InsightReport;
  /**
   * `effectiveBranch(request).branchId` — the branch the request is ABOUT,
   * resolved server-side from the session and the head-office selector. `null`
   * is the combined (all-branches) view, and it is stored as `null` rather
   * than being guessed into a branch: the report interpreted combined figures,
   * and a wrong branch on it would misattribute every later reading.
   */
  branchScope: string | null;
  /** `request.auth.profile.id` — the account that pressed the button. */
  createdBy: string;
}

/**
 * Store one generated report and return the row as the API will show it.
 *
 * The insert is the ONLY write. Nothing updates a stored report — it is a
 * record of what was generated at a moment, so the table has no `updated_at`
 * and the service no update path; "Clear Insights" deletes.
 */
export async function saveInsightReport(
  supabase: SupabaseClient,
  input: SaveInsightReportInput,
): Promise<InsightHistoryRecord> {
  const { data, error } = await supabase
    .from('insight_reports')
    .insert({
      branch_id: input.branchScope,
      feature: input.feature,
      report: input.report,
      created_by: input.createdBy,
    })
    .select('id, branch_id, feature, report, created_by, created_at')
    .single();

  if (error || !data) {
    throw new AppError(503, 'INSIGHT_HISTORY_WRITE_FAILED', 'The insight report could not be saved.');
  }

  const row = data as unknown as InsightReportRow;
  return {
    id: row.id,
    feature: row.feature as InsightFeature,
    report: row.report,
    branchId: row.branch_id,
    // The name is not resolved on the write path: the caller pressed the button
    // and knows who they are, and a second read here would be a round trip for
    // a field the response's consumer does not render. The list resolves it.
    createdBy: row.created_by,
    createdByName: null,
    createdAt: row.created_at,
  };
}

/**
 * Resolve the page's distinct creator ids to staff names.
 *
 * Same shape, and same reasoning, as `audit.service.ts`'s `resolveActorNames`:
 * the name is looked up at read time rather than copied onto the row, so a
 * renamed account shows its current name and a deleted one falls back to the
 * identifier. One `.in()` covers the whole page — best-effort, and a failed
 * lookup never fails the read.
 */
async function resolveCreatorNames(
  supabase: SupabaseClient,
  creatorIds: string[],
): Promise<Map<string, string>> {
  if (creatorIds.length === 0) return new Map();

  const { data, error } = await supabase.from('profiles').select('id, name').in('id', creatorIds);
  if (error || !data) return new Map();

  return new Map(data.map((profile) => [profile.id as string, profile.name as string]));
}

/**
 * One section's history, newest first, scoped to the branch the route resolved.
 *
 * ### The scope is applied as an equality predicate, never dropped
 *
 * `branchScope` arrives already resolved — the route has run
 * `resolveAnalyticsBranchFilter`, which refuses a caller with no branch and no
 * permission, and which answers "all branches" only for head office. So this
 * function's whole job is to apply it: `branch_id = <scope>`, or
 * `branch_id is null` for the combined view. The tempting shortcut when the
 * scope is `null` — omitting the predicate so the combined view shows every
 * branch's rows — is refused here for the same reason `listAuditLogs` refuses
 * the reverse: a page that answers a wider question than the one asked is a
 * page someone screenshots as fact. The combined view shows the reports
 * generated in the combined view, exactly as the screen beside it shows the
 * combined figures.
 */
export async function listInsightHistory(
  supabase: SupabaseClient,
  input: ListInsightHistoryParams,
): Promise<ListInsightHistoryResult> {
  const start = (input.page - 1) * input.pageSize;
  const end = start + input.pageSize - 1;

  let query = supabase
    .from('insight_reports')
    .select('id, branch_id, feature, report, created_by, created_at', { count: 'exact' })
    .eq('feature', input.feature)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(start, end);

  query =
    input.branchScope === null
      ? query.is('branch_id', null)
      : query.eq('branch_id', input.branchScope);

  /*
   * The search, applied in the database so the pager and the count describe the
   * matches rather than one page of them.
   *
   * It is an `or` across the report's own text — the overview, the findings,
   * the watchout and the recommendation — because the point of searching the
   * history is finding the report that mentioned something, and the specific
   * word is usually in the findings or the recommendation rather than in the
   * one-line overview. `keyFindings` is an array; `->>` yields its JSON text, so
   * a substring search crosses all three findings.
   *
   * The term is escaped and quoted by `containsPattern`: escaping stops a `%` or
   * `_` from behaving as a wildcard (proved against the live database — an
   * unescaped `%` matched rows containing no percent sign), and quoting stops a
   * comma from being read as the `or` expression's separator.
   *
   * The author and the timestamp are NOT searched. A name comes from another
   * table and the stamp is rendered in the reader's timezone, so neither is text
   * this table can match on honestly.
   */
  const search = input.search?.trim();
  if (search) {
    const pattern = containsPattern(search);
    query = query.or(
      [
        `report->>overview.ilike.${pattern}`,
        `report->>keyFindings.ilike.${pattern}`,
        `report->>riskWatchout.ilike.${pattern}`,
        `report->>recommendedAction.ilike.${pattern}`,
      ].join(','),
    );
  }

  const { data, error, count } = await query;
  if (error) throw new AppError(503, 'INSIGHT_HISTORY_LOOKUP_FAILED', 'The insight history could not be loaded.');

  const rows = (data ?? []) as unknown as InsightReportRow[];

  const creatorIds = Array.from(
    new Set(rows.map((row) => row.created_by).filter((id): id is string => typeof id === 'string' && id !== '')),
  );
  const creatorNames = await resolveCreatorNames(supabase, creatorIds);

  return {
    items: rows.map<InsightHistoryRecord>((row) => ({
      id: row.id,
      feature: row.feature as InsightFeature,
      report: row.report,
      branchId: row.branch_id,
      createdBy: row.created_by,
      createdByName: row.created_by ? creatorNames.get(row.created_by) ?? null : null,
      createdAt: row.created_at,
    })),
    page: input.page,
    pageSize: input.pageSize,
    total: count ?? 0,
  };
}

/**
 * Delete one saved report by id — the database half of the history table's
 * delete button.
 *
 * ### The scope is in the predicate, not in a pre-check
 *
 * The same shape as `deleteInventoryItem`: the branch rides inside the DELETE
 * (`and branch_id = <scope>`), so a row belonging to another branch matches
 * nothing and is answered with the same 404 a missing id gets. A separate
 * "is this row mine?" select first would be check-then-act across two round
 * trips — the row could change (or go) between them — and every caller would
 * have to remember to repeat it.
 *
 * `branchScope: null` (the combined view) matches the combined rows
 * (`branch_id is null`), which are the only ones that view's reader can see
 * and therefore the only ones they can delete.
 *
 * ### The count is the answer, not the rows
 *
 * Nothing needs the deleted row back — the page refreshes its list — so this
 * returns how many rows went. Zero means the id was unknown or belonged to
 * another scope, and the 404 says exactly that without revealing which.
 */
export async function deleteInsightReport(
  supabase: SupabaseClient,
  input: DeleteInsightReportParams,
): Promise<void> {
  let query = supabase.from('insight_reports').delete({ count: 'exact' }).eq('id', input.id);

  query =
    input.branchScope === null
      ? query.is('branch_id', null)
      : query.eq('branch_id', input.branchScope);

  const { error, count } = await query;
  if (error) throw new AppError(503, 'INSIGHT_HISTORY_DELETE_FAILED', 'The insight report could not be deleted.');

  if (!count || count === 0) {
    throw new AppError(404, 'INSIGHT_NOT_FOUND', 'That insight report could not be found.');
  }
}
