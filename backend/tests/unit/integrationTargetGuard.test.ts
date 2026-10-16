import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  baseUrl,
  isProductionTarget,
  skipUnlessWritesAllowed,
  writesBlockedReason,
  writesRequested,
} from '../integration/target.js';

/**
 * The integration target guard is a safety mechanism, so this suite checks it —
 * the same reason `branchSourceGate.test.ts` checks its gate.
 *
 * The decision table that matters is which host counts as production, and that is
 * asserted absolutely. The two env-dependent answers (`writesRequested` and the
 * reason) are asserted as *invariants* instead of as fixed values, so the suite
 * still means something when it happens to run with the opt-in exported.
 *
 * The load-time refusal (`PRINTSYNC_TEST_ALLOW_WRITES=true` against production)
 * cannot be reached from inside this process — the module throws as it loads — and
 * is covered by the subprocess check recorded on the PR that added it.
 */

describe('integration target guard — what counts as production', () => {
  it('recognises the deployed host, with or without a path or port', () => {
    assert.equal(isProductionTarget('https://printsync.onrender.com/api/v1'), true);
    assert.equal(isProductionTarget('https://printsync.onrender.com'), true);
    assert.equal(isProductionTarget('http://printsync.onrender.com:8080/api/v1'), true);
  });

  it('recognises a subdomain of the deployed host', () => {
    assert.equal(isProductionTarget('https://api.printsync.onrender.com/api/v1'), true);
  });

  it('is case-insensitive, because a host is', () => {
    assert.equal(isProductionTarget('https://PRINTSYNC.OnRender.COM/api/v1'), true);
  });

  it('does not treat a lookalike host as production', () => {
    // The suffix check must be on the host boundary. `endsWith('printsync.onrender.com')`
    // without the leading dot would match this, and it is not the shop.
    assert.equal(isProductionTarget('https://printsync.onrender.com.evil.test/api/v1'), false);
    assert.equal(isProductionTarget('https://notprintsync.onrender.com/api/v1'), false);
  });

  it('does not treat a local or test target as production', () => {
    assert.equal(isProductionTarget('http://127.0.0.1:4000/api/v1'), false);
    assert.equal(isProductionTarget('https://test-project.supabase.co/api/v1'), false);
  });

  it('does not treat an unparseable target as production', () => {
    // Not production, and not safe either — the opt-in still gates it, which the
    // invariant below pins.
    assert.equal(isProductionTarget('not a url'), false);
    assert.equal(isProductionTarget(''), false);
  });
});

describe('integration target guard — when writes are available', () => {
  it('reports a reason exactly when a write would be refused', () => {
    const blocked = isProductionTarget() || !writesRequested;
    assert.equal(
      writesBlockedReason() === null,
      !blocked,
      `writesRequested=${writesRequested} target=${baseUrl} must decide this, and nothing else`,
    );
  });

  it('skips a mutating check exactly when a write would be refused', () => {
    let reason: string | null = null;
    const skipped = skipUnlessWritesAllowed({ skip: (text) => { reason = text; } }, 'label');

    assert.equal(skipped, writesBlockedReason() !== null);
    if (skipped) {
      assert.match(String(reason), /^label: /, 'the skip should name the check it belongs to');
    } else {
      assert.equal(reason, null, 'an allowed write must not skip');
    }
  });

  it('names the variable to set when the target is not the problem', () => {
    // The default posture of a developer running the suite by hand: no opt-in, so
    // the message has to say how to proceed rather than only refusing.
    if (!isProductionTarget() && !writesRequested) {
      assert.match(String(writesBlockedReason()), /PRINTSYNC_TEST_ALLOW_WRITES=true/);
    }
  });

  it('refuses production by name rather than advising the opt-in', () => {
    // Advice that would not help is worse than no advice: the opt-in does not
    // unlock production writes, so the message must not suggest it does.
    if (isProductionTarget()) {
      const reason = String(writesBlockedReason());
      assert.match(reason, /production/);
      assert.doesNotMatch(reason, /PRINTSYNC_TEST_ALLOW_WRITES/);
    }
  });
});
