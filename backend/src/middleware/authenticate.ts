import type { RequestHandler } from 'express';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { getCookieValue, ACCESS_TOKEN_COOKIE } from '../shared/authCookies.js';
import { AppError } from '../shared/errors.js';
import { loadAuthContext, invalidateAuthCache } from '../services/authService.js';
import { verifyAccessToken } from '../services/tokenVerification.js';
import { recheckSession } from '../services/sessionRevalidation.js';

/**
 * Proves who is calling, and loads what they may do.
 *
 * ### Two ways a token is accepted, in this order
 *
 * 1. **Locally**, against the project's published public keys
 *    (`services/tokenVerification.ts`). Pure CPU, no network.
 * 2. **GoTrue**, via `getUser`. The original path, kept as the fallback.
 *
 * The order is not an optimisation detail — it is what makes the change safe.
 * `verifyAccessToken` returns `null` for *any* reason it cannot prove a token: an
 * unreachable JWKS endpoint, a rotated key, a malformed header, an algorithm it
 * does not support. Every one of those falls through to GoTrue, which is exactly
 * what this middleware did before. So the local path can only ever save work: it
 * cannot grant access that `getUser` would have refused, and it cannot turn a
 * working deployment into a broken one.
 *
 * Why bother: `getUser` is a network round trip to GoTrue, and it sat in front of
 * every request in the system.
 *
 * ### And one way it is re-confirmed
 *
 * A local proof says the token is genuine and unexpired; it cannot say the session
 * still exists. `services/sessionRevalidation.ts` asks GoTrue once every five
 * minutes per session, so a forced sign-out takes minutes to bite rather than
 * waiting out the token's lifetime. That is the whole of the cost of the local
 * path — one call per session per window instead of one per request — and it is
 * why the module header's "revocation waits for expiry" is no longer the whole
 * story.
 */
export const authenticate: RequestHandler = async (request, _response, next) => {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    next(new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.'));
    return;
  }

  const authorizationHeader = request.header('authorization');
  const bearerToken = authorizationHeader?.startsWith('Bearer ')
    ? authorizationHeader.slice('Bearer '.length).trim()
    : null;
  const token = bearerToken || getCookieValue(request.header('cookie'), ACCESS_TOKEN_COOKIE);
  if (!token) {
    next(new AppError(401, 'AUTHENTICATION_REQUIRED', 'A valid bearer token is required.'));
    return;
  }

  /*
   * The local path first. `loadAuthContext` is called from both branches in
   * exactly the same way, so the profile lookup, the role allow-list and the
   * permission load — every rule that actually decides what this caller may do —
   * are shared, and cannot drift apart between the two.
   */
  const verified = await verifyAccessToken(token);
  if (verified) {
    /*
     * A locally verified token proves the signature and the expiry, but not that
     * the session still EXISTS — a token cancelled server-side verifies until it
     * expires. `recheckSession` asks GoTrue, at most once per five minutes per
     * session, and that is what bounds the window a forced sign-out takes to bite.
     *
     * Only an explicit refusal is fatal. If GoTrue cannot be reached the request
     * proceeds on the local proof: a shop locked out of its own till because
     * Supabase had a bad minute would be the worse failure, and the token is still
     * cryptographically valid and unexpired.
     */
    const outcome = await recheckSession(supabase, token);
    if (outcome === 'revoked') {
      // Drop the cached profile too, so nothing about this account survives the
      // refusal in memory for its own 30-second window.
      invalidateAuthCache(verified.id);
      next(new AppError(401, 'SESSION_ENDED', 'Your session has ended. Please sign in again.'));
      return;
    }

    request.auth = await loadAuthContext(supabase, verified);
    next();
    return;
  }

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) {
    next(new AppError(401, 'INVALID_AUTHENTICATION', 'The supplied bearer token is invalid or expired.'));
    return;
  }
  request.auth = await loadAuthContext(supabase, data.user);
  next();
};
