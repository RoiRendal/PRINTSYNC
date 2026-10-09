import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Request, Response } from 'express';

import { usersRouter } from '../../src/routes/users.routes.js';
import { authenticate } from '../../src/middleware/authenticate.js';
import { AppError } from '../../src/shared/errors.js';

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
 * never reached — so this file touches no Supabase and no Storage and can run in
 * CI. Asserting "an admin's upload succeeds" would need the live project; that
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

/** A real UUID: Zod 4's `uuid()` checks the version and variant nibbles. */
const TARGET_USER = '33333333-3333-4333-8333-333333333333';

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

/** The async handler behind the guard, for the "it is actually there" check. */
function handlerFor(method: string, path: string) {
  const handler = (routeFor(method, path).stack ?? []).find((entry) => entry.handle.length === 2)?.handle;
  assert.ok(handler, `expected an async handler on ${method.toUpperCase()} ${path}`);
  return handler;
}

/** A response the guard never writes to. */
const makeResponse = () =>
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

  guardFor(method, path)(request, makeResponse(), (error?: unknown) => {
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
      assert.equal(typeof handlerFor(method, '/:id/photo'), 'function');
    });
  }
});
