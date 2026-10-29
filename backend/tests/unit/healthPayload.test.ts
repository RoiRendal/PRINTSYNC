import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { healthPayload } from '../../src/routes/health.routes.js';

/**
 * The liveness body, and the one field that answers "is the new code live?".
 *
 * `commit` exists because that question was, twice on 2026-10-29, unanswerable
 * from outside. The frontend bundle's hash proves a deploy when the frontend
 * changed; a backend-only change leaves it byte-identical, so it proves nothing.
 *
 * The two cases are the point:
 *
 *   - a commit present  → the deploy can be named exactly;
 *   - a commit absent   → `null`, and specifically **not** a placeholder. A
 *     fabricated build id would look like an answer, which is worse than no
 *     answer, and this field only earns its place if `null` is trustworthy.
 */
describe('healthPayload', () => {
  it('reports the commit the platform injected', () => {
    const payload = healthPayload('7c8fcc68b08990e38d73a200b6ae8537c97f4e76');

    assert.equal(payload.commit, '7c8fcc68b08990e38d73a200b6ae8537c97f4e76');
  });

  it('reports null, never a placeholder, when nothing was injected', () => {
    const payload = healthPayload(undefined);

    // `?? null`, not `?? 'unknown'` or `?? 'dev'` — a string that is not a commit
    // hash would read as a build id and be trusted as one.
    assert.equal(payload.commit, null);
  });

  it('still carries the fields the platform health check reads', () => {
    const payload = healthPayload('abc1234');

    assert.equal(payload.status, 'ok');
    assert.equal(payload.service, 'printsync-api');
    // A real ISO instant, because Render's check and the deploy probe both read it.
    assert.equal(Number.isNaN(Date.parse(payload.timestamp)), false);
  });
});
