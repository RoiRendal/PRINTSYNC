export interface AuditLogRecord {
  id: string;
  actorId: string | null;
  /**
   * The actor's display name, resolved from `profiles.name` at read time.
   *
   * The audit row itself only ever stores `actorId`, and deliberately so: a log
   * that copied the name in would keep showing an old name after a rename, and
   * would keep a person's name after their account was deleted. Resolving on
   * read means the log always shows who the account is *now*.
   *
   * `null` means "no name to show" — either the row has no actor at all (a
   * system-initiated event, so the viewer says "System"), or the profile is gone
   * (a deleted account). It is NOT the same as `actorId: null`, so a viewer must
   * branch on `actorId` first and treat this as a fallback, never as the signal.
   */
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  /**
   * What the row's `entityId` is called, in words a person can read — a
   * customer's name, an inventory item's description, an order's `#PS-…`
   * reference, a branch's name.
   *
   * Resolved at read time, exactly like `actorName`, and for the same reason: a
   * copy stored on the row would keep naming something that has since been
   * renamed or deleted.
   *
   * `null` means no name could be found — the record may have been deleted since
   * the event, or its type may be one with nothing name-like to show. The viewer
   * falls back to the raw `entityId`, which stays reachable in the row's tooltip
   * and in the detail dialog, because an identifier is still the one handle for
   * tracing a row after its name is gone.
   */
  entityName: string | null;
  /**
   * The branch the operation happened in, or `null` when it is not known.
   *
   * Null is a real, expected value and not an error. Historical rows cannot always
   * be attributed — `entity_id` is free text and the row it names may be gone — and
   * Wave 4 deliberately declined to guess. Rows whose parent still exists were
   * backfilled; the rest stay null.
   *
   * A viewer MUST distinguish the two cases visibly. Rendering a null branch as a
   * blank cell, or as the branch the reader happens to be viewing from, turns
   * "unknown" into a claim. The list shows an explicit marker instead.
   */
  branchId: string | null;
  /**
   * The branch's display name, resolved from `branches.name` at read time.
   *
   * `null` means no name could be resolved — either `branchId` is null (an unknown
   * branch), or the branch row could not be read. Like `actorName`, the signal is
   * the neighbouring id, never this field: a viewer branches on `branchId` first.
   */
  branchName: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface ListAuditLogsParams {
  page: number;
  pageSize: number;
  /** null = all branches for head office; undefined = legacy combined scope. */
  branchScope?: string | null | undefined;
  /*
   * `| undefined` is written out on purpose, not by accident of style.
   *
   * The backend compiles with `exactOptionalPropertyTypes`, under which
   * `action?: string` means "the key may be ABSENT" and says nothing about being
   * present-but-undefined — so passing `action: undefined`, which is exactly
   * what a parsed query string produces when the filter was not supplied, is a
   * type error. These two arrive that way from the route's Zod schema, so the
   * type has to admit it.
   */
  action?: string | undefined;
  entityType?: string | undefined;
  /**
   * The caller's own branch — `request.auth.profile.branchId`.
   *
   * The read is scoped to this value unless `canViewAllBranches` is true. The
   * route reads it from the authenticated profile, never from the query string;
   * `scripts/check-branch-source.mjs` enforces that at the source level.
   */
  branchId: string | null;
  /**
   * `request.auth.profile.canViewAllBranches` — head office may read every branch.
   *
   * When true the query carries NO branch predicate, so the result includes rows
   * with a null (unknown) branch. A head-office reader is the only one who can
   * see those, and the page gives them their own visible marker rather than
   * folding them into a branch.
   */
  canViewAllBranches: boolean;
}

export interface ListAuditLogsResult {
  items: AuditLogRecord[];
  page: number;
  pageSize: number;
  total: number;
}
