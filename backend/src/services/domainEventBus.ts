import { randomUUID } from 'node:crypto';
import type { DataChangeEvent, DataDomain } from '@printsync/shared-types';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { logger } from '../shared/logger.js';

const DATA_DOMAINS = new Set<DataDomain>([
  'orders', 'inventory', 'customers', 'designs', 'users', 'payments', 'settings',
]);

interface DataChangeRow {
  branch_id: string | null;
  domains: string[];
  created_at: string;
}

function decodeEvent(value: unknown): DataChangeEvent | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<DataChangeRow>;
  if (
    !Array.isArray(row.domains)
    || row.domains.length === 0
    || !row.domains.every((domain): domain is DataDomain => typeof domain === 'string' && DATA_DOMAINS.has(domain as DataDomain))
    || (row.branch_id !== null && typeof row.branch_id !== 'string')
    || typeof row.created_at !== 'string'
  ) return null;

  return {
    domains: row.domains,
    branchId: row.branch_id,
    at: row.created_at,
  };
}

/**
 * Persists change notices so they reach SSE clients attached to any Vercel
 * function instance. This remains best-effort: a committed business write is
 * never changed into a failure because notification delivery was unavailable.
 */
export async function publishDataChange(branchId: string | null, ...domains: DataDomain[]): Promise<void> {
  const uniqueDomains = [...new Set(domains)];
  if (uniqueDomains.length === 0) return;

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    logger.warn('Data-change event was not published because Supabase is not configured', { domains: uniqueDomains });
    return;
  }

  try {
    const { error } = await supabase.rpc('publish_api_data_change', {
      p_branch_id: branchId,
      p_domains: uniqueDomains,
    });
    if (!error) return;
    logger.warn('Data-change event could not be published', {
      domains: uniqueDomains,
      branchId,
      message: error.message,
    });
  } catch (error) {
    logger.warn('Data-change event could not be published', {
      domains: uniqueDomains,
      branchId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Opens a server-only Supabase Realtime subscription for one authenticated SSE
 * response. The table is not readable by browser roles; these channels use the
 * service-role client and send only the small domain/branch invalidation payload.
 */
export async function subscribeToDataChange(
  subscriber: (event: DataChangeEvent) => void,
): Promise<() => void> {
  const supabase = getSupabaseAdminClient();
  if (!supabase) throw new Error('Supabase is not configured for realtime events.');

  const channel: RealtimeChannel = supabase
    .channel(`api-data-events:${randomUUID()}`)
    .on('postgres_changes', {
      event: 'INSERT',
      schema: 'public',
      table: 'api_data_change_events',
    }, (payload) => {
      const event = decodeEvent(payload.new);
      if (event) subscriber(event);
      else logger.warn('Ignored malformed data-change event from Realtime');
    });

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out connecting to Supabase Realtime.')), 10_000);
      channel.subscribe((status, error) => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timeout);
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          clearTimeout(timeout);
          reject(error instanceof Error ? error : new Error(`Realtime subscription failed: ${status}`));
        }
      });
    });
  } catch (error) {
    void supabase.removeChannel(channel);
    throw error;
  }

  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    void supabase.removeChannel(channel);
  };
}
