import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Request, Response } from 'express';

import { authenticate } from '../../src/middleware/authenticate.js';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../src/modules/users/passwordPolicy.js';
import { usersRouter } from '../../src/routes/users.routes.js';
import { AppError } from '../../src/shared/errors.js';

/**
 * The user routes' two guards: the password rule and the photo permission.
 *
 * ### Why one file rather than two
 *
 * `usersRoutePassword` and `usersRouteProfilePhoto` were two files that each paid
 * a full Node process start and module-graph load to drive the same router. They
 * are one subject — what the `users` routes refuse, and to whom — and both are
 * written as "drive the **real** router, because a service-level test cannot see
 * what the route's schema and guards actually do".
 *
 * ### The tripwires, and why they must survive a merge
 *
 * Both suites are built so a failure cannot reach the live project. The password
 * suite asserts every refusal is a 400 and fails loudly if anything else comes
 * back, because `backend/.env` holds real credentials and a request that got past
 * validation would call `createUser` against the real project. The photo suite
 * ends the chain in its own `next` so an "allowed" case never runs the handler
 * behind the guard. Merging the files keeps both tripwires — they are per-test,
 * not per-file — but it does mean the two sections' helper names had to be
 * distinguished (`photoHandlerFor`, `photoMakeResponse` below), which is called
 * out here so a later reader does not "tidy" them back into a collision.
 */

/** A real UUID: Zod 4's `uuid()` checks the version and variant nibbles. */
const TARGET_USER = '33333333-3333-4333-8333-333333333333';

/* ─────────────────────────────────────────────────────────────────────────────
 * From usersRoutePassword.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/*
 * The password rule, enforced by the **real** user routes.
 *
 * `passwordPolicy.test.ts` proves the rule itself; this section proves the routes
 * actually apply it. That is not the same claim, and the second one is the one
 * that matters: a POST handler that forgot the `assertPasswordAllowed` call
 * would pass the policy suite untouched, and would write `password123` straight
 * into a live account. The policy would be correct and entirely uninvolved.
 *
 * So the handler is driven directly rather than re-described. It is read off the
 * router because it is an inline closure — the same reason, and the same
 * arity-2 selection, as `analyticsRouteBranch` in `analytics.test.ts`.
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
   * "admin"|"staff"` is the schema speaking, not the form.
   */
  it('refuses an unknown role in the form\'s words, not the schema\'s', async () => {
    const error = await invoke('post', '/', validUser({ role: 'manager', password: GOOD_PASSWORD }));

    assert.equal(error?.message, 'Choose a role for this account.');
    assert.ok(!error?.message.includes('"admin"'), 'the schema vocabulary should not reach the screen');
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * From usersRouteProfilePhoto.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/*
 * Who may change a profile photo.
 *
 * The photo endpoints are the two writes on this router that are neither a
 * create nor an update — and the ones a staff account could plausibly reach,
 * since every signed-in account holds `users.read`. So the claim worth pinning
 * is not that the upload works; it is that the **gate** stands in front of it,
 * and that the gate is `users.manage` rather than `users.read`.
 *
 * ### What is exercised, and what deliberately is not
 *
 * Only the permission layer. It is driven on its own — the handler behind it is
 * never reached — so this section touches no Supabase and no Storage and can run
 * in CI. Asserting "an admin's upload succeeds" would need the live project; that
 * belongs in the integration suite, run by hand. What is proved here is the part
 * a missing line would silently remove: without the guard the route would be
 * open to any authenticated account, and no other test would notice.
 *
 * ### Selecting the guard, and why arity is not enough
 *
 * Both `authenticate` and the permission guard take `(request, response, next)`,
 * so "the arity-3 layer" is ambiguous — and the first one is `authenticate`. A
 * earlier draft used arity alone and drove the wrong middleware: it answered
 * `next()` for a staff account, the chain ran on into the real handler, and the
 * handler tried to reach Storage. So the guard is identified by **exclusion**
 * against the imported `authenticate`, which cannot go stale the way a hard-coded
 * index would if a layer were ever added.
 */

/*
 * The two permission keys this route cares about, written as the literals the
 * router itself uses. There is no constants module for them anywhere in the
 * backend — `requirePermission('users.manage')` is a string, inline, at every
 * gate — so naming them here would be inventing a source of truth that does not
 * exist and could drift from the one that does.
 */
const READ = 'users.read';
const MANAGE = 'users.manage';

/** The `IRoute` shape Express fills in but does not type. */
type RouteShape = {
  path?: string;
  methods?: Record<string, boolean>;
  stack?: { handle: (...args: never[]) => unknown }[];
};

function routeFor(method: string, path: string): RouteShape {
  const layer = usersRouter.stack.find((entry) => {
    const route = entry.route as RouteShape | undefined;
    return route?.path === path && route?.methods?.[method] === true;
  });
  assert.ok(layer?.route, `expected a ${method.toUpperCase()} route for ${path}`);
  return layer.route as RouteShape;
}

/** The middleware registered for `method path` that is NOT `authenticate`. */
function guardFor(method: string, path: string) {
  const stack = routeFor(method, path).stack ?? [];
  const guard = stack.find((entry) => entry.handle !== authenticate && entry.handle.length === 3)?.handle;
  assert.ok(guard, `expected a permission guard on ${method.toUpperCase()} ${path}`);
  return guard as (request: unknown, response: unknown, next: (error?: unknown) => void) => void;
}

/**
 * The async handler behind the guard, for the "it is actually there" check.
 *
 * Named distinctly from the password section's `handlerFor` above, which takes a
 * method and a path; both read the same router, so the names have to differ.
 */
function photoHandlerFor(method: string, path: string) {
  const handler = (routeFor(method, path).stack ?? []).find((entry) => entry.handle.length === 2)?.handle;
  assert.ok(handler, `expected an async handler on ${method.toUpperCase()} ${path}`);
  return handler;
}

/**
 * A response the guard never writes to.
 *
 * Distinctly named from the password section's `makeResponse`, which is a
 * function declaration serving the same purpose.
 */
const photoMakeResponse = () =>
  ({
    status() {
      return this;
    },
    json() {
      return this;
    },
  }) as unknown as Response;

/**
 * Runs **only** the guard, and never the handler behind it.
 *
 * `next` records whatever it is handed and then stops, so the chain cannot walk
 * on into the route body. That is the tripwire: without it an "allowed" case
 * would call `next()` for real, the async handler would run, and — because
 * `backend/.env` holds live credentials — it would reach the real project. The
 * suite only ever intends to ask the guard a question, so the chain ends here.
 */
function runGuard(method: string, path: string, permissions: string[]): unknown {
  let passed: unknown = null;
  const request = {
    params: { id: TARGET_USER },
    body: {},
    auth: { user: { id: 'actor-1' }, permissions },
  } as unknown as Request;

  guardFor(method, path)(request, photoMakeResponse(), (error?: unknown) => {
    passed = error ?? null;
  });
  return passed;
}

describe('user routes — the photo endpoints are gated on users.manage', () => {
  for (const method of ['post', 'delete']) {
    const label = method.toUpperCase();

    it(`${label} /users/:id/photo refuses an account without users.manage`, () => {
      // A staff account: it holds `users.read` — every signed-in user does — and
      // not the manage grant. Read must not be enough to change a photo.
      const error = runGuard(method, '/:id/photo', [READ]);

      assert.ok(error instanceof AppError, `expected a refusal, got ${String(error)}`);
      assert.equal(error.statusCode, 403);
      assert.equal(error.code, 'FORBIDDEN');
    });

    it(`${label} /users/:id/photo admits an account holding users.manage`, () => {
      assert.equal(runGuard(method, '/:id/photo', [READ, MANAGE]), null);
    });

    it(`${label} /users/:id/photo has a handler behind the guard`, () => {
      // Not decoration: a route whose guard was registered but whose handler was
      // dropped would pass every assertion above and 404 in the browser.
      assert.equal(typeof photoHandlerFor(method, '/:id/photo'), 'function');
    });
  }
});
