import type { SupabaseClient } from '@supabase/supabase-js';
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
