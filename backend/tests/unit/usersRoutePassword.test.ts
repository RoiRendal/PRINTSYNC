import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Request, Response } from 'express';

import { usersRouter } from '../../src/routes/users.routes.js';
import { AppError } from '../../src/shared/errors.js';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../src/modules/users/passwordPolicy.js';

/*
 * The password rule, enforced by the **real** user routes.
 *
 * `passwordPolicy.test.ts` proves the rule itself; this file proves the routes
 * actually apply it. That is not the same claim, and the second one is the one
 * that matters: a POST handler that forgot the `assertPasswordAllowed` call
 * would pass the policy suite untouched, and would write `password123` straight
 * into a live account. The policy would be correct and entirely uninvolved.
 *
 * So the handler is driven directly rather than re-described. It is read off the
 * router because it is an inline closure — the same reason, and the same
 * arity-2 selection, as `analyticsRouteBranch.test.ts`.
 *
 * ### Why only refusals are exercised here
 *
 * Every case below is one the route turns away before it touches Supabase, so
 * this file needs no credentials and no server. That is the point: the 49
 * integration tests that do need them are excluded from CI by design (see
 * `.github/workflows/ci.yml`), which leaves the acceptance path with no CI
 * coverage at all — and the acceptance path is exactly the one that would call
 * `createUser` against the real project. Asserting "a good password gets
 * through" here would mean creating a real user on every developer's machine
 * and on every CI run. It belongs in the integration suite, run by hand, against
 * a project nobody minds writing to.
 */

/*
 * Zod 4's `uuid()` checks the version and variant nibbles, not just the shape —
 * the `11111111-1111-1111-1111-...` style used elsewhere in the suite is not a
 * UUID it accepts, and would fail the branch field before the password is ever
 * looked at. These carry a real version `4` and variant `8`.
 */
const BALAYAN = '11111111-1111-4111-8111-111111111111';
const TARGET_USER = '33333333-3333-4333-8333-333333333333';

/** A body that satisfies every field, so the only variable is the one under test. */
function validUser(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Maria Santos',
    email: 'maria@icprinting.test',
    phone: '',
    role: 'staff',
    position: 'Counter',
    branchId: BALAYAN,
    ...overrides,
  };
}

/**
 * The handler registered for `method path`.
 *
 * Selected by arity 2: the layers ahead of it are `authenticate` and the
 * permission guard, both of which take `next`.
 */
function handlerFor(method: string, path: string) {
  const layer = usersRouter.stack.find((entry) => {
    // `methods` is filled in by Express but is not on `IRoute`'s type; it is the
    // only way to tell POST '/' from any other route on the same path.
    const route = entry.route as { path?: string; methods?: Record<string, boolean> } | undefined;
    return route?.path === path && route?.methods?.[method] === true;
  });
  assert.ok(layer?.route, `expected a ${method.toUpperCase()} route for ${path}`);
  const handler = layer.route.stack.find((entry) => entry.handle.length === 2)?.handle;
  assert.ok(handler, `expected an async handler for ${method.toUpperCase()} ${path}`);
  return handler as (request: unknown, response: unknown) => Promise<void>;
}

/** A response the handler can write to; nothing here is expected to be written. */
function makeResponse() {
  return {
    status() {
      return this;
    },
    json() {
      return this;
    },
    send() {
      return this;
    },
    set() {
      return this;
    },
    setHeader() {
      return this;
    },
    header() {
      return this;
    },
  } as unknown as Response;
}

/**
 * Runs a handler and returns the 400 it threw, or `null` if it threw nothing.
 *
 * Anything that is *not* a 400 fails here rather than in the test that asked for
 * it. That is a tripwire, and it earned its place: an earlier draft of this file
 * built its request body in the wrong order, handed the route a valid password
 * by accident, and reached `createUser` — against the real project, because
 * `backend/.env` has real credentials. The service undid it (it deletes the auth
 * user when the profile insert fails), but a suite whose failures require that
 * kind of luck is not a suite. Every case here is meant to be turned away by
 * validation, so anything else means the route went further than it should, and
 * the message says so instead of reporting a confusing code.
 */
async function invoke(
  method: string,
  path: string,
  body: Record<string, unknown>,
  params: Record<string, string> = {},
): Promise<AppError | null> {
  const request = { body, params, auth: { user: { id: 'actor-1' }, permissions: ['users.manage'] } } as unknown as Request;
  try {
    await handlerFor(method, path)(request, makeResponse());
    return null;
  } catch (thrown) {
    assert.ok(thrown instanceof AppError, `expected an AppError, got ${String(thrown)}`);
    assert.equal(
      thrown.statusCode,
      400,
      `the route went past validation and reached the service (${thrown.code}) — this suite must never touch Supabase, because a request that gets through would create a real user`,
    );
    return thrown;
  }
}

/** A password that satisfies the rule, so refusals below are about the policy. */
const GOOD_PASSWORD = 'Copier-Room-9am';

/** A password disallowed by the rule, and the sentence the policy answers with. */
const REFUSALS: { label: string; password: string; message: string }[] = [
  {
    label: 'shorter than the floor',
    password: 'a'.repeat(PASSWORD_MIN_LENGTH - 1),
    message: `The password must be at least ${PASSWORD_MIN_LENGTH} characters.`,
  },
  {
    label: 'longer than bcrypt can hash',
    password: 'a'.repeat(PASSWORD_MAX_LENGTH + 1),
    message: `The password must be at most ${PASSWORD_MAX_LENGTH} characters.`,
  },
  {
    label: 'a widely known password',
    password: 'password123',
    message: 'That password is too widely known to protect an account. Choose a less common one.',
  },
  {
    label: 'a known password wearing leetspeak',
    password: 'P@ssw0rd',
    message: 'That password is too widely known to protect an account. Choose a less common one.',
  },
  {
    label: 'one character repeated',
    password: 'aaaaaaaa',
    message: 'The password cannot be a single character repeated.',
  },
];

describe('user routes — a disallowed password is refused before it reaches the service', () => {
  for (const { label, password, message } of REFUSALS) {
    it(`POST /users: refuses a password that is ${label}`, async () => {
      const error = await invoke('post', '/', validUser({ password }));

      assert.ok(error, `expected the request to be refused`);
      assert.equal(error.statusCode, 400);
      assert.equal(error.code, 'INVALID_USER_REQUEST');
      assert.equal(error.message, message);
    });

    it(`PATCH /users/:id: refuses a password that is ${label}`, async () => {
      const error = await invoke('patch', '/:id', validUser({ password }), { id: TARGET_USER });

      assert.ok(error, `expected the request to be refused`);
      assert.equal(error.statusCode, 400);
      assert.equal(error.code, 'INVALID_USER_REQUEST');
      assert.equal(error.message, message);
    });
  }

  /*
   * The reset path is the one that carries the whole password story now that
   * self-service recovery is gone: an admin setting a new password on somebody
   * else's account is the only remedy a forgotten password has. So the PATCH
   * guard is not a bonus — if it were missing, the one flow that restores access
   * would be the one flow that could set `password123`.
   */
  it('refuses the reset path with the same sentence the create path uses', async () => {
    const created = await invoke('post', '/', validUser({ password: 'password123' }));
    const reset = await invoke('patch', '/:id', validUser({ password: 'password123' }), { id: TARGET_USER });

    assert.equal(created?.message, reset?.message);
  });
});

describe('user routes — each rejected field says which field it is', () => {
  /*
   * These used to share one sentence — "The user details are invalid." — which
   * named neither the field nor the problem. Asserting the field-specific
   * wording here is what stops that from quietly returning.
   */
  const fieldRefusals: { label: string; body: Record<string, unknown>; message: string }[] = [
    { label: 'a blank name', body: { name: '' }, message: "Enter the staff member's name." },
    { label: 'an email with no @', body: { email: 'maria.icprinting.test' }, message: 'Enter a valid email address.' },
    { label: 'a branch that is not a uuid', body: { branchId: 'balayan' }, message: 'Choose a branch for this account.' },
    { label: 'an unknown role', body: { role: 'manager' }, message: 'Choose a role for this account.' },
    { label: 'a blank password', body: { password: '' }, message: `The password must be at least ${PASSWORD_MIN_LENGTH} characters.` },
  ];

  for (const { label, body, message } of fieldRefusals) {
    it(`POST /users: refuses ${label}`, async () => {
      // `password` first, so a case that overrides it wins. The other order
      // silently turns "a blank password" into a good one and lets the request
      // through to `createUser`.
      const error = await invoke('post', '/', validUser({ password: GOOD_PASSWORD, ...body }));

      assert.ok(error, `expected the request to be refused`);
      assert.equal(error.statusCode, 400);
      assert.equal(error.code, 'INVALID_USER_REQUEST');
      assert.equal(error.message, message);
    });
  }

  /*
   * An empty password is the one case the form cannot produce and the API can
   * still receive: the page drops a blank field before it submits, so `''` only
   * arrives from a hand-built request. `z.string().optional()` lets it through
   * the schema, which means the policy — not the schema — is what has to catch
   * it. It is the reason `password` is checked separately at all.
   */
  it('refuses an empty password rather than treating it as "no password given"', async () => {
    const error = await invoke('post', '/', validUser({ password: '' }));

    assert.equal(error?.statusCode, 400);
    assert.equal(error?.code, 'INVALID_USER_REQUEST');
    assert.equal(error?.message, `The password must be at least ${PASSWORD_MIN_LENGTH} characters.`);
  });

  /*
   * Pinned so the `role` sentence cannot drift back to Zod's default, which is
   * what it was until this suite asked: `Invalid option: expected one of
   * "admin"|"staff"|"owner"` is the schema speaking, not the form.
   */
  it('refuses an unknown role in the form\'s words, not the schema\'s', async () => {
    const error = await invoke('post', '/', validUser({ role: 'manager', password: GOOD_PASSWORD }));

    assert.equal(error?.message, 'Choose a role for this account.');
    assert.ok(!error?.message.includes('"admin"'), 'the schema vocabulary should not reach the screen');
  });
});
