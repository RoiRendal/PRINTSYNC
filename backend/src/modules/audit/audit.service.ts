import type { SupabaseClient } from '@supabase/supabase-js';
// ⚠ Only TYPE imports from `@printsync/shared-types` — never a value import.
// The package is a type-only dependency: the backend declares no runtime
// dependency on it and does not resolve it, so importing a value compiles under
// `tsx` (which honours tsconfig paths) and then fails from `dist` at runtime.
import type { AuditLogRecord, ListAuditLogsParams, ListAuditLogsResult } from '@printsync/shared-types';
import { AppError } from '../../shared/errors.js';

/*
 * The record shape comes from `@printsync/shared-types` rather than being
 * declared again here. It used to be duplicated, which is how an API and its
 * viewer drift: the viewer can only ever show what the contract says exists.
 * Every other service module already imports its record type this way.
 */

export type { AuditLogRecord };

type ListAuditLogsInput = ListAuditLogsParams;

interface AuditLogRow {
  id: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown> | null;
  ip_address: string | null;
  user_agent: string | null;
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
  return resolved.get(`${row.entity_type}:${row.entity_id}`) ?? null;
}

export async function listAuditLogs(
  supabase: SupabaseClient,
  input: ListAuditLogsInput,
): Promise<ListAuditLogsResult> {
  const start = (input.page - 1) * input.pageSize;
  const end = start + input.pageSize - 1;
  let query = supabase
    .from('audit_logs')
    .select('id, actor_id, action, entity_type, entity_id, metadata, ip_address, user_agent, created_at', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(start, end);

  if (input.action) query = query.eq('action', input.action);
  if (input.entityType) query = query.eq('entity_type', input.entityType);

  const { data, error, count } = await query;
  if (error) throw new AppError(503, 'AUDIT_LOG_LOOKUP_FAILED', 'Audit logs could not be loaded.');

  const rows = (data ?? []) as unknown as AuditLogRow[];

  const actorIds = Array.from(
    new Set(rows.map((row) => row.actor_id).filter((id): id is string => typeof id === 'string' && id !== '')),
  );
  const actorNames = await resolveActorNames(supabase, actorIds);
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
