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
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface ListAuditLogsParams {
  page: number;
  pageSize: number;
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
}

export interface ListAuditLogsResult {
  items: AuditLogRecord[];
  page: number;
  pageSize: number;
  total: number;
}
