import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '../shared/logger.js';

/**
 * Confirms a locally-verified session against GoTrue — but not on every request.
 *
 * ### Why this exists
 *
 * `services/tokenVerification.ts` proves a token's signature and expiry locally,
 * which removed a GoTrue round trip from every request. What it cannot know is
 * whether the session was **cancelled**: a token that has been revoked server-side
 * still verifies until it expires.
 *
 * The gap was up to an hour (Supabase's default access-token lifetime). That is
 * the window in which a dismissed staff member, or whoever is holding a stolen
 * tablet, keeps working after being signed out remotely. For a shop this was
 * judged too wide, so the session is re-confirmed periodically.
 *
 * ### The trade this makes
 *
 * One GoTrue call per session per `SESSION_RECHECK_INTERVAL_MS`, instead of one
 * per request. At the old rate a single till sale fanned out across eight
 * workstations was on the order of a hundred calls; this is a handful per hour
 * for the whole shop. The window a cancelled session can survive drops from an
 * hour to five minutes.
 *
 * ### Keyed by the token, not the user
 *
 * Two devices signed in as the same person are two sessions, and GoTrue revokes
 * them independently. Keying by user id would let one device's confirmation cover
 * the other's cancelled session — the exact hole this closes.
 *
 * The key is a SHA-256 of the token rather than the token itself, so a long-lived
 * map never holds a usable credential.
 */

/**
 * How often a session is re-confirmed with GoTrue.
 *
 * Five minutes: short enough that a forced sign-out is felt within a coffee break,
 * long enough that the cost is negligible. Exported because the tests drive the
 * clock by exactly this much.
 */
export const SESSION_RECHECK_INTERVAL_MS = 5 * 60_000;

/**
 * A ceiling on the map, so it cannot grow without bound.
 *
 * Only *cryptographically valid* tokens ever reach this module — `authenticate`
 * verifies first — so the map is naturally bounded by real sessions, and a
 * two-branch shop has a few dozen at most. The cap exists for the pathological
 * case (a long uptime and a lot of turnover), not the normal one.
 */
const MAX_TRACKED_SESSIONS = 500;

/** Session key → when GoTrue last confirmed it. */
const lastCheckedAt = new Map<string, number>();

let reportedUnreachable = false;
let reportedRevoked = false;
let reportedConfirmed = false;

/**
 * - `skipped` — confirmed recently; no call was made.
 * - `confirmed` — GoTrue says the session is still valid.
 * - `revoked` — GoTrue refused it; the caller must not proceed.
 * - `unreachable` — could not ask; the caller proceeds on the local proof.
 */
export type SessionRecheckOutcome = 'skipped' | 'confirmed' | 'revoked' | 'unreachable';

/** A stable, non-reversible handle for a token, safe to keep in a long-lived map. */
function sessionKey(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Whether GoTrue's error is a verdict on the session rather than a transport
 * problem.
 *
 * `getUser` answers `401` for a token it will not accept — expired, revoked, or
 * the whole session signed out. Anything else (a 5xx, a timeout, a fetch error)
 * is the service being unwell, which is a different statement and must not be
 * allowed to sign the shop out.
 */
function isAuthRefusal(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  const status = (error as { status?: unknown }).status;
  return status === 401 || status === 403;
}

/** Drops entries that are due for re-check anyway, when the map is over its cap. */
function prune(now: number): void {
  if (lastCheckedAt.size <= MAX_TRACKED_SESSIONS) return;
  for (const [key, checkedAt] of lastCheckedAt) {
    if (now - checkedAt >= SESSION_RECHECK_INTERVAL_MS) lastCheckedAt.delete(key);
  }
}

/**
 * Announces the first successful re-confirmation, once.
 *
 * ### Why a healthy path needs a log line at all
 *
 * The other two signals fire only when something goes wrong. That made the
 * healthy state **silent**, which is indistinguishable from "this module is never
 * called" — and never being called is precisely the bug this module exists to
 * prevent, because the revocation window would silently go back to an hour.
 *
 * So the first `confirmed` says the loop is running. Read together with the other
 * two, the three lines cover every state:
 *
 *   - `confirmed` alone              → re-checking works;
 *   - `unreachable` without it       → GoTrue has never answered;
 *   - `revoked`                      → it works, and it caught a real sign-out.
 */
function reportConfirmed(): void {
  if (reportedConfirmed) return;
  reportedConfirmed = true;
  logger.info('Sessions are being re-confirmed with GoTrue', {
    intervalMs: SESSION_RECHECK_INTERVAL_MS,
    note: 'a forced sign-out takes effect within this window instead of waiting for the token to expire',
  });
}

function reportUnreachable(error: unknown): void {
  if (reportedUnreachable) return;
  reportedUnreachable = true;
  /*
   * `warn`, once. The request still succeeds — the token is cryptographically
   * valid — but this line is how anyone finds out that GoTrue was unreachable
   * while sessions were being trusted on the local proof alone.
   */
  logger.warn('A session could not be re-confirmed with GoTrue; trusting the local token proof', {
    message: error instanceof Error ? error.message : String(error),
  });
}

/**
 * Confirms a session with GoTrue, at most once per interval.
 *
 * @param token the raw access token, already verified locally.
 */
export async function recheckSession(
  supabase: SupabaseClient,
  token: string,
): Promise<SessionRecheckOutcome> {
  const key = sessionKey(token);
  const now = Date.now();

  const lastChecked = lastCheckedAt.get(key);
  if (lastChecked !== undefined && now - lastChecked < SESSION_RECHECK_INTERVAL_MS) return 'skipped';

  try {
    const { data, error } = await supabase.auth.getUser(token);

    if (!error && data.user) {
      lastCheckedAt.set(key, Date.now());
      prune(Date.now());
      reportConfirmed();
      return 'confirmed';
    }

    if (isAuthRefusal(error)) {
      // Forget it, so a re-issued token is checked on its first request rather
      // than inheriting this answer.
      lastCheckedAt.delete(key);
      if (!reportedRevoked) {
        reportedRevoked = true;
        logger.info('A session was refused as no longer valid; the caller was signed out', {
          note: 'this is the re-check closing the window a locally verified token would otherwise keep',
        });
      }
      return 'revoked';
    }

    /*
     * Not a verdict. The attempt is still recorded, which is the important part:
     * without it a GoTrue outage would put a doomed call in front of **every**
     * request for every session — the same amplification this module exists to
     * avoid. One attempt per session per window bounds it.
     */
    lastCheckedAt.set(key, now);
    reportUnreachable(error);
    return 'unreachable';
  } catch (error) {
    lastCheckedAt.set(key, now);
    reportUnreachable(error);
    return 'unreachable';
  }
}

/**
 * Forgets every tracked session and the one-time log flags.
 *
 * Tests only — the map is process-wide, so a suite that confirms a session in one
 * test would otherwise see `skipped` in the next.
 */
export function resetSessionRevalidation(): void {
  lastCheckedAt.clear();
  reportedUnreachable = false;
  reportedRevoked = false;
  reportedConfirmed = false;
}
