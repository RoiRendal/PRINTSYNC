import assert from 'node:assert/strict';
import {
  generateKeyPairSync,
  sign as signPayload,
  type KeyObject,
} from 'node:crypto';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  readTokenVerificationDiagnostics,
  resetTokenVerificationCache,
  verifyAccessToken,
} from '../../src/services/tokenVerification.js';

/**
 * Local access-token verification.
 *
 * The property that matters is asymmetric: **a token is only accepted when its
 * signature genuinely checks out, and anything unprovable returns `null`** so the
 * caller can fall back to GoTrue. A bug that made this function too permissive
 * would be an authentication bypass; a bug that made it too strict would only
 * cost a network round trip. So the negative cases below carry the weight.
 *
 * These tests mint real tokens and check them with real crypto. Nothing is
 * stubbed except the JWKS endpoint itself, which is the one thing that would
 * otherwise need the live project. That means the ES256 branch is exercised for
 * real — including the `ieee-p1363` detail, which is the single most likely way
 * to break it silently: get it wrong and every valid token fails, the fallback
 * verifies it anyway, and nothing looks broken except the cost this module exists
 * to remove.
 *
 * The project signs with ES256 (measured against the live JWKS on 2026-10-29);
 * RS256 is covered too because the allow-list carries it.
 */

const BASE_URL = 'https://project.example.test';

/** Generated once per file rather than per test — keygen is the slow part. */
const es256 = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const es256Other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const rs256 = generateKeyPairSync('rsa', { modulusLength: 2048 });

const ES256_KID = 'key-es256';

function publicJwk(pair: { publicKey: KeyObject }, kid: string, alg: string) {
  return { ...pair.publicKey.export({ format: 'jwk' }), kid, alg, use: 'sig' };
}

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

interface Claims {
  [key: string]: unknown;
}

/** Mints a token the way Supabase would, so verification sees a real one. */
function mintToken(
  claims: Claims,
  pair: { privateKey: KeyObject },
  options: { alg?: 'ES256' | 'RS256'; kid?: string | null } = {},
): string {
  const alg = options.alg ?? 'ES256';
  const kid = options.kid === undefined ? ES256_KID : options.kid;
  const header = base64url(JSON.stringify({ alg, typ: 'JWT', ...(kid === null ? {} : { kid }) }));
  const body = base64url(JSON.stringify(claims));
  const signingInput = Buffer.from(`${header}.${body}`, 'utf8');
  const signature =
    alg === 'ES256'
      ? signPayload('sha256', signingInput, { key: pair.privateKey, dsaEncoding: 'ieee-p1363' })
      : signPayload('sha256', signingInput, pair.privateKey);
  return `${header}.${body}.${signature.toString('base64url')}`;
}

/** A set of claims that should verify, with `exp` an hour out. */
function validClaims(overrides: Claims = {}): Claims {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub: 'a3f1c9d2-0000-4000-8000-000000000001',
    email: 'cashier@printsync.test',
    aud: 'authenticated',
    iss: `${BASE_URL}/auth/v1`,
    iat: now,
    exp: now + 3_600,
    ...overrides,
  };
}

const originalFetch = globalThis.fetch;
let fetchCalls = 0;

/** Serves a JWKS body, and counts how many times it was asked. */
function serveJwks(keys: unknown[]): void {
  fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ keys }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

beforeEach(() => {
  // The cache is process-wide and keyed by base URL, so a suite that serves two
  // different bodies from one URL would otherwise see the first for ten minutes.
  resetTokenVerificationCache();
  serveJwks([publicJwk(es256, ES256_KID, 'ES256')]);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetTokenVerificationCache();
});

describe('verifyAccessToken — accepts what it can prove', () => {
  it('returns the identity from a correctly signed ES256 token', async () => {
    const verified = await verifyAccessToken(mintToken(validClaims(), es256), {
      supabaseUrl: BASE_URL,
    });

    assert.deepEqual(verified, {
      id: 'a3f1c9d2-0000-4000-8000-000000000001',
      email: 'cashier@printsync.test',
    });
  });

  it('accepts an RS256 token, the other algorithm on the allow-list', async () => {
    serveJwks([publicJwk(rs256, 'key-rs256', 'RS256')]);

    const verified = await verifyAccessToken(
      mintToken(validClaims(), rs256, { alg: 'RS256', kid: 'key-rs256' }),
      { supabaseUrl: BASE_URL },
    );

    assert.equal(verified?.id, 'a3f1c9d2-0000-4000-8000-000000000001');
  });

  it('accepts a token with no kid when the set holds exactly one key for its algorithm', async () => {
    const verified = await verifyAccessToken(mintToken(validClaims(), es256, { kid: null }), {
      supabaseUrl: BASE_URL,
    });

    assert.equal(verified?.id, 'a3f1c9d2-0000-4000-8000-000000000001');
  });

  it('fetches the key set once and reuses it', async () => {
    const token = mintToken(validClaims(), es256);

    await verifyAccessToken(token, { supabaseUrl: BASE_URL });
    await verifyAccessToken(token, { supabaseUrl: BASE_URL });
    await verifyAccessToken(token, { supabaseUrl: BASE_URL });

    assert.equal(fetchCalls, 1, 'the key set should be cached, not refetched per request');
  });
});

describe('verifyAccessToken — refuses everything it cannot', () => {
  it('rejects a token whose payload was altered after signing', async () => {
    const token = mintToken(validClaims(), es256);
    const [header, , signature] = token.split('.');
    // Same signature, different subject: the classic forgery.
    const forgedBody = base64url(JSON.stringify(validClaims({ sub: 'someone-else' })));

    const verified = await verifyAccessToken(`${header}.${forgedBody}.${signature}`, {
      supabaseUrl: BASE_URL,
    });

    assert.equal(verified, null);
  });

  it('rejects a token signed by a key the project does not publish', async () => {
    const verified = await verifyAccessToken(mintToken(validClaims(), es256Other), {
      supabaseUrl: BASE_URL,
    });

    assert.equal(verified, null);
  });

  it('rejects an unsigned token claiming alg none', async () => {
    const header = base64url(JSON.stringify({ alg: 'none', typ: 'JWT' }));
    const body = base64url(JSON.stringify(validClaims()));

    const verified = await verifyAccessToken(`${header}.${body}.`, { supabaseUrl: BASE_URL });

    assert.equal(verified, null);
    // `none` is refused before any key work, so it must not even reach the JWKS.
    assert.equal(fetchCalls, 0);
  });

  it('rejects an expired token', async () => {
    const now = Math.floor(Date.now() / 1000);
    const verified = await verifyAccessToken(mintToken(validClaims({ exp: now - 120 }), es256), {
      supabaseUrl: BASE_URL,
    });

    assert.equal(verified, null);
  });

  it('rejects a token that is not valid yet', async () => {
    const now = Math.floor(Date.now() / 1000);
    const verified = await verifyAccessToken(mintToken(validClaims({ nbf: now + 600 }), es256), {
      supabaseUrl: BASE_URL,
    });

    assert.equal(verified, null);
  });

  it('rejects a token with no expiry at all', async () => {
    const claims = validClaims();
    delete claims.exp;

    const verified = await verifyAccessToken(mintToken(claims, es256), { supabaseUrl: BASE_URL });

    assert.equal(verified, null);
  });

  it('rejects a token minted for a different audience', async () => {
    const verified = await verifyAccessToken(
      mintToken(validClaims({ aud: 'service_role' }), es256),
      { supabaseUrl: BASE_URL },
    );

    assert.equal(verified, null);
  });

  it('rejects a token issued by a different Supabase project', async () => {
    // The same public key could legitimately be published elsewhere; the issuer
    // is what ties a token to THIS project.
    const verified = await verifyAccessToken(
      mintToken(validClaims({ iss: 'https://other-project.supabase.co/auth/v1' }), es256),
      { supabaseUrl: BASE_URL },
    );

    assert.equal(verified, null);
  });

  it('rejects a token naming an algorithm outside the allow-list', async () => {
    const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: ES256_KID }));
    const body = base64url(JSON.stringify(validClaims()));

    const verified = await verifyAccessToken(`${header}.${body}.c2ln`, { supabaseUrl: BASE_URL });

    assert.equal(verified, null);
  });

  it('rejects a token that is not three segments', async () => {
    assert.equal(await verifyAccessToken('not-a-jwt', { supabaseUrl: BASE_URL }), null);
    assert.equal(await verifyAccessToken('a.b', { supabaseUrl: BASE_URL }), null);
  });

  it('rejects a token whose kid the project does not publish', async () => {
    const verified = await verifyAccessToken(
      mintToken(validClaims(), es256, { kid: 'unknown-kid' }),
      { supabaseUrl: BASE_URL },
    );

    assert.equal(verified, null);
  });
});

describe('verifyAccessToken — the fallback contract', () => {
  it('returns null when the JWKS endpoint cannot be reached', async () => {
    globalThis.fetch = (async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    }) as typeof fetch;

    const verified = await verifyAccessToken(mintToken(validClaims(), es256), {
      supabaseUrl: BASE_URL,
    });

    // `null` is the signal "ask GoTrue", not an error — an unreachable JWKS must
    // degrade to the previous behaviour, never to a refused request.
    assert.equal(verified, null);
  });

  it('returns null when the JWKS endpoint refuses the request', async () => {
    globalThis.fetch = (async () => new Response('nope', { status: 503 })) as typeof fetch;

    const verified = await verifyAccessToken(mintToken(validClaims(), es256), {
      supabaseUrl: BASE_URL,
    });

    assert.equal(verified, null);
  });

  it('returns null when no project URL is configured', async () => {
    const verified = await verifyAccessToken(mintToken(validClaims(), es256), {
      supabaseUrl: '',
    });

    assert.equal(verified, null);
    assert.equal(fetchCalls, 0);
  });

  it('does not refetch on every unknown kid — a bogus kid cannot amplify requests', async () => {
    const token = mintToken(validClaims(), es256, { kid: 'unknown-kid' });

    await verifyAccessToken(token, { supabaseUrl: BASE_URL });
    await verifyAccessToken(token, { supabaseUrl: BASE_URL });
    await verifyAccessToken(token, { supabaseUrl: BASE_URL });

    // One initial fetch, and at most one forced refresh inside the floor window.
    assert.ok(fetchCalls <= 2, `expected at most 2 JWKS requests, saw ${fetchCalls}`);
  });

  it('backs off after a failed fetch instead of paying the timeout on every request', async () => {
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('getaddrinfo ENOTFOUND');
    }) as typeof fetch;

    const token = mintToken(validClaims(), es256);

    for (let i = 0; i < 5; i += 1) {
      assert.equal(await verifyAccessToken(token, { supabaseUrl: BASE_URL }), null);
    }

    /*
     * The point of the backoff: an endpoint that is down must cost one attempt
     * per window, not one per request. Without it each of these five calls would
     * have waited out the full 3s timeout before falling back to GoTrue — which
     * is slower than never verifying locally in the first place.
     */
    assert.equal(fetchCalls, 1, 'a failed fetch must be remembered, not retried per request');
  });
});

/**
 * The one-time log lines.
 *
 * Whether local verification is working used to be invisible: both paths are
 * safe, so a permanent silent fallback looked exactly like success, and the only
 * evidence was a `debug` line while production runs at `info`. These tests pin
 * the two signals that make it diagnosable — and, just as importantly, that they
 * are emitted **once**, because a line per request would bury the log.
 *
 * The real log stream is captured rather than a mock, so this fails if the level
 * changes, not only if the call disappears.
 */
describe('verifyAccessToken — diagnostics', () => {
  /** Runs `run` with stdout/stderr captured, returning every line written. */
  async function captureLogs(run: () => Promise<void>): Promise<string[]> {
    const lines: string[] = [];
    const originalOut = process.stdout.write;
    const originalErr = process.stderr.write;
    const capture = (chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    };
    process.stdout.write = capture as typeof process.stdout.write;
    process.stderr.write = capture as typeof process.stderr.write;
    try {
      await run();
    } finally {
      process.stdout.write = originalOut;
      process.stderr.write = originalErr;
    }
    return lines;
  }

  const countMatching = (lines: string[], needle: string) =>
    lines.filter((line) => line.includes(needle)).length;

  it('announces a working local path once, not once per request', async () => {
    const token = mintToken(validClaims(), es256);

    const lines = await captureLogs(async () => {
      for (let i = 0; i < 4; i += 1) {
        await verifyAccessToken(token, { supabaseUrl: BASE_URL });
      }
    });

    assert.equal(countMatching(lines, 'verified locally against the project JWKS'), 1);

    const diagnostics = readTokenVerificationDiagnostics();
    assert.equal(diagnostics.localVerifications, 4);
    assert.equal(diagnostics.fallbacks, 0);
    assert.equal(diagnostics.lastFallbackReason, null);
  });

  it('warns once, with a reason, when it has to fall back', async () => {
    // `alg: none` — refused before any key work, so no JWKS request is made.
    const header = base64url(JSON.stringify({ alg: 'none', typ: 'JWT' }));
    const body = base64url(JSON.stringify(validClaims()));
    const token = `${header}.${body}.`;

    const lines = await captureLogs(async () => {
      for (let i = 0; i < 3; i += 1) {
        assert.equal(await verifyAccessToken(token, { supabaseUrl: BASE_URL }), null);
      }
    });

    assert.equal(countMatching(lines, 'could not be verified locally'), 1);

    const diagnostics = readTokenVerificationDiagnostics();
    assert.equal(diagnostics.fallbacks, 3);
    assert.equal(diagnostics.localVerifications, 0);
    // The reason is a fixed token that identifies the branch, and never carries
    // anything derived from the credential.
    assert.equal(diagnostics.lastFallbackReason, 'unsupported-algorithm');
  });
});
