import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  recheckSession,
  resetSessionRevalidation,
  SESSION_RECHECK_INTERVAL_MS,
} from '../../src/services/sessionRevalidation.js';
import { createFakeSupabase } from './helpers/fakeSupabase.js';
import { withAuthAdmin } from './helpers/fakeAuthAdmin.js';
import { captureLogs, countMatching } from './helpers/captureLogs.js';

/**
 * Periodic re-confirmation of a locally-verified session.
 *
 * A local proof says the token is genuine and unexpired. It cannot say the
 * session still **exists** — a token cancelled server-side verifies until it
 * expires, which was up to an hour. This module closes that window to five
 * minutes, and the tests below pin the four things that matter:
 *
 *   1. it does not ask on every request (or it would undo what it exists to save);
 *   2. an explicit refusal is a refusal, so the caller can sign the user out;
 *   3. an unreachable GoTrue is **not** a refusal — a shop must not be locked out
 *      of its own till because Supabase had a bad minute;
 *   4. an unreachable GoTrue is still *recorded*, so an outage costs one attempt
 *      per session per window rather than one per request.
 *
 * (4) is the easy one to get wrong and the expensive one: without it, every
 * request during an outage waits on a call that cannot succeed.
 */

const TOKEN = 'header.payload.signature';
const OTHER_TOKEN = 'header.payload.other-signature';

/**
 * `Date.now` is driven directly rather than through `mock.timers`.
 *
 * The module reads the clock and nothing else — no timeouts, no intervals — so a
 * single seam is enough, and it keeps the tests independent of the timers API.
 */
let clock = 1_760_000_000_000;
const realNow = Date.now;

function advance(ms: number): void {
  clock += ms;
}

beforeEach(() => {
  resetSessionRevalidation();
  clock = 1_760_000_000_000;
  Date.now = () => clock;
});

afterEach(() => {
  Date.now = realNow;
});

describe('recheckSession', () => {
  it('confirms the session, then leaves it alone until the interval has passed', async () => {
    const db = createFakeSupabase();
    const auth = withAuthAdmin(db);
    auth.on('getUser', { data: { user: { id: 'user-1' } }, error: null });

    assert.equal(await recheckSession(db.client, TOKEN), 'confirmed');

    // Two more requests in the same window: no call, so a busy till does not
    // turn a five-minute check into a per-request one.
    advance(SESSION_RECHECK_INTERVAL_MS - 1_000);
    assert.equal(await recheckSession(db.client, TOKEN), 'skipped');
    assert.equal(await recheckSession(db.client, TOKEN), 'skipped');
    assert.equal(auth.callsFor('getUser').length, 1);

    // Past the window, it asks again.
    advance(2_000);
    assert.equal(await recheckSession(db.client, TOKEN), 'confirmed');
    assert.equal(auth.callsFor('getUser').length, 2);
  });

  it('reports an explicit refusal so the caller can sign the user out', async () => {
    const db = createFakeSupabase();
    const auth = withAuthAdmin(db);
    // What GoTrue answers for a revoked or globally-signed-out session.
    auth.on('getUser', { data: { user: null }, error: { status: 401, message: 'invalid JWT' } });

    assert.equal(await recheckSession(db.client, TOKEN), 'revoked');
  });

  it('treats a 403 as a refusal too', async () => {
    const db = createFakeSupabase();
    const auth = withAuthAdmin(db);
    auth.on('getUser', { data: { user: null }, error: { status: 403, message: 'forbidden' } });

    assert.equal(await recheckSession(db.client, TOKEN), 'revoked');
  });

  it('does not let a refusal outlive the token it refused', async () => {
    const db = createFakeSupabase();
    const auth = withAuthAdmin(db);
    auth.queueResult(
      'getUser',
      { data: { user: null }, error: { status: 401 } },
      { data: { user: { id: 'user-1' } }, error: null },
    );

    assert.equal(await recheckSession(db.client, TOKEN), 'revoked');
    // The entry is forgotten on refusal, so a re-issued token is checked on its
    // very next request rather than inheriting "revoked" for five minutes.
    assert.equal(await recheckSession(db.client, TOKEN), 'confirmed');
    assert.equal(auth.callsFor('getUser').length, 2);
  });

  it('does NOT treat an unreachable GoTrue as a refusal', async () => {
    const db = createFakeSupabase();
    const auth = withAuthAdmin(db);
    auth.on('getUser', { data: { user: null }, error: { status: 503, message: 'service unavailable' } });

    // The token is still cryptographically valid. Locking the shop out because
    // Supabase had a bad minute would be the worse failure.
    assert.equal(await recheckSession(db.client, TOKEN), 'unreachable');
  });

  it('does not treat an error with no status as a refusal either', async () => {
    const db = createFakeSupabase();
    const auth = withAuthAdmin(db);
    // A transport failure: an Error, not an AuthApiError, so there is no status to
    // read and therefore no verdict to act on.
    auth.queueResult('getUser', { data: null, error: new Error('fetch failed') });

    assert.equal(await recheckSession(db.client, TOKEN), 'unreachable');
  });

  it('records an unreachable attempt, so an outage costs one call per window', async () => {
    const db = createFakeSupabase();
    const auth = withAuthAdmin(db);
    auth.on('getUser', { data: null, error: { status: 500, message: 'boom' } });

    await recheckSession(db.client, TOKEN);
    await recheckSession(db.client, TOKEN);
    await recheckSession(db.client, TOKEN);

    /*
     * The amplification guard. Without recording the attempt, a GoTrue outage
     * would put a doomed call in front of every request for every session —
     * exactly the cost this module was built to remove.
     */
    assert.equal(auth.callsFor('getUser').length, 1);

    advance(SESSION_RECHECK_INTERVAL_MS);
    await recheckSession(db.client, TOKEN);
    assert.equal(auth.callsFor('getUser').length, 2, 'and it tries again next window');
  });

  it('tracks each session separately, so one device cannot vouch for another', async () => {
    const db = createFakeSupabase();
    const auth = withAuthAdmin(db);
    auth.on('getUser', { data: { user: { id: 'user-1' } }, error: null });

    await recheckSession(db.client, TOKEN);
    // The same person on a second device is a second session, and GoTrue revokes
    // them independently — so it must be confirmed on its own.
    await recheckSession(db.client, OTHER_TOKEN);

    assert.equal(auth.callsFor('getUser').length, 2);
  });
});

/**
 * The one line that says the loop is running.
 *
 * The other two signals fire only when something goes wrong, which left the
 * healthy state **silent** — indistinguishable from "this module is never called".
 * That distinction matters: never being called is exactly the bug this module
 * exists to prevent, because the revocation window would quietly go back to an
 * hour and nothing would say so.
 */
describe('recheckSession — the positive signal', () => {
  it('announces the first confirmation once, not once per session per window', async () => {
    const db = createFakeSupabase();
    const auth = withAuthAdmin(db);
    auth.on('getUser', { data: { user: { id: 'user-1' } }, error: null });

    const lines = await captureLogs(async () => {
      await recheckSession(db.client, TOKEN);
      advance(SESSION_RECHECK_INTERVAL_MS);
      await recheckSession(db.client, TOKEN);
      await recheckSession(db.client, OTHER_TOKEN);
    });

    assert.equal(countMatching(lines, 're-confirmed with GoTrue'), 1);
  });

  it('says nothing when the session was never confirmed', async () => {
    const db = createFakeSupabase();
    const auth = withAuthAdmin(db);
    auth.on('getUser', { data: { user: null }, error: { status: 401 } });

    const lines = await captureLogs(async () => {
      await recheckSession(db.client, TOKEN);
    });

    /*
     * Asserted in both directions, so the test cannot pass by capturing nothing:
     * the refusal line is there, and the "it works" line is not. The second half
     * only means something if the first holds.
     */
    assert.equal(countMatching(lines, 'refused as no longer valid'), 1);
    assert.equal(countMatching(lines, 're-confirmed with GoTrue'), 0);
  });
});
