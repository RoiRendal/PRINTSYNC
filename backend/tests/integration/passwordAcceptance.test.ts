import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';

import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../src/modules/users/passwordPolicy.js';

import { baseUrl, skipUnlessWritesAllowed } from './target.js';

/**
 * The password rule's **accepting** path, against the live project.
 *
 * ### Why this is separate from `api.test.ts`
 *
 * That file already creates a user and deletes it again, which proves the request
 * is accepted — but it uses `TestPassword123` and checks only the name, email and
 * role that come back. Nothing there would notice if the password were dropped on
 * the floor: the account would be created, the assertions would pass, and the
 * staff member would be locked out of an account that exists.
 *
 * So this file asks the question that actually matters to the shop: **can the
 * person whose password this is log in with it?** A 201 from `POST /users` proves
 * the profile row was written. It does not prove an auth user was created, that
 * the password was set on it, or that it was confirmed — and `email_confirm: true`
 * is exactly the kind of detail that can regress without anything going red.
 *
 * The login is the assertion. Everything else here supports it.
 *
 * ### Why not in CI
 *
 * It writes a real auth user and then signs in as them. CI has no credentials for
 * this project (see `.github/workflows/ci.yml`), and `run-integration.tmp.sh`-style
 * local runs are how it is driven. Every test below skips unless
 * `PRINTSYNC_TEST_EMAIL`/`PASSWORD` are set, matching `api.test.ts`.
 *
 * ### Cleanup
 *
 * The created user is deleted in `after()`, and the admin's own session is restored
 * first — if a test signs in as the new account and fails before restoring, the
 * suite would otherwise try to delete a user while holding *that user's* cookie and
 * the DELETE would be 403.
 */

const adminEmail = process.env.PRINTSYNC_TEST_EMAIL;
const adminPassword = process.env.PRINTSYNC_TEST_PASSWORD;

/** The admin's own session, kept so it can be put back after impersonating. */
let adminCookieHeader = '';

/** The cookie of whatever session `loginAs` last established. */
let cookieHeader = '';

/** Deliberate failed sign-ins so far, against the 10-per-15-minutes login cap. */
let failedLogins = 0;

/** Accounts created here, so `after()` can remove them. */
const createdUserIds: string[] = [];

interface CreatedUser {
  id: string;
  name: string;
  email: string;
  role: string;
  branchId: string;
}

interface ApiResponse<T> {
  status: number;
  body: T | { error?: { code?: string; message?: string } } | null;
  setCookie: string | null;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<ApiResponse<T>> {
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  if (options.body) headers.set('Content-Type', 'application/json');
  if (cookieHeader) headers.set('Cookie', cookieHeader);

  const response = await fetch(`${baseUrl}${path}`, { ...options, headers });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, body: body as ApiResponse<T>['body'], setCookie: response.headers.get('set-cookie') };
}

function dataOf<T>(response: ApiResponse<T>): T {
  assert.equal(response.status >= 200 && response.status < 300, true, JSON.stringify(response.body));
  return (response.body as { data: T }).data;
}

function errorCode(response: ApiResponse<unknown>): string | undefined {
  return (response.body as { error?: { code?: string } })?.error?.code;
}

/** The `name=value` pairs from a `Set-Cookie` header, joined for reuse. */
function cookiesFrom(setCookie: string): string {
  return setCookie
    .split(/, (?=[^;]+=)/)
    .map((cookie) => cookie.split(';', 1)[0])
    .join('; ');
}

/**
 * Signs in and, on success, leaves that session in `cookieHeader`.
 *
 * Returns the response rather than throwing, because the *refusals* are what some
 * of the tests below are asserting.
 */
async function loginAs(email: string, password: string): Promise<ApiResponse<unknown>> {
  const response = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (!response.ok) failedLogins += 1;

  const setCookie = response.headers.get('set-cookie');
  if (response.ok && setCookie) cookieHeader = cookiesFrom(setCookie);

  return { status: response.status, body: body as ApiResponse<unknown>['body'], setCookie };
}

/**
 * Asserts a sign-in was refused, and not merely rate-limited.
 *
 * `/auth/login` is capped at **10 requests per 15 minutes per IP**
 * (`auth.routes.ts:59`), and this file makes several sign-ins carrying two
 * deliberate failures. Once the cap is reached the route answers `429
 * RATE_LIMITED` before it reaches Supabase — so a test that only asserted
 * "not 200" would pass for the wrong reason, and the *next* test needing a
 * successful login would fail for one too.
 *
 * This is not hypothetical. An earlier run of this file reported the superseded
 * password as still valid; a direct probe against the same project answered
 * `Invalid login credentials` for it. The 200 was the limiter, and the assertion
 * had no way to tell the difference. So the status is checked exactly, and a 429
 * fails the test with an explanation rather than sneaking through as a refusal.
 */
function assertRefusedFor(response: ApiResponse<unknown>, password: string): void {
  assert.notEqual(
    response.status,
    429,
    `the login rate limit was reached after ${failedLogins} failed sign-ins — wait 15 minutes and re-run, because a 429 is not a refusal by the password rule`,
  );
  assert.equal(response.status, 401, `expected "${password}" to be refused: ${JSON.stringify(response.body)}`);
  assert.equal(errorCode(response), 'INVALID_CREDENTIALS');
}

function skipIfUnauthenticated(context: { skip: (reason: string) => void }, label: string): boolean {
  if (!adminCookieHeader) {
    context.skip(`Set PRINTSYNC_TEST_EMAIL and PRINTSYNC_TEST_PASSWORD for authenticated integration checks (${label}).`);
    return true;
  }
  return false;
}

/**
 * A password nothing else in the suite will produce.
 *
 * The counter is not decoration. `Date.now()` alone is millisecond-resolution, and
 * the reset test asks for two passwords in the same tick — so both calls returned
 * `Copier-Room-muz4x3jo!`, the PATCH set the password to the value it already had,
 * and the test then reported the *superseded* password as still valid. A reset
 * test whose two passwords are identical cannot fail for the right reason, and
 * this one did not: it looked like a live-credential leak and was a fixture bug.
 */
let passwordCounter = 0;

function uniquePassword(): string {
  passwordCounter += 1;
  return `Copier-Room-${Date.now().toString(36)}-${passwordCounter}!`;
}

function uniqueEmail(): string {
  return `pw-accept-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@printsync.test`;
}

/** The branch a new account must be filed under; the API requires a real one. */
async function anyBranchId(): Promise<string> {
  const branches = dataOf<{ id: string }[]>(await request('/branches'));
  assert.ok(branches.length > 0, 'the project has no branches, so a user cannot be created');
  return branches[0]!.id;
}

/**
 * Creates an account through the real API and remembers it for cleanup.
 *
 * Returns the response alongside the id so a test can assert on the failure as
 * well as the success — the boundary cases below are accepted-by-design.
 */
async function createUser(password: string, branchId: string): Promise<{ response: ApiResponse<CreatedUser>; email: string }> {
  const email = uniqueEmail();
  const response = await request<CreatedUser>('/users', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Password Acceptance',
      email,
      phone: '',
      role: 'staff',
      position: 'Counter',
      branchId,
      password,
    }),
  });
  if (response.status === 201) createdUserIds.push(dataOf(response).id);
  return { response, email };
}

describe('password acceptance — a password the rule allows actually works', () => {
  before(async () => {
    if (!adminEmail || !adminPassword) return;
    const admin = await loginAs(adminEmail, adminPassword);
    assert.equal(admin.status, 200, `the configured PRINTSYNC_TEST_EMAIL/PASSWORD could not sign in: ${JSON.stringify(admin.body)}`);
    adminCookieHeader = cookieHeader;
  });

  /*
   * Hand the admin session back after **every** test, not just the ones that
   * finished.
   *
   * These tests sign in as accounts they create, and both `before`/`after` and the
   * next test use `cookieHeader`. Doing this only at the end of a passing test is
   * not enough: a test that fails part-way leaves the staff cookie in place, and
   * everything afterwards is then answered with `403 FORBIDDEN` — including the
   * cleanup DELETE, which is how two orphaned accounts survived an earlier run
   * while the suite reported them as deleted.
   *
   * A lifecycle hook runs even when the test it follows threw, so this is the one
   * place the guarantee actually holds.
   */
  afterEach(() => {
    if (adminCookieHeader) cookieHeader = adminCookieHeader;
  });

  after(async () => {
    /*
     * Each DELETE needs `users.manage`, which the account being deleted does not
     * have — so this only works because `afterEach` put the admin cookie back. The
     * status is asserted rather than ignored: an ignored 403 here would report a
     * clean run while leaving real accounts in the live project, which is exactly
     * what happened the first time this file ran.
     */
    for (const id of createdUserIds.splice(0)) {
      const response = await request(`/users/${id}`, { method: 'DELETE' });
      assert.equal(response.status, 204, `failed to clean up user ${id}: ${JSON.stringify(response.body)}`);
    }
  });

  /*
   * The whole point of the file. `POST /users` returns 201 whether or not the
   * password was ever applied to the auth user, so the only honest check is to
   * sign in with it.
   */
  it('the password set at creation signs the new account in', async (context) => {
    if (skipUnlessWritesAllowed(context, 'created password works')) return;
    if (skipIfUnauthenticated(context, 'created password works')) return;

    const password = uniquePassword();
    const { response, email } = await createUser(password, await anyBranchId());
    assert.equal(response.status, 201, JSON.stringify(response.body));

    const signedIn = await loginAs(email, password);
    assert.equal(signedIn.status, 200, `the created account could not sign in with its own password: ${JSON.stringify(signedIn.body)}`);

    // The session must belong to the account that was just made, not to the admin
    // whose cookie was in place beforehand — a login that silently reused the old
    // session would pass a bare 200.
    const user = (signedIn.body as { data: { user: { id: string; email: string; role: string } } }).data.user;
    assert.equal(user.id, dataOf(response).id);
    assert.equal(user.email, email);

    // …and the account is branch-scoped as a staff member, which is what the
    // Users page promised when it filed them under that branch.
    assert.equal(user.role, 'staff');

    /*
     * Hand the admin session back before this test ends.
     *
     * `loginAs` overwrites `cookieHeader` with the *new* staff session, and a
     * staff account holds neither `users.manage` nor `users.read` — so every test
     * after this one and the cleanup DELETE would be answered with 403. Learned
     * the hard way: the first run of this file failed here and left two accounts
     * behind, because the `after()` hook deletes with whatever cookie is current.
     */
    // (the session is restored by the afterEach hook)
  });

  it('refuses the previous password once an admin resets it', async (context) => {
    if (skipUnlessWritesAllowed(context, 'password reset')) return;
    if (skipIfUnauthenticated(context, 'password reset')) return;

    const before = uniquePassword();
    const after_ = uniquePassword();
    assert.notEqual(before, after_, 'the two passwords in a reset must differ, or this test proves nothing');
    const { response, email } = await createUser(before, await anyBranchId());
    const created = dataOf(response);
    assert.equal(response.status, 201, JSON.stringify(response.body));

    // The reset path: this is the *only* way a password changes now that
    // self-service recovery is gone, so it has to move the credential.
    const updated = await request<CreatedUser>(`/users/${created.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'Password Acceptance',
        email,
        phone: '',
        role: 'staff',
        position: 'Counter',
        branchId: created.branchId,
        password: after_,
      }),
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));

    const withNew = await loginAs(email, after_);
    assert.equal(withNew.status, 200, `the reset password did not work: ${JSON.stringify(withNew.body)}`);

    /*
     * The superseded password must not sign anyone in any more — this is the
     * whole reason an admin resets rather than deletes, and a reset that left the
     * old credential live would mean the person who was let go still has a way in.
     */
    const withOld = await loginAs(email, before);
    assertRefusedFor(withOld, before);

    // Leave the admin's session in place for the next test.
    // (the session is restored by the afterEach hook)
  });

  it('leaves the password alone when an edit omits it', async (context) => {
    if (skipUnlessWritesAllowed(context, 'password preserved on edit')) return;
    if (skipIfUnauthenticated(context, 'password preserved on edit')) return;

    /*
     * The Users dialog sends no `password` field when the box is left blank, and
     * the store drops an empty string before it submits — so `undefined` is the
     * normal shape of "I only changed the job title". PATCH passing
     * `password: undefined` through to Supabase would be the difference between
     * renaming somebody and silently locking them out.
     */
    const password = uniquePassword();
    const { response, email } = await createUser(password, await anyBranchId());
    const created = dataOf(response);

    const renamed = await request<CreatedUser>(`/users/${created.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'Renamed Without Password',
        email,
        phone: '',
        role: 'staff',
        position: 'Counter',
        branchId: created.branchId,
      }),
    });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal(dataOf(renamed).name, 'Renamed Without Password');

    const signedIn = await loginAs(email, password);
    assert.equal(signedIn.status, 200, `the original password stopped working after a name-only edit: ${JSON.stringify(signedIn.body)}`);
    // (the session is restored by the afterEach hook)
  });
});

describe('password acceptance — the boundaries the rule allows', () => {
  /*
   * The tests in `usersRoutePassword.test.ts` prove one character below the floor
   * is refused. These prove the floor itself is accepted, which is the half a
   * validation suite usually forgets: an off-by-one that rejects
   * `PASSWORD_MIN_LENGTH` passes every "too short" test ever written.
   *
   * The numbers are imported from the policy rather than written as `8` and `72`,
   * so changing the constant moves these tests with it — they are asserting the
   * boundary, not a literal.
   */

  /** Exactly at the floor: eight distinct characters, nothing on the blocklist. */
  const AT_FLOOR = 'Copier9x';

  /** Exactly at the ceiling: repeated to land precisely on the limit. */
  const atCeiling = (): string => 'Copier-Room-9am!'.repeat(6).slice(0, PASSWORD_MAX_LENGTH);

  before(async () => {
    if (!adminEmail || !adminPassword) return;
    if (!adminCookieHeader) {
      const admin = await loginAs(adminEmail, adminPassword);
      assert.equal(admin.status, 200, JSON.stringify(admin.body));
      adminCookieHeader = cookieHeader;
    }
  });

  // Same reason as the block above: these tests sign in as the accounts they
  // create, and the cleanup DELETE below needs the admin's cookie back.
  afterEach(() => {
    if (adminCookieHeader) cookieHeader = adminCookieHeader;
  });

  after(async () => {
    for (const id of createdUserIds.splice(0)) {
      const response = await request(`/users/${id}`, { method: 'DELETE' });
      assert.equal(response.status, 204, `failed to clean up user ${id}: ${JSON.stringify(response.body)}`);
    }
  });

  it(`accepts a password of exactly ${PASSWORD_MIN_LENGTH} characters`, async (context) => {
    if (skipUnlessWritesAllowed(context, 'minimum length is inclusive')) return;
    if (skipIfUnauthenticated(context, 'minimum length is inclusive')) return;

    assert.equal(AT_FLOOR.length, PASSWORD_MIN_LENGTH, 'the fixture drifted off the boundary');

    const { response, email } = await createUser(AT_FLOOR, await anyBranchId());
    assert.equal(response.status, 201, `the floor itself was refused: ${JSON.stringify(response.body)}`);

    const signedIn = await loginAs(email, AT_FLOOR);
    assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
    // (the session is restored by the afterEach hook)
  });

  it(`accepts a password of exactly ${PASSWORD_MAX_LENGTH} characters`, async (context) => {
    if (skipUnlessWritesAllowed(context, 'maximum length is inclusive')) return;
    if (skipIfUnauthenticated(context, 'maximum length is inclusive')) return;

    const password = atCeiling();
    assert.equal(password.length, PASSWORD_MAX_LENGTH, 'the fixture drifted off the boundary');

    /*
     * This one is worth more than the floor. The ceiling exists because Supabase
     * hashes with bcrypt, which ignores everything past the 72nd **byte** — so a
     * password of exactly 72 is the longest that is not silently truncated. A test
     * that only ever set shorter passwords would not notice if the cap moved and
     * two different passwords started hashing to the same value.
     */
    const { response, email } = await createUser(password, await anyBranchId());
    assert.equal(response.status, 201, `the ceiling itself was refused: ${JSON.stringify(response.body)}`);

    const signedIn = await loginAs(email, password);
    assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
    // (the session is restored by the afterEach hook)
  });
});
