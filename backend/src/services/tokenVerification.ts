import { createPublicKey, verify as verifySignature, type JsonWebKey, type KeyObject } from 'node:crypto';
import { env } from '../config/env.js';
import { logger } from '../shared/logger.js';

/**
 * Local verification of a Supabase access token.
 *
 * ### Why this exists
 *
 * `authenticate` used to call `supabase.auth.getUser(token)` on **every** request.
 * That is a network round trip to GoTrue, and it sat in front of every read and
 * every write in the system: a single till sale, fanned out across eight
 * workstations, was on the order of a hundred of them. Nothing about the token
 * changes between requests, so almost all of that work was redundant.
 *
 * Supabase signs access tokens with an asymmetric key and publishes the public
 * half at `{SUPABASE_URL}/auth/v1/.well-known/jwks.json`. Verifying locally is
 * then pure CPU — microseconds — with **no secret to configure**, because only a
 * public key is involved. That is why this needs no new environment variable.
 *
 * ### This project signs with ES256
 *
 * Measured against the live project on 2026-10-29: the JWKS publishes one
 * `kty: EC`, `crv: P-256`, `alg: ES256` key. `RS256` is accepted too because it
 * costs one branch and a project can be re-keyed, but anything else — including
 * `none` — is refused. The algorithm is taken from the **key**, never trusted
 * from the token's own header alone.
 *
 * ### It fails closed, and failing means "ask GoTrue"
 *
 * Every path that cannot prove a token returns `null`, and `authenticate` then
 * falls back to `getUser`. So a wrong key, an unreachable JWKS endpoint, a
 * rotated key, a malformed token or a future algorithm costs **one wasted network
 * call** — never access, and never an outage. The only thing this function can
 * ever do is save work.
 *
 * ### What it gives up
 *
 * `getUser` also asked GoTrue "is this session still valid?", so a token revoked
 * server-side stopped working immediately. Locally verified tokens stay valid
 * until they **expire** (Supabase's default is one hour). Two things keep that
 * honest:
 *
 *   - a deactivated or unprovisioned account is still refused within 30s, because
 *     `loadAuthContext` re-reads `profiles` on its own cache and rejects a
 *     missing row with `PROFILE_NOT_PROVISIONED`;
 *   - `POST /auth/logout` still calls `admin.signOut(token, 'global')`.
 *
 * So the residual window is "signed out globally, but holding an access token
 * that has not yet expired". For a two-branch shop behind one origin that is an
 * accepted trade for removing an external dependency from the hot path.
 */

/** Only these two are verifiable with a published public key. */
const ALLOWED_ALGORITHMS = new Set(['ES256', 'RS256']);

/** How long a fetched key set is trusted before it is fetched again. */
const JWKS_TTL_MS = 10 * 60_000;

/**
 * How soon an unknown `kid` may force a second fetch.
 *
 * A token naming a key we do not have usually means the project was re-keyed, and
 * one refetch fixes it. Without this floor, a stream of tokens naming a bogus
 * `kid` would turn every request into a JWKS request — an amplification the
 * attacker controls.
 */
const FORCED_REFRESH_FLOOR_MS = 30_000;

/** The JWKS request must never be able to hang a request behind it. */
const JWKS_TIMEOUT_MS = 3_000;

/**
 * How long to stop trying after a failed fetch.
 *
 * Without this, an unreachable JWKS endpoint would be **worse than no local
 * verification at all**: every request would wait out `JWKS_TIMEOUT_MS` before
 * falling back to GoTrue, turning a 3-second timeout into the floor on every read
 * and write in the system. A failure is remembered for this long so the fallback
 * costs one wasted attempt per window rather than one per request.
 *
 * Deliberately shorter than `JWKS_TTL_MS`: a recovered endpoint should be picked
 * up again quickly, because until it is, every request is doing the work this
 * module exists to remove.
 */
const JWKS_FAILURE_BACKOFF_MS = 30_000;

/** Tolerated clock difference between this host and the token issuer. */
const CLOCK_SKEW_SECONDS = 60;

/** The audience Supabase puts on a signed-in user's access token. */
const EXPECTED_AUDIENCE = 'authenticated';

interface KeySet {
  /** Keyed by `kid`. A token without one falls back to `byAlgorithm`. */
  byKid: Map<string, { key: KeyObject; alg: string }>;
  byAlgorithm: Map<string, KeyObject[]>;
  expiresAt: number;
  fetchedAt: number;
}

/**
 * One cache per base URL, so a test pointing at a fake issuer cannot poison the
 * entry the running server uses.
 */
const keySets = new Map<string, KeySet>();
const inFlightFetches = new Map<string, Promise<KeySet | null>>();

/**
 * When the last fetch for a base URL failed.
 *
 * See `JWKS_FAILURE_BACKOFF_MS` — this is what stops a dead endpoint from adding
 * its timeout to every request.
 */
const failedFetches = new Map<string, number>();

/**
 * What this module has done since boot, and why it last fell back.
 *
 * ### Why a counter rather than a log line per request
 *
 * Whether local verification is *working* used to be invisible. Both paths are
 * safe, so a permanent silent fallback would look exactly like success: the app
 * behaves normally, every request still works, and the only symptom is the
 * network round trip this module exists to remove. The evidence was a `debug`
 * line, and production runs at the default `info`.
 *
 * So the **first** outcome of each kind is logged, once, at a level that is on by
 * default. Read together they are a diagnosis:
 *
 *   - an `info` line alone → local verification is working;
 *   - a `warn` line alone → it has never worked, and `reason` says why;
 *   - a `warn` then an `info` → one transient miss, then recovered.
 *
 * Counting rather than logging per request is the point: a per-request line would
 * bury the log, which is the failure mode this is meant to avoid.
 */
interface VerificationDiagnostics {
  localVerifications: number;
  fallbacks: number;
  lastFallbackReason: string | null;
}

const diagnostics: VerificationDiagnostics = {
  localVerifications: 0,
  fallbacks: 0,
  lastFallbackReason: null,
};

/** Reads the counters. Exported for the tests, and useful for a future `/ready` detail. */
export function readTokenVerificationDiagnostics(): Readonly<VerificationDiagnostics> {
  return { ...diagnostics };
}

function recordLocalVerification(): void {
  diagnostics.localVerifications += 1;
  if (diagnostics.localVerifications === 1) {
    logger.info('Access tokens are verified locally against the project JWKS', {
      note: 'the per-request call to GoTrue is no longer made on this path',
    });
  }
}

function recordFallback(reason: string): void {
  diagnostics.fallbacks += 1;
  diagnostics.lastFallbackReason = reason;
  if (diagnostics.fallbacks === 1) {
    /*
     * `warn`, not `error`: the request still succeeds through GoTrue, so nothing
     * is broken. But it is worth knowing, because it means the saving is not
     * happening — and if this line appears without a matching `info` line ever
     * following it, local verification has never worked.
     */
    logger.warn('The first access token could not be verified locally; using GoTrue', {
      reason,
      note: 'requests still work; this only means the JWKS path did not prove the token',
    });
  }
}

export interface VerifiedAccessToken {
  /** The `sub` claim — the `auth.users.id`, which is the profile's primary key. */
  id: string;
  /**
   * The `email` claim.
   *
   * `undefined` rather than `null` so it matches what `supabase.auth.getUser`
   * returns for a user without one, which keeps the session payload identical
   * whichever path verified the token.
   */
  email: string | undefined;
}

export interface VerifyOptions {
  /**
   * Overrides `SUPABASE_URL`. Only tests pass this; production reads the
   * configured project so the issuer and the JWKS host cannot drift apart.
   */
  supabaseUrl?: string;
}

/** The project base URL, without a trailing slash. */
function resolveBaseUrl(options?: VerifyOptions): string | null {
  const raw = options?.supabaseUrl ?? env.SUPABASE_URL;
  if (typeof raw !== 'string' || raw.length === 0) return null;
  return raw.replace(/\/+$/, '');
}

/** Decodes one base64url JWT segment as JSON, or `null` if it is not an object. */
function decodeSegment(segment: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Reads a key set out of a JWKS response body.
 *
 * A key that cannot be imported is skipped rather than failing the set: the
 * endpoint may legitimately publish a key type this version cannot use, and
 * refusing the whole set would fall back to GoTrue for every request over one
 * unfamiliar entry.
 */
function parseKeySet(body: unknown): KeySet | null {
  const keys = (body as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(keys)) return null;

  const byKid = new Map<string, { key: KeyObject; alg: string }>();
  const byAlgorithm = new Map<string, KeyObject[]>();

  for (const entry of keys) {
    if (entry === null || typeof entry !== 'object') continue;
    const jwk = entry as Record<string, unknown>;
    const alg = typeof jwk.alg === 'string' ? jwk.alg : null;
    // An entry with no `alg` cannot be matched to a token's algorithm, and one
    // outside the allow-list can never verify one of ours.
    if (alg === null || !ALLOWED_ALGORITHMS.has(alg)) continue;

    let key: KeyObject;
    try {
      key = createPublicKey({ key: jwk as unknown as JsonWebKey, format: 'jwk' });
    } catch (error) {
      logger.warn('JWKS entry could not be imported', {
        alg,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    const kid = typeof jwk.kid === 'string' ? jwk.kid : null;
    if (kid !== null) byKid.set(kid, { key, alg });
    byAlgorithm.set(alg, [...(byAlgorithm.get(alg) ?? []), key]);
  }

  if (byKid.size === 0 && byAlgorithm.size === 0) return null;

  const now = Date.now();
  return { byKid, byAlgorithm, expiresAt: now + JWKS_TTL_MS, fetchedAt: now };
}

/** Fetches and caches the project's public keys. Returns `null` on any failure. */
async function fetchKeySet(baseUrl: string): Promise<KeySet | null> {
  const cached = keySets.get(baseUrl);
  if (cached && cached.expiresAt > Date.now()) return cached;

  // A recent failure is remembered rather than retried: see
  // `JWKS_FAILURE_BACKOFF_MS` for why retrying every request is worse than
  // not verifying locally at all.
  const failedAt = failedFetches.get(baseUrl);
  if (failedAt !== undefined && Date.now() - failedAt < JWKS_FAILURE_BACKOFF_MS) return null;

  const existing = inFlightFetches.get(baseUrl);
  if (existing) return existing;

  const request = (async (): Promise<KeySet | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), JWKS_TIMEOUT_MS);
    try {
      const response = await fetch(`${baseUrl}/auth/v1/.well-known/jwks.json`, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });
      if (!response.ok) {
        logger.warn('JWKS request was refused', { status: response.status });
        failedFetches.set(baseUrl, Date.now());
        return null;
      }
      const parsed = parseKeySet(await response.json());
      if (!parsed) {
        failedFetches.set(baseUrl, Date.now());
        return null;
      }
      keySets.set(baseUrl, parsed);
      failedFetches.delete(baseUrl);
      return parsed;
    } catch (error) {
      // Debug, not warn: an unreachable JWKS is expected offline and during a
      // Supabase blip, and the fallback already covers it. Warning on every
      // request in that state would bury the lines that matter.
      logger.debug(
        { message: error instanceof Error ? error.message : String(error) },
        'JWKS could not be fetched; falling back to GoTrue',
      );
      failedFetches.set(baseUrl, Date.now());
      return null;
    } finally {
      clearTimeout(timer);
      inFlightFetches.delete(baseUrl);
    }
  })();

  inFlightFetches.set(baseUrl, request);
  return request;
}

/** Picks the key a token should be checked against, refetching once if unknown. */
async function resolveKey(baseUrl: string, alg: string, kid: string | null): Promise<KeyObject | null> {
  const pick = (set: KeySet | null): KeyObject | null => {
    if (!set) return null;
    if (kid !== null) {
      const entry = set.byKid.get(kid);
      // The `kid` and the algorithm must agree: a token cannot claim ES256 and be
      // checked against a key the project published for RS256.
      return entry && entry.alg === alg ? entry.key : null;
    }
    // No `kid`: acceptable when the set has exactly one key for this algorithm,
    // ambiguous otherwise, and ambiguity must not be resolved by guessing.
    const candidates = set.byAlgorithm.get(alg) ?? [];
    return candidates.length === 1 ? candidates[0] ?? null : null;
  };

  const cached = keySets.get(baseUrl) ?? null;
  const found = pick(cached);
  if (found) return found;

  // A miss on a still-fresh cache means the project was re-keyed. Refetch, but
  // not more often than the floor allows.
  if (cached && Date.now() - cached.fetchedAt < FORCED_REFRESH_FLOOR_MS) return null;
  return pick(await fetchKeySet(baseUrl));
}

/**
 * The result of one verification attempt.
 *
 * A reason is carried on failure so the one-time log line can say *why* local
 * verification is not working. The strings are fixed and contain nothing derived
 * from the token — they are safe to log and to put in a health detail.
 */
type VerificationOutcome = { identity: VerifiedAccessToken } | { reason: string };

/** Validates the claims that make a signed token an *acceptable* one. */
function claimsToIdentity(
  claims: Record<string, unknown>,
  baseUrl: string,
): VerificationOutcome {
  const subject = claims.sub;
  if (typeof subject !== 'string' || subject.length === 0) return { reason: 'missing-subject' };

  const nowSeconds = Math.floor(Date.now() / 1000);

  const expiry = claims.exp;
  if (typeof expiry !== 'number' || !Number.isFinite(expiry)) return { reason: 'missing-expiry' };
  if (expiry + CLOCK_SKEW_SECONDS <= nowSeconds) return { reason: 'expired' };

  const notBefore = claims.nbf;
  if (notBefore !== undefined) {
    if (typeof notBefore !== 'number' || !Number.isFinite(notBefore)) {
      return { reason: 'unreadable-not-before' };
    }
    if (notBefore - CLOCK_SKEW_SECONDS > nowSeconds) return { reason: 'not-yet-valid' };
  }

  // `aud` is a string on a Supabase token, but the JWT spec allows an array and a
  // future version could emit one.
  const audience = claims.aud;
  const audiences = Array.isArray(audience) ? audience : [audience];
  if (!audiences.includes(EXPECTED_AUDIENCE)) return { reason: 'wrong-audience' };

  // The issuer must be THIS project's. Without it, a token minted for another
  // Supabase project that happened to publish the same key would be accepted.
  const issuer = claims.iss;
  if (typeof issuer !== 'string' || issuer !== `${baseUrl}/auth/v1`) {
    return { reason: 'wrong-issuer' };
  }

  const email = typeof claims.email === 'string' ? claims.email : undefined;
  return { identity: { id: subject, email } };
}

/**
 * One attempt, with the reason for a failure rather than a bare `null`.
 *
 * Every `return` here is a reason string. The public wrapper turns that into the
 * single log line that makes this module's state visible; keeping the reasons
 * inside means the diagnosis cannot drift from the code that produced it.
 */
async function attemptVerification(
  token: string,
  options?: VerifyOptions,
): Promise<VerificationOutcome> {
  const baseUrl = resolveBaseUrl(options);
  if (!baseUrl) return { reason: 'no-project-url' };

  try {
    const segments = token.split('.');
    if (segments.length !== 3) return { reason: 'malformed-token' };

    const [encodedHeader, encodedPayload, encodedSignature] = segments as [string, string, string];
    const header = decodeSegment(encodedHeader);
    if (!header) return { reason: 'unreadable-header' };

    const alg = header.alg;
    // Checked before any key work: `none` is an unsigned token, and treating an
    // unexpected algorithm as "try the keys anyway" is how a `none` bypass gets
    // written.
    if (typeof alg !== 'string' || !ALLOWED_ALGORITHMS.has(alg)) {
      return { reason: 'unsupported-algorithm' };
    }

    const kid = typeof header.kid === 'string' ? header.kid : null;
    const key = await resolveKey(baseUrl, alg, kid);
    if (!key) return { reason: 'no-matching-key' };

    const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, 'utf8');
    const signature = Buffer.from(encodedSignature, 'base64url');

    /*
     * ES256 signatures are the raw 64-byte R‖S pair, not DER — `ieee-p1363` is
     * what tells Node that. Omitting it makes every valid ES256 token fail, which
     * would be silent: the fallback would verify it and nothing would look wrong
     * except the extra network call this module exists to remove.
     */
    const valid =
      alg === 'ES256'
        ? verifySignature('sha256', signingInput, { key, dsaEncoding: 'ieee-p1363' }, signature)
        : verifySignature('sha256', signingInput, key, signature);

    if (!valid) return { reason: 'signature-invalid' };

    const claims = decodeSegment(encodedPayload);
    if (!claims) return { reason: 'unreadable-claims' };
    return claimsToIdentity(claims, baseUrl);
  } catch (error) {
    // The reason carries no token content — only the error's own message, which
    // is about the crypto call, not the credential.
    logger.debug(
      { message: error instanceof Error ? error.message : String(error) },
      'Access token verification threw',
    );
    return { reason: 'verification-threw' };
  }
}

/**
 * Verifies an access token against the project's published keys.
 *
 * @returns the identity the token proves, or `null` when it could not be proven
 *          locally — in which case the caller must ask GoTrue. **Never** throws.
 *
 * The first outcome of each kind is logged once (see `VerificationDiagnostics`),
 * so "is this actually working?" has an answer in the logs instead of being
 * invisible.
 */
export async function verifyAccessToken(
  token: string,
  options?: VerifyOptions,
): Promise<VerifiedAccessToken | null> {
  const outcome = await attemptVerification(token, options);

  if ('identity' in outcome) {
    recordLocalVerification();
    return outcome.identity;
  }

  recordFallback(outcome.reason);
  return null;
}

/**
 * Drops every cached key set **and the diagnostics counters**.
 *
 * Tests only. The cache is process-wide and keyed by base URL, so a suite that
 * serves two different JWKS bodies from one URL would otherwise see the first one
 * for ten minutes — and a suite that asserts the one-time logging would otherwise
 * only pass on its first test.
 */
export function resetTokenVerificationCache(): void {
  keySets.clear();
  inFlightFetches.clear();
  failedFetches.clear();
  diagnostics.localVerifications = 0;
  diagnostics.fallbacks = 0;
  diagnostics.lastFallbackReason = null;
}
