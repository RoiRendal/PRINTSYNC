import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Minimal Supabase test double for service unit tests.
 *
 * Every service takes its `SupabaseClient` as the first argument, so business
 * logic can be driven with this fake instead of a live database. It earns its
 * place for two reasons:
 *
 *   1. Row mapping, totals and pagination are exercised without network,
 *      credentials or seed data.
 *   2. Every query is recorded, so a test can assert the *shape* of the query
 *      the service produced (table, filters, range, RPC arguments) rather than
 *      only its return value.
 *
 * Storage is covered the same way: `storage.from(bucket).upload()` is recorded
 * (bucket, path, bytes, content type) instead of writing anywhere, and
 * `getPublicUrl()` returns a predictable URL.
 *
 * Responses are explicit by design: querying a table, RPC or bucket that has no
 * configured response throws, so a forgotten mock fails loudly instead of
 * silently returning empty data.
 */

export interface FakeResult {
  data?: unknown;
  error?: unknown;
  count?: number | null;
}

export interface FakeFilter {
  method: string;
  args: readonly unknown[];
}

export interface FakeCall {
  kind: 'select' | 'insert' | 'update' | 'delete' | 'rpc';
  /** Table name for `from()` queries, RPC name for `rpc()` calls. */
  target: string;
  columns?: string | undefined;
  options?: unknown;
  payload?: unknown;
  filters: FakeFilter[];
  modes: string[];
}

/** A recorded `storage.from(bucket).upload(...)` call. */
export interface FakeStorageUpload {
  bucket: string;
  path: string;
  /** The bytes written, copied so a later mutation cannot rewrite history. */
  bytes: Uint8Array;
  options: { contentType?: string; upsert?: boolean } | undefined;
}

/** A recorded `storage.from(bucket).remove(paths)` call. */
export interface FakeStorageRemoval {
  bucket: string;
  /** The paths handed to `remove()`, copied for the same reason as upload bytes. */
  paths: string[];
}

/** A recorded `storage.from(bucket).list(prefix, options)` call. */
export interface FakeStorageListing {
  bucket: string;
  prefix: string | undefined;
  options: { limit?: number; offset?: number } | undefined;
}

/** An object the fake bucket reports from `list()`. */
export interface FakeBucketObject {
  name: string;
  /** ISO timestamp. `null`/omitted models a listing with no usable age. */
  created_at?: string | null;
  /** `null` marks a directory entry rather than a stored object. */
  metadata?: Record<string, unknown> | null;
}

export interface FakeBucketOptions {
  /** When set, `upload()` resolves with this as its `error` instead of succeeding. */
  error?: unknown;
  /** Prefix used to build public URLs. Defaults to a realistic Supabase shape. */
  publicUrlBase?: string;
  /** When set, `list()` resolves with this as its `error`. */
  listError?: unknown;
  /** When set, `remove()` resolves with this as its `error`. */
  removeError?: unknown;
}

const cloneCall = (call: FakeCall): FakeCall => ({
  ...call,
  filters: [...call.filters],
  modes: [...call.modes],
});

/**
 * Chainable stand-in for a Supabase query builder. Awaiting it resolves to the
 * queued (or default) response for its table.
 */
class FakeQuery implements PromiseLike<FakeResult> {
  constructor(
    private readonly db: FakeSupabase,
    private readonly call: FakeCall,
  ) {}

  /**
   * Supabase allows re-selecting after a write (`.update(...).eq(...).select()`),
   * so the projection is recorded on the existing call rather than starting a
   * new one.
   */
  select(columns?: string, options?: { count?: string }): this {
    this.call.columns = columns;
    if (options !== undefined) this.call.options = options;
    return this;
  }

  eq(column: string, value: unknown): this {
    this.call.filters.push({ method: 'eq', args: [column, value] });
    return this;
  }

  /**
   * Comparison filters.
   *
   * Recorded rather than evaluated: the fake returns whatever the test registered
   * for the table, so these exist to let a query *shape* be asserted — a report
   * built on the wrong date range is a bug the returned rows cannot reveal.
   * `gte`/`lte` were missing until the analytics fallback needed them, which
   * surfaced as `supabase.from(...).gte is not a function` rather than a wrong
   * number, since the fake returns raw configured rows.
   */
  gte(column: string, value: unknown): this {
    this.call.filters.push({ method: 'gte', args: [column, value] });
    return this;
  }

  lte(column: string, value: unknown): this {
    this.call.filters.push({ method: 'lte', args: [column, value] });
    return this;
  }

  gt(column: string, value: unknown): this {
    this.call.filters.push({ method: 'gt', args: [column, value] });
    return this;
  }

  lt(column: string, value: unknown): this {
    this.call.filters.push({ method: 'lt', args: [column, value] });
    return this;
  }

  neq(column: string, value: unknown): this {
    this.call.filters.push({ method: 'neq', args: [column, value] });
    return this;
  }

  in(column: string, values: readonly unknown[]): this {
    this.call.filters.push({ method: 'in', args: [column, [...values]] });
    return this;
  }

  /**
   * `is(column, null)`, recorded like every other filter.
   *
   * Added when the archived flag arrived: the list endpoints hide archived rows
   * with `.is('archived_at', null)`, and a test has to be able to assert that the
   * predicate is actually there — a list that forgot it would still return rows,
   * so nothing else in a test could reveal the omission.
   */
  is(column: string, value: unknown): this {
    this.call.filters.push({ method: 'is', args: [column, value] });
    return this;
  }

  /**
   * `not(column, operator, value)`, recorded like every other filter.
   *
   * The archive is read with `.not('archived_at', 'is', null)`, and the assertion
   * that matters is that a list asked for the archive does NOT also carry the
   * live-history predicate — the two are opposite sides of one choice, so a query
   * with both would return nothing and a query with neither would return
   * everything, archived rows included.
   */
  not(column: string, operator: string, value: unknown): this {
    this.call.filters.push({ method: 'not', args: [column, operator, value] });
    return this;
  }

  order(column: string, options?: unknown): this {
    this.call.filters.push({ method: 'order', args: options === undefined ? [column] : [column, options] });
    return this;
  }

  /**
   * `or(expression)`, recorded like every other filter.
   *
   * The insight history's search is the first `or` in the codebase, and what a
   * test has to be able to see is the EXPRESSION — which jsonb paths it covers,
   * and whether the term inside it was escaped and quoted. The returned rows
   * cannot show any of that: a filter that silently lost its escaping still
   * matches something, which is exactly the failure worth catching.
   */
  or(expression: string): this {
    this.call.filters.push({ method: 'or', args: [expression] });
    return this;
  }

  /**
   * Case-insensitive pattern match, recorded like every other filter.
   *
   * Added when a sale began resolving a typed customer name to a record: the
   * lookup has to find "Juan Dela Cruz" from "juan dela cruz", and the assertion
   * that matters is that the *pattern* is the escaped name rather than a bare
   * one — an unescaped `%` or `_` in a name would turn an exact match into a
   * wildcard one, and only the recorded filter can show that.
   */
  ilike(column: string, pattern: string): this {
    this.call.filters.push({ method: 'ilike', args: [column, pattern] });
    return this;
  }

  /**
   * `limit(n)`, recorded like every other filter.
   *
   * Added when `getPublicBranding` grew a fallback read — "the oldest settings
   * row" — which is `order(...).limit(1)` rather than a primary-key lookup. The
   * recorded call is what lets a test assert the query is genuinely bounded: a
   * missing `limit` would make a one-row read silently become a whole-table read
   * once a second branch exists.
   */
  limit(count: number): this {
    this.call.filters.push({ method: 'limit', args: [count] });
    return this;
  }

  range(from: number, to: number): this {
    this.call.filters.push({ method: 'range', args: [from, to] });
    return this;
  }

  single(): this {
    this.call.modes.push('single');
    return this;
  }

  maybeSingle(): this {
    this.call.modes.push('maybeSingle');
    return this;
  }

  then<TResult1 = FakeResult, TResult2 = never>(
    onFulfilled?: ((value: FakeResult) => TResult1 | PromiseLike<TResult1>) | null,
    onRejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.db.resolveTable(this.call)).then(onFulfilled, onRejected);
  }
}

class FakeTable {
  constructor(
    private readonly db: FakeSupabase,
    private readonly table: string,
  ) {}

  select(columns?: string, options?: { count?: string }): FakeQuery {
    return this.db.startQuery({
      kind: 'select',
      target: this.table,
      columns,
      ...(options === undefined ? {} : { options }),
      filters: [],
      modes: [],
    });
  }

  insert(payload: unknown): FakeQuery {
    return this.db.startQuery({ kind: 'insert', target: this.table, payload, filters: [], modes: [] });
  }

  update(payload: unknown): FakeQuery {
    return this.db.startQuery({ kind: 'update', target: this.table, payload, filters: [], modes: [] });
  }

  delete(): FakeQuery {
    return this.db.startQuery({ kind: 'delete', target: this.table, filters: [], modes: [] });
  }
}

/** Stand-in for `storage.from(bucket)`; records uploads instead of writing them. */
class FakeStorageBucket {
  constructor(
    private readonly db: FakeSupabase,
    private readonly bucket: string,
  ) {}

  upload(
    path: string,
    data: unknown,
    options?: { contentType?: string; upsert?: boolean },
  ): Promise<{ data: { path: string } | null; error: unknown }> {
    return this.db.recordStorageUpload(this.bucket, path, data, options);
  }

  list(
    prefix?: string,
    options?: { limit?: number; offset?: number },
  ): Promise<{ data: unknown[] | null; error: unknown }> {
    return this.db.recordStorageList(this.bucket, prefix, options);
  }

  remove(paths: string[]): Promise<{ data: unknown[] | null; error: unknown }> {
    return this.db.recordStorageRemoval(this.bucket, paths);
  }

  getPublicUrl(path: string): { data: { publicUrl: string } } {
    return { data: { publicUrl: this.db.publicUrlFor(this.bucket, path) } };
  }
}

/** Stand-in for the `storage` property on a Supabase client. */
class FakeStorageClient {
  constructor(private readonly db: FakeSupabase) {}

  from(bucket: string): FakeStorageBucket {
    return new FakeStorageBucket(this.db, bucket);
  }
}

export class FakeSupabase {
  /** The value to hand to a service. Typed as a real client, backed by fakes. */
  readonly client: SupabaseClient;
  /** Storage entry point, mirroring `client.storage`. */
  readonly storage: FakeStorageClient;

  private readonly tableQueue = new Map<string, FakeResult[]>();
  private readonly tableDefaults = new Map<string, FakeResult>();
  private readonly rpcQueue = new Map<string, FakeResult[]>();
  private readonly rpcDefaults = new Map<string, FakeResult>();
  private readonly bucketOptions = new Map<string, FakeBucketOptions>();
  private readonly bucketContents = new Map<string, FakeBucketObject[]>();
  private readonly recorded: FakeCall[] = [];
  private readonly recordedUploads: FakeStorageUpload[] = [];
  private readonly recordedRemovals: FakeStorageRemoval[] = [];
  private readonly recordedListings: FakeStorageListing[] = [];

  constructor() {
    this.client = this as unknown as SupabaseClient;
    this.storage = new FakeStorageClient(this);
  }

  // ─── Query entry points (mirrors the Supabase client surface) ─────

  from(table: string): FakeTable {
    return new FakeTable(this, table);
  }

  rpc(name: string, args: Record<string, unknown>): Promise<FakeResult> {
    this.recorded.push({ kind: 'rpc', target: name, payload: args, filters: [], modes: [] });
    return Promise.resolve(this.resolveRpc(name));
  }

  // ─── Response configuration ──────────────────────────────────────

  /** One-shot response for the next N queries against `table`. */
  queueTable(table: string, ...results: FakeResult[]): this {
    this.tableQueue.set(table, [...(this.tableQueue.get(table) ?? []), ...results]);
    return this;
  }

  /** Persistent response for every query against `table` with no queue left. */
  onTable(table: string, result: FakeResult): this {
    this.tableDefaults.set(table, result);
    return this;
  }

  /** One-shot response for the next N calls to `name`. */
  queueRpc(name: string, ...results: FakeResult[]): this {
    this.rpcQueue.set(name, [...(this.rpcQueue.get(name) ?? []), ...results]);
    return this;
  }

  /** Persistent response for every call to `name` with no queue left. */
  onRpc(name: string, result: FakeResult): this {
    this.rpcDefaults.set(name, result);
    return this;
  }

  /**
   * Allow uploads to `bucket`. Like `resolveTable`, an unconfigured bucket throws
   * so a test cannot silently pass against the wrong bucket name.
   */
  onBucket(bucket: string, options: FakeBucketOptions = {}): this {
    this.bucketOptions.set(bucket, options);
    return this;
  }

  /**
   * Objects the bucket reports from `list()`, keyed by the prefix they live under.
   *
   * A Supabase listing is one level deep, so the fake mirrors that: `list('')`
   * returns whatever is registered for `''`, and a directory entry (one with
   * `metadata: null`) is how a test tells the service to descend. Registering
   * contents also enables `list()` on the bucket — a test that lists a bucket
   * with no contents configured gets an empty listing rather than a throw, which
   * keeps the common "nothing to sweep" case a one-liner.
   */
  onBucketContents(bucket: string, prefix: string, objects: FakeBucketObject[]): this {
    this.bucketContents.set(`${bucket}\u0000${prefix}`, objects);
    return this;
  }

  // ─── Introspection ───────────────────────────────────────────────

  get calls(): FakeCall[] {
    return this.recorded.map(cloneCall);
  }

  callsFor(target: string, kind?: FakeCall['kind']): FakeCall[] {
    return this.recorded
      .filter((call) => call.target === target && (kind === undefined || call.kind === kind))
      .map(cloneCall);
  }

  /**
   * The most recent call against `table` / RPC `name`. Pass `kind` to skip past
   * follow-up reads — e.g. `lastCall('orders', 'update')` when the service
   * re-reads the row after writing.
   */
  lastCall(target: string, kind?: FakeCall['kind']): FakeCall | undefined {
    const match = [...this.recorded]
      .reverse()
      .find((call) => call.target === target && (kind === undefined || call.kind === kind));
    return match ? cloneCall(match) : undefined;
  }

  /**
   * Convenience: the args of the first filter of `method` on a call.
   *
   * **Prefer `filtersOf`/`hasFilter` when a query carries more than one filter of
   * the same kind.** This returns the *first* match, so once `.eq('branch_id', …)`
   * began leading every branch-scoped query, an assertion like
   * `filterOf(call, 'eq')` started reporting the branch filter for every
   * predicate a test meant to check — passing or failing for a reason the test
   * never stated. It is kept for the genuinely single-filter cases (a `range`, a
   * bare `id` lookup) where "the first" and "the only" are the same thing.
   */
  static filterOf(call: FakeCall | undefined, method: string): readonly unknown[] | undefined {
    return call?.filters.find((filter) => filter.method === method)?.args;
  }

  /** Every filter of `method` on a call, in the order the service applied them. */
  static filtersOf(call: FakeCall | undefined, method: string): readonly (readonly unknown[])[] {
    return call?.filters.filter((filter) => filter.method === method).map((filter) => filter.args) ?? [];
  }

  /**
   * Whether a call carries a specific `method(column, value)` filter.
   *
   * This is the assertion branch scoping needs: a test asks "is this query
   * narrowed to the caller's branch?" without having to know or care which
   * position that filter occupies — or how many others were added later.
   */
  static hasFilter(call: FakeCall | undefined, method: string, args: readonly unknown[]): boolean {
    return (call?.filters ?? []).some(
      (filter) => filter.method === method && (filter.args as readonly unknown[]).length === args.length &&
        (filter.args as readonly unknown[]).every((value, index) => value === args[index]),
    );
  }

  /** Every upload recorded so far, oldest first. */
  get storageUploads(): FakeStorageUpload[] {
    return this.recordedUploads.map((upload) => ({ ...upload, bytes: new Uint8Array(upload.bytes) }));
  }

  storageUploadsFor(bucket: string): FakeStorageUpload[] {
    return this.storageUploads.filter((upload) => upload.bucket === bucket);
  }

  /** Every `remove()` recorded so far, oldest first. */
  get storageRemovals(): FakeStorageRemoval[] {
    return this.recordedRemovals.map((removal) => ({ ...removal, paths: [...removal.paths] }));
  }

  /** Paths passed to `remove()` on `bucket`, flattened across every call. */
  removedPathsFor(bucket: string): string[] {
    return this.storageRemovals
      .filter((removal) => removal.bucket === bucket)
      .flatMap((removal) => removal.paths);
  }

  /** Every `list()` recorded so far, oldest first. */
  get storageListings(): FakeStorageListing[] {
    return this.recordedListings.map((listing) => ({ ...listing }));
  }

  reset(): this {
    this.tableQueue.clear();
    this.tableDefaults.clear();
    this.rpcQueue.clear();
    this.rpcDefaults.clear();
    this.bucketOptions.clear();
    this.bucketContents.clear();
    this.recorded.length = 0;
    this.recordedUploads.length = 0;
    this.recordedRemovals.length = 0;
    this.recordedListings.length = 0;
    return this;
  }

  // ─── Internals ───────────────────────────────────────────────────

  /** Called by FakeQuery; records the call so tests can assert on it. */
  startQuery(call: FakeCall): FakeQuery {
    this.recorded.push(call);
    return new FakeQuery(this, call);
  }

  /** Called by FakeQuery when awaited. Not part of the test-facing API. */
  resolveTable(call: FakeCall): FakeResult {
    const queued = this.tableQueue.get(call.target);
    if (queued && queued.length > 0) return queued.shift() as FakeResult;
    const fallback = this.tableDefaults.get(call.target);
    if (fallback) return fallback;
    throw new Error(
      `FakeSupabase: no response configured for table "${call.target}" (${call.kind}). ` +
        'Use queueTable() for a one-shot response or onTable() for a default.',
    );
  }

  private resolveRpc(name: string): FakeResult {
    const queued = this.rpcQueue.get(name);
    if (queued && queued.length > 0) return queued.shift() as FakeResult;
    const fallback = this.rpcDefaults.get(name);
    if (fallback) return fallback;
    throw new Error(
      `FakeSupabase: no response configured for rpc "${name}". ` +
        'Use queueRpc() for a one-shot response or onRpc() for a default.',
    );
  }

  /**
   * Called by FakeStorageBucket. Records the upload and resolves with the
   * configured error, if any. Public because the storage helpers are separate
   * classes rather than inner closures.
   */
  recordStorageUpload(
    bucket: string,
    path: string,
    data: unknown,
    options?: { contentType?: string; upsert?: boolean },
  ): Promise<{ data: { path: string } | null; error: unknown }> {
    const config = this.bucketOptions.get(bucket);
    if (!config) {
      throw new Error(
        `FakeSupabase: no bucket configured with id "${bucket}". ` +
          'Use onBucket() to allow uploads to it.',
      );
    }
    this.recordedUploads.push({
      bucket,
      path,
      bytes: data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(),
      options,
    });
    if (config.error) return Promise.resolve({ data: null, error: config.error });
    return Promise.resolve({ data: { path }, error: null });
  }

  /**
   * Called by FakeStorageBucket.list. Applies the same offset/limit window Storage
   * does so a service that pages correctly sees every entry, and one that ignores
   * `offset` would see the first page forever.
   */
  recordStorageList(
    bucket: string,
    prefix: string | undefined,
    options?: { limit?: number; offset?: number },
  ): Promise<{ data: unknown[] | null; error: unknown }> {
    const config = this.bucketOptions.get(bucket);
    if (!config) {
      throw new Error(
        `FakeSupabase: no bucket configured with id "${bucket}". ` +
          'Use onBucket() to allow listing it.',
      );
    }
    this.recordedListings.push({ bucket, prefix, options });
    if (config.listError) return Promise.resolve({ data: null, error: config.listError });

    const all = this.bucketContents.get(`${bucket}\u0000${prefix ?? ''}`) ?? [];
    const offset = options?.offset ?? 0;
    const limit = options?.limit ?? all.length;
    return Promise.resolve({ data: all.slice(offset, offset + limit), error: null });
  }

  /** Called by FakeStorageBucket.remove. */
  recordStorageRemoval(
    bucket: string,
    paths: string[],
  ): Promise<{ data: unknown[] | null; error: unknown }> {
    const config = this.bucketOptions.get(bucket);
    if (!config) {
      throw new Error(
        `FakeSupabase: no bucket configured with id "${bucket}". ` +
          'Use onBucket() to allow removing from it.',
      );
    }
    this.recordedRemovals.push({ bucket, paths: [...paths] });
    if (config.removeError) return Promise.resolve({ data: null, error: config.removeError });
    return Promise.resolve({ data: paths.map((path) => ({ name: path })), error: null });
  }

  /** Called by FakeStorageBucket.getPublicUrl. */
  publicUrlFor(bucket: string, path: string): string {
    const config = this.bucketOptions.get(bucket);
    if (!config) {
      throw new Error(
        `FakeSupabase: no bucket configured with id "${bucket}". ` +
          'Use onBucket() to allow uploads to it.',
      );
    }
    const base = config.publicUrlBase ?? `https://fake.supabase.co/storage/v1/object/public/${bucket}`;
    return `${base}/${path}`;
  }
}

export function createFakeSupabase(): FakeSupabase {
  return new FakeSupabase();
}
