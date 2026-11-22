import type { SupabaseClient } from '@supabase/supabase-js';
// ⚠ Only TYPE imports from `@printsync/shared-types` — never a value import.
// The package is a type-only dependency: the backend declares no runtime
// dependency on it and does not resolve it, so importing a value compiles under
// `tsx` (which honours tsconfig paths) and then fails from `dist` at runtime.
import type { AuditLogRecord, ListAuditLogsParams, ListAuditLogsResult } from '@printsync/shared-types';
import { AppError } from '../../shared/errors.js';
import { currentRequestContext } from '../../shared/requestContext.js';

/*
 * The record shape comes from `@printsync/shared-types` rather than being
 * declared again here. It used to be duplicated, which is how an API and its
 * viewer drift: the viewer can only ever show what the contract says exists.
 * Every other service module already imports its record type this way.
 */

export type { AuditLogRecord };

type ListAuditLogsInput = ListAuditLogsParams;

/**
 * A uuid no row can hold, used to scope a list for an account with no branch.
 *
 * An account with neither a branch nor `canViewAllBranches` cannot be attributed
 * to a shop. Scoping to this value returns an empty page rather than every row —
 * the alternative, letting the predicate fall away, would show a branch-less
 * account the whole company's log. `branch_id` is a uuid, so this literal never
 * matches; a malformed value would raise, which is why it is written out in full.
 */
const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

interface AuditLogRow {
  id: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown> | null;
  ip_address: string | null;
  user_agent: string | null;
  branch_id: string | null;
  created_at: string;
}

/**
 * Resolves the page's distinct actor ids to the staff names that go beside them
 * on screen.
 *
 * An audit row stores only `actor_id` — a UUID — and a UUID is not something a
 * person can read off a log. The name is looked up here, at read time, rather
 * than being copied onto the row when it is written: a stored copy would keep
 * showing a person's maiden name after a rename, and would keep naming someone
 * whose account has since been deleted. Resolved on read, the log always shows
 * who that account is now.
 *
 * One `.in()` query covers the whole page, so this is a second round trip, never
 * one per row. Page size is capped at 100 by the route's schema, so the id list
 * stays small enough to send in the URL.
 *
 * The read runs on the admin client, which bypasses RLS — necessary, because
 * `profiles` is row-filtered to `auth.uid() = id` and an admin may only read
 * their own row through the ordinary client.
 */
async function resolveActorNames(
  supabase: SupabaseClient,
  actorIds: string[],
): Promise<Map<string, string>> {
  if (actorIds.length === 0) return new Map();

  const { data, error } = await supabase.from('profiles').select('id, name').in('id', actorIds);

  /*
   * A failed name lookup must not fail the log.
   *
   * The names are a readability aid; the rows are the record. If `profiles`
   * cannot be read, the honest result is a log that falls back to showing
   * identifiers, not an error page that hides the audit trail entirely —
   * especially since the trail is what an admin opens while investigating
   * something that is already going wrong.
   */
  if (error || !data) return new Map();

  return new Map(data.map((profile) => [profile.id as string, profile.name as string]));
}

/**
 * Where to find a human name for each kind of thing the log records.
 *
 * `order` is deliberately absent. It has no name column to read — no
 * `order_number` exists anywhere in the schema — and its readable reference
 * (`#PS-…`) is a *display* rule that already lives in the frontend, where both
 * surfaces that show it can share it. The viewer derives it from `entityId`.
 *
 * Two types are listed with a `money` column because they have no name at all —
 * a payment and a sale are identified by their amount, which is what a person
 * would actually recognise them by, and which beats a UUID.
 *
 * Anything NOT listed here simply gets no name, and the viewer falls back to the
 * raw identifier. That is a deliberate stop: `design_asset` and `inventory_asset`
 * are Storage objects with no row to look up, and `auth` events carry no
 * `entityId` in the first place.
 */
interface EntityNameSource {
  table: string;
  /** The column to read. */
  column: string;
  /** `money` renders the value as pesos. Omit for plain text. */
  format?: 'money';
}

const ENTITY_NAME_SOURCES: Record<string, EntityNameSource> = {
  customer: { table: 'customers', column: 'name' },
  design: { table: 'designs', column: 'name' },
  inventory_item: { table: 'inventory_items', column: 'name' },
  inventory_category: { table: 'inventory_categories', column: 'name' },
  supplier: { table: 'suppliers', column: 'name' },
  // `auth.login_succeeded` / `auth.logout` are `entityType: 'user'`, so a
  // sign-in row names the person who signed in.
  user: { table: 'profiles', column: 'name' },
  // The table is `operating_expenses`; `category` is its only identifying text
  // (`description` is optional and routinely empty).
  expense: { table: 'operating_expenses', column: 'category' },
  // `entityId` for a business-settings row is the BRANCH id, not a settings row.
  business_settings: { table: 'branches', column: 'name' },
  order_payment: { table: 'order_payments', column: 'amount', format: 'money' },
  sales_transaction: { table: 'sales_transactions', column: 'total', format: 'money' },
};

function formatMoney(value: number): string {
  return `₱${value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatEntityName(source: EntityNameSource, raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (source.format === 'money') {
    const amount = Number(raw);
    return Number.isFinite(amount) ? formatMoney(amount) : null;
  }
  const text = String(raw).trim();
  return text === '' ? null : text;
}

/**
 * Resolves every row's record to a name, keyed `"<entityType>:<entityId>"`.
 *
 * One `.in()` query per entity type present on the page — not one per row, and
 * not one per type in the table above. A page of audit rows is usually one or
 * two types, so the typical cost is a single extra round trip.
 *
 * Like the actor names, this is best-effort: it must never fail the read.
 */
async function resolveEntityNames(
  supabase: SupabaseClient,
  rows: AuditLogRow[],
): Promise<Map<string, string>> {
  const idsByType = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.entity_id || !ENTITY_NAME_SOURCES[row.entity_type]) continue;
    const ids = idsByType.get(row.entity_type) ?? new Set<string>();
    ids.add(row.entity_id);
    idsByType.set(row.entity_type, ids);
  }

  const found = await Promise.all(
    [...idsByType].map(async ([entityType, ids]) => {
      const source = ENTITY_NAME_SOURCES[entityType];
      if (!source) return [];

      const { data, error } = await supabase
        .from(source.table)
        .select(`id, ${source.column}`)
        .in('id', [...ids]);

      if (error || !data) return [];

      const pairs: [string, string][] = [];
      for (const entry of data as unknown as Record<string, unknown>[]) {
        const name = formatEntityName(source, entry[source.column]);
        if (name !== null) pairs.push([`${entityType}:${String(entry.id)}`, name]);
      }
      return pairs;
    }),
  );

  return new Map(found.flat());
}

/** The name for one row, or `null` when there is none to show. */
function entityNameFor(row: AuditLogRow, resolved: Map<string, string>): string | null {
  if (!row.entity_id) return null;
  const currentName = resolved.get(`${row.entity_type}:${row.entity_id}`);
  if (currentName) return currentName;
  const deletedCategoryName = row.metadata?.name;
  if (row.entity_type === 'inventory_category' && typeof deletedCategoryName === 'string') {
    return deletedCategoryName;
  }
  return null;
}

/**
 * Resolves the page's distinct branch ids to branch names.
 *
 * Same shape and same reasoning as `resolveActorNames`: one `.in()` for the whole
 * page, best-effort, never fails the read. A branch that has since been renamed
 * shows its current name; the id on the row is what stays stable.
 *
 * There is no `Unknown` here on purpose. A row with a null `branch_id` is not
 * passed to this function at all, and its display string is chosen by the
 * *viewer*, which knows the reader's own branch and can therefore refuse to show
 * it. Substituting a name for a null branch is the one thing this wave must not
 * do, so it does not happen at either layer.
 */
async function resolveBranchNames(
  supabase: SupabaseClient,
  branchIds: string[],
): Promise<Map<string, string>> {
  if (branchIds.length === 0) return new Map();

  const { data, error } = await supabase.from('branches').select('id, name').in('id', branchIds);

  // Best-effort, like the actor and entity lookups. A missing branch name falls
  // back to the id in the viewer, which is still a true statement about the row.
  if (error || !data) return new Map();

  return new Map(data.map((branch) => [branch.id as string, branch.name as string]));
}

export async function listAuditLogs(
  supabase: SupabaseClient,
  input: ListAuditLogsInput,
): Promise<ListAuditLogsResult> {
  const start = (input.page - 1) * input.pageSize;
  const end = start + input.pageSize - 1;
  let query = supabase
    .from('audit_logs')
    .select(
      'id, actor_id, action, entity_type, entity_id, metadata, ip_address, user_agent, branch_id, created_at',
      { count: 'exact' },
    )
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(start, end);

  if (input.action) query = query.eq('action', input.action);
  if (input.entityType) query = query.eq('entity_type', input.entityType);

  /*
   * Branch scoping — applied to a branch-scoped reader, withheld from head office.
   *
   * Two rules, and the second is the subtle one:
   *
   *   1. A branch-scoped reader is filtered to `branch_id = <their branch>`. They
   *      see their own shop's rows and nothing else — including not seeing the
   *      unknown-branch rows, which cannot be shown to them without deciding which
   *      shop they belong to, and that is precisely the guess Wave 4 refuses.
   *
   *   2. A head-office reader (`canViewAllBranches`) gets NO predicate at all, so
   *      the result includes the null-branch rows. A filter of
   *      `branch_id in (<all known ids>)` would look equivalent and would silently
   *      drop every unknown row — a third way of hiding the gap, after the
   *      backfill (`null`) and the renderer (an explicit marker). The only way to
   *      *show* an unknown row is to not filter it out, so the combined view is
   *      genuinely unfiltered.
   *
   * A branch-scoped reader with no branch of their own cannot be attributed to a
   * shop at all. Rather than fail the whole list — an admin opening the page would
   * get an error — the query is scoped to a value no row can equal, so it returns
   * an empty page. That is the honest answer: this account may see no audit rows.
   */
  if (!input.canViewAllBranches) {
    query = query.eq('branch_id', input.branchId ?? ZERO_UUID);
  } else if (input.branchScope) {
    query = query.eq('branch_id', input.branchScope);
  }

  const { data, error, count } = await query;
  if (error) throw new AppError(503, 'AUDIT_LOG_LOOKUP_FAILED', 'Audit logs could not be loaded.');

  const rows = (data ?? []) as unknown as AuditLogRow[];

  const actorIds = Array.from(
    new Set(rows.map((row) => row.actor_id).filter((id): id is string => typeof id === 'string' && id !== '')),
  );
  const branchIds = Array.from(
    new Set(rows.map((row) => row.branch_id).filter((id): id is string => typeof id === 'string' && id !== '')),
  );
  const actorNames = await resolveActorNames(supabase, actorIds);
  const branchNames = await resolveBranchNames(supabase, branchIds);
  const entityNames = await resolveEntityNames(supabase, rows);

  return {
    items: rows.map<AuditLogRecord>((row) => ({
      id: row.id,
      actorId: row.actor_id,
      // `null` when there is no actor, or when the profile is gone. The viewer
      // distinguishes those two by looking at `actorId`, never at this field.
      actorName: row.actor_id ? actorNames.get(row.actor_id) ?? null : null,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      entityName: entityNameFor(row, entityNames),
      // Returned as-is, including `null`. The API must not omit the field and must
      // not substitute the caller's branch: the viewer needs the null to render an
      // explicit "unknown" marker, and a substituted value would be a guess.
      branchId: row.branch_id,
      branchName: row.branch_id ? branchNames.get(row.branch_id) ?? null : null,
      metadata: row.metadata ?? {},
      ipAddress: row.ip_address,
      userAgent: row.user_agent,
      createdAt: row.created_at,
    })),
    page: input.page,
    pageSize: input.pageSize,
    total: count ?? 0,
  };
}

/**
 * Removes exactly one log visible to the authenticated caller and records the
 * removal inside the same database transaction. The RPC also enforces the
 * caller's branch scope because this service uses the privileged client.
 */
export async function deleteAuditLog(
  supabase: SupabaseClient,
  input: {
    id: string;
    actorId: string;
    branchId: string | null;
    canViewAllBranches: boolean;
  },
): Promise<boolean> {
  const context = currentRequestContext();
  const { data, error } = await supabase.rpc('delete_audit_log', {
    p_log_id: input.id,
    p_actor_id: input.actorId,
    p_branch_id: input.branchId,
    p_can_view_all_branches: input.canViewAllBranches,
    p_ip_address: context?.ipAddress ?? null,
    p_user_agent: context?.userAgent ?? null,
    p_request_id: context?.requestId ?? null,
  });

  if (error) {
    throw new AppError(503, 'AUDIT_LOG_DELETE_FAILED', 'The audit log event could not be deleted.');
  }

  return data === true;
}
