import type { IncrementResponse, Options, Store } from 'express-rate-limit';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { AppError } from '../shared/errors.js';

/**
 * Shared request counters for Vercel's horizontally scaled Express instances.
 * The RPC is atomic in Postgres, so concurrent requests cannot race around the
 * per-IP ceilings as they can with express-rate-limit's default memory store.
 */
export class SupabaseRateLimitStore implements Store {
  readonly localKeys = false;
  readonly prefix: string;

  private readonly scope: 'api' | 'auth_login' | 'auth_refresh' | 'order_tracking';
  private readonly limit: number;
  private windowMs: number;

  constructor(
    scope: 'api' | 'auth_login' | 'auth_refresh' | 'order_tracking',
    limit: number,
    windowMs: number,
  ) {
    this.scope = scope;
    this.limit = limit;
    this.windowMs = windowMs;
    this.prefix = `${scope}:`;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<IncrementResponse> {
    const supabase = getSupabaseAdminClient();
    if (!supabase) {
      throw new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'Request protection is temporarily unavailable.');
    }

    const { data, error } = await supabase.rpc('consume_api_rate_limit', {
      p_scope: this.scope,
      p_client_key: key,
      p_limit: this.limit,
      p_window_ms: this.windowMs,
    });
    const result = Array.isArray(data) ? data[0] as { total_hits?: number; reset_at?: string } | undefined : undefined;
    if (error || typeof result?.total_hits !== 'number' || typeof result.reset_at !== 'string') {
      throw new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'Request protection is temporarily unavailable.');
    }

    return { totalHits: result.total_hits, resetTime: new Date(result.reset_at) };
  }

  async decrement(): Promise<void> {
    // These limiters count every request, so express-rate-limit never asks for
    // a decrement. The no-op still fulfills Store's contract explicitly.
  }

  async resetKey(key: string): Promise<void> {
    const supabase = getSupabaseAdminClient();
    if (!supabase) return;
    const { error } = await supabase.rpc('reset_api_rate_limit', {
      p_scope: this.scope,
      p_client_key: key,
    });
    if (error) throw new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'Request protection is temporarily unavailable.');
  }
}
