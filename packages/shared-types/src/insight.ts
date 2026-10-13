/**
 * The AI insight reports, and the history they are kept in.
 *
 * These types live in the contract package because two programs now hold them:
 * the backend generates and stores the report, and the frontend renders it in
 * two places — the section panel and the history page. They used to be declared
 * twice, once per side, which is the arrangement the contract package exists to
 * end (see `audit.ts` for the worked precedent).
 */

/**
 * The analytics sections that offer an insight report.
 *
 * One per clause of Objective 3: historical sales, product demand trends, and
 * the inventory forecast. A `profit` category used to sit here; it was removed
 * with the Profit Margin panel, because the thesis names neither profit nor
 * margin and the panel was the only source of its figures.
 */
export type InsightFeature = 'sales' | 'trend' | 'forecast';

/**
 * The report shape both sides render.
 *
 * Unchanged from the client-side template it replaces, so the UI needs no
 * contract change — `keyFindings` is a fixed three, because the panel renders it
 * as a three-item list and a variable length would silently reflow the card.
 * The database carries a CHECK constraint of the same shape
 * (`insight_reports.report`), so a hand-edited row cannot store anything else.
 */
export interface InsightReport {
  overview: string;
  keyFindings: [string, string, string];
  riskWatchout: string;
  recommendedAction: string;
  confidence: number;
}

/**
 * One row of a section's insight history, as the API returns it.
 *
 * A record of a generated report: what was produced, for which section, in
 * which branch scope, and by whom. Nothing here is editable — the only
 * mutations are "generate one more" (insert) and "Clear Insights" (delete).
 */
export interface InsightHistoryRecord {
  id: string;
  feature: InsightFeature;
  report: InsightReport;
  /**
   * The branch the report is about, or `null` when it is the combined
   * (head-office) view.
   *
   * Null is a real, expected value and not an error — the same doctrine as
   * `audit_logs.branch_id`. The analytics area defaults head office to the
   * combined view, and a report generated there interprets combined figures;
   * forcing a branch onto it would invent an attribution. A viewer scoped to
   * one branch never receives these rows at all (the query filters them out),
   * so a null here is only ever seen by a head-office reader.
   */
  branchId: string | null;
  /**
   * The account that pressed "Generate Insights", or `null` when the profile is
   * gone. Resolved to `createdByName` at read time, exactly like
   * `AuditLogRecord.actorName` — a stored copy would keep naming someone whose
   * account has since been deleted.
   */
  createdBy: string | null;
  /** `createdBy` resolved from `profiles.name`; `null` when there is no name to show. */
  createdByName: string | null;
  createdAt: string;
}

/**
 * The history list query, per section.
 *
 * `page`/`pageSize` are the shared pagination pair. `feature` is required — a
 * history is always one section's, because "what did the forecast panel say
 * last week" is a different question from "what did the sales comparison say".
 */
export interface ListInsightHistoryParams {
  feature: InsightFeature;
  page: number;
  pageSize: number;
  /**
   * The branch the history is scoped to — already resolved by the route from
   * the caller's session and the head-office `?branch=` selector, by the same
   * `resolveAnalyticsBranchFilter` every other analytics endpoint uses.
   *
   * The service applies this value as an equality predicate and nothing more:
   * it does not re-derive permissions, and it never falls back to "no filter".
   * `null` is the combined (all-branches) view and matches only the rows that
   * were generated in it — the same rows the combined analytics screen
   * produced, which is what a reader beside that screen expects to see.
   */
  branchScope: string | null;
  /**
   * Free text to narrow the history by, matched against the REPORT'S OWN WORDS
   * (the overview, the findings, the watchout, the recommendation).
   *
   * Filtered in the database, not in the browser, so the pager and the total
   * describe the matches — a search that only looked at the loaded page would
   * answer "nothing found" for a report sitting on page 7, which is the worst
   * kind of search bug: a false negative that reads as "it does not exist".
   *
   * The author and the timestamp are deliberately NOT searched. A name is
   * resolved from another table, and the stamp the table shows is rendered in
   * the reader's own timezone — matching either in SQL would be matching text
   * that is not what the row displays.
   *
   * `| undefined` explicitly, like the audit list's filters: the compiler runs
   * with `exactOptionalPropertyTypes`, so an optional property that does not
   * also admit `undefined` cannot be passed a value that might be absent.
   */
  search?: string | undefined;
}

export interface ListInsightHistoryResult {
  items: InsightHistoryRecord[];
  page: number;
  pageSize: number;
  total: number;
}

/**
 * The delete-by-id query — one row at a time, the way every other bulk delete
 * in the app works (the page loops the ids it ticked).
 *
 * `branchScope` is the same resolved scope the list uses, and it goes into the
 * DELETE's own predicate — so a row belonging to another branch matches
 * nothing and gets the same refusal a missing id gets. There is deliberately
 * no "delete everything" shape here: the panel's "Clear Insights" button
 * clears the text on screen and keeps the records, and removing records is a
 * deliberate act on named rows in the history table.
 */
export interface DeleteInsightReportParams {
  id: string;
  branchScope: string | null;
}
