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
