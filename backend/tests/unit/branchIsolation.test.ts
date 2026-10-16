import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRowBelongsToBranch, getCallerBranch } from '../../src/shared/branchContext.js';
import { assertAppError } from './helpers/assertAppError.js';
import { FakeSupabase, createFakeSupabase } from './helpers/fakeSupabase.js';

/**
 * The two functions every branch-owned route rests on, in one file.
 *
 * ### Why one file rather than three
 *
 * `getCallerBranch` answers "whose data is this request about?" and
 * `assertRowBelongsToBranch` is the refusal point for the entry points that act
 * on a row **by id alone**. They were three files — `branchContext`,
 * `headOfficeBoundary` and `branchRowOwnership` — which each paid a full Node
 * process start and module-graph load to prove one file's worth of behaviour.
 *
 * They belong together because they are the same subject seen from two angles:
 * the boundary this system enforces between two shops, and the two ways it is
 * enforced — choosing a branch, and refusing a row that is not yours. The
 * section boundaries are marked and every original doc comment is preserved.
 */

/** The caller's own branch, as `getCallerBranch` resolves it. */
const CALLER_BRANCH = 'branch-balayan';

/** The other shop. Spelled the same in every section below. */
const OTHER_BRANCH = 'branch-nasugbu';

/**
 * The same branch as `CALLER_BRANCH`, named as the head-office section names it.
 *
 * The two sections were written separately and each named the caller's branch for
 * its own argument; the values are identical, so both names are kept rather than
 * rewriting one section's prose to match the other.
 */
const OWN_BRANCH = 'branch-balayan';

/* ─────────────────────────────────────────────────────────────────────────────
 * From branchContext.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/*
 * `getCallerBranch` is what every branch-owned route calls to answer "whose
 * data is this request about?". It is one line, and it is the line the whole
 * separation rests on: if it fell back to a default branch instead of refusing,
 * a profile with no branch — an unmigrated account, a provisioning mistake —
 * would quietly file orders, stock and customers into whichever shop happened
 * to be the default. The write would succeed, so nothing would look wrong.
 *
 * It is therefore tested for the two things that matter: it returns the
 * caller's own branch, and it refuses rather than substituting one.
 */

describe('getCallerBranch', () => {
  it('returns the branch on the authenticated profile', () => {
    assert.equal(getCallerBranch({ auth: { profile: { branchId: 'branch-balayan' } } }), 'branch-balayan');
  });

  it('refuses with a 403 when the profile has no branch, rather than defaulting', async () => {
    await assertAppError(
      () => Promise.resolve(getCallerBranch({ auth: { profile: { branchId: null } } })),
      403,
      'BRANCH_NOT_ASSIGNED',
    );
  });

  it('refuses when there is no auth profile at all', async () => {
    // The middleware guarantees `auth` on every route that reaches this, so an
    // absent profile means something is wrong upstream. Answering with a 403 is
    // correct; answering with a branch would be the bug this guards against.
    await assertAppError(() => Promise.resolve(getCallerBranch({})), 403, 'BRANCH_NOT_ASSIGNED');
  });

  it('ignores an empty-string branch id as firmly as a missing one', async () => {
    // A blank string is falsy but is not `null`. It must be refused too — an
    // `== null` check would let it through and write `''` as a foreign key.
    await assertAppError(
      () => Promise.resolve(getCallerBranch({ auth: { profile: { branchId: '' } } })),
      403,
      'BRANCH_NOT_ASSIGNED',
    );
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * From headOfficeBoundary.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/*
 * The head-office exception, and the half of it that does not exist.
 *
 * The governing decision is that `canViewAllBranches` is a **read-only,
 * analytics-only** exception: an owner may look at another branch's report, and
 * may never move that branch's stock, take its orders, or edit its records. This
 * file pins the enforcement of that split at the one place every branch-owned
 * route funnels through — `getCallerBranch`.
 *
 * ### Why that function is the right place to test it
 *
 * Every write route (`POST /inventory`, `POST /orders`, the stock RPCs, expense
 * and design edits) calls `getCallerBranch(request)` and uses the result as the
 * branch it acts on. The function reads **one field** — `profile.branchId` — and
 * it does not consult `profile.canViewAllBranches` at all. That is the design:
 * "may see every branch" must not become "may write to every branch", and the
 * cheapest way to guarantee that is for the write path to be structurally
 * incapable of reading the flag.
 *
 * So the tests below hold a head-office account and assert the **write** path
 * still resolves to that account's own branch. There is no parameter, header or
 * body a caller could add to change it, because the function's only input is the
 * auth context.
 *
 * ### What is deliberately not here
 *
 * The analytics *selector* — a head-office account deliberately choosing another
 * branch to read — is Phase 4. When it lands it will be a separate, explicit
 * argument on the analytics routes, and it must **not** be implemented by
 * teaching `getCallerBranch` about the flag. The last test in this file states
 * that as an executable expectation.
 */

/** A head-office account: sits in one branch, may read across all of them. */
const headOffice = { auth: { profile: { branchId: OWN_BRANCH, canViewAllBranches: true } } };

describe('head office: reads across branches, writes only its own', () => {
  it('resolves a write target to the account’s own branch, not the other shop', () => {
    // The core of the split. A head-office account operating from Balayan writes
    // to Balayan; "can view all branches" changed nothing about where the pen
    // lands.
    const target = getCallerBranch(headOffice);

    assert.equal(target, OWN_BRANCH);
    assert.notEqual(target, OTHER_BRANCH);
  });

  it('gives the same answer as for an ordinary staff account', () => {
    // Stated directly: the flag must not alter this function's result at all. If
    // a later edit made it return something "cleverer" for head office, this test
    // fails and the writer of that edit has to justify it here.
    const staff = { auth: { profile: { branchId: OWN_BRANCH, canViewAllBranches: false } } };

    assert.equal(getCallerBranch(headOffice), getCallerBranch(staff));
  });

  it('ignores the flag entirely — it is not part of the function’s input', () => {
    /*
     * `getCallerBranch` declares its parameter as `{ auth?: { profile: { branchId:
     * string | null } } }`. It has no access to `canViewAllBranches`, so even an
     * account that claims every privilege cannot widen the write target. The cast
     * here passes an object carrying the flag precisely to show it is not read.
     */
    const withFlag = getCallerBranch({
      auth: { profile: { branchId: OWN_BRANCH, canViewAllBranches: true } },
    } as Parameters<typeof getCallerBranch>[0]);

    assert.equal(withFlag, OWN_BRANCH);
  });

  it('still refuses a head-office account that has no branch', async () => {
    // "Can view all branches" is not a substitute for belonging to one. A
    // head-office profile with no branch cannot be silently filed into a default
    // shop — it is refused, exactly like any other unassigned account.
    await assertAppError(
      () =>
        Promise.resolve(
          getCallerBranch({ auth: { profile: { branchId: null, canViewAllBranches: true } } } as Parameters<
            typeof getCallerBranch
          >[0]),
        ),
      403,
      'BRANCH_NOT_ASSIGNED',
    );
  });

  it('would not widen the write path even if the selector were added naively', () => {
    /*
     * A guard against the tempting Phase 4 shortcut. The analytics selector must
     * arrive as an explicit, analytics-only argument. If someone instead teaches
     * `getCallerBranch` to honour a flag or a parameter, that change has to come
     * through this function — and this test exists to make the five tests above
     * fail loudly at that moment rather than after a cross-branch write ships.
     *
     * Asserted as a property of the source: the function's body reads
     * `profile.branchId` and nothing else.
     */
    const source = getCallerBranch.toString();

    assert.match(source, /profile\.branchId/, 'the write target must come from profile.branchId');
    assert.doesNotMatch(source, /canViewAllBranches/, 'the flag must never be consulted when choosing a write target');
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * From branchRowOwnership.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/*
 * `assertRowBelongsToBranch` is the single refusal point for the entry points
 * that act on a row **by id alone** — the money RPCs and the order-payment
 * handlers — and so cannot put the branch in their own WHERE clause. Its three
 * outcomes are all security-relevant, and each is easy to get wrong in a way no
 * other test would catch:
 *
 *   - the caller's own row passes (otherwise every legitimate action breaks);
 *   - another branch's row is refused the same way a missing row is
 *     (**404 to the client**, so an id cannot be probed for existence);
 *   - a lookup failure is a 503, not a 404 — a database blip must not be
 *     reported as "this record is gone", which would look like a successful
 *     authorization decision made on no evidence.
 *
 * The last is the subtle one. If a transient read error fell through to the
 * 404 branch, a caller would be told a record does not exist when the truth is
 * "we could not tell" — and a support engineer would chase a deletion that never
 * happened.
 */

/** Options every test shares, so a failure names the same row throughout. */
const baseOptions = {
  table: 'orders',
  id: 'order-1',
  entityLabel: 'order',
  notFoundCode: 'ORDER_NOT_FOUND',
} as const;

describe('assertRowBelongsToBranch', () => {
  it('resolves when the row belongs to the caller branch', async () => {
    const db = createFakeSupabase();
    db.onTable('orders', { data: { id: 'order-1', branch_id: CALLER_BRANCH }, error: null });

    await assertRowBelongsToBranch(db.client, { ...baseOptions, branchId: CALLER_BRANCH });
  });

  it('reads the row by id alone, and only its id and branch', async () => {
    // The check must be a narrow lookup. If it selected `*`, a caller that is
    // about to be refused would still have pulled the whole row into server
    // memory — harmless in process, but it hides the intent, and a later edit
    // could be tempted to return the row it had already fetched.
    const db = createFakeSupabase();
    db.onTable('orders', { data: { id: 'order-1', branch_id: CALLER_BRANCH }, error: null });

    await assertRowBelongsToBranch(db.client, { ...baseOptions, branchId: CALLER_BRANCH });

    const call = db.lastCall('orders', 'select');
    assert.equal(call?.columns, 'id, branch_id');
    assert.deepEqual(FakeSupabase.filtersOf(call, 'eq'), [['id', 'order-1']]);
    assert.deepEqual(call?.modes, ['maybeSingle']);
  });

  it('refuses another branch’s row with a 404, not a 403', async () => {
    /*
     * The refusal must be indistinguishable from "no such row". A 403 on an id
     * that exists and a 404 on one that does not would let a caller enumerate the
     * other branch — probe a uuid, read the status, learn whether that customer
     * or stock item exists in the shop they cannot see. For a customer, existence
     * is itself business information.
     */
    const db = createFakeSupabase();
    db.onTable('orders', { data: { id: 'order-1', branch_id: OTHER_BRANCH }, error: null });

    await assertAppError(
      () => assertRowBelongsToBranch(db.client, { ...baseOptions, branchId: CALLER_BRANCH }),
      404,
      'ORDER_NOT_FOUND',
    );
  });

  it('writes a server-side warning when refusing another branch, so support can see it', async () => {
    /*
     * The other half of the 404 decision. The plan asked for a *clear* failure
     * because a silent one "hides bugs and makes support impossible" — and that
     * concern is answered here rather than in the status code. If no warning is
     * written, this test passes only because the line above it threw; that is the
     * point: the two tests are the two halves of one contract.
     */
    const db = createFakeSupabase();
    db.onTable('orders', { data: { id: 'order-1', branch_id: OTHER_BRANCH }, error: null });

    const warnings: string[] = [];
    const originalWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: unknown) => {
      warnings.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;

    try {
      await assertAppError(
        () => assertRowBelongsToBranch(db.client, { ...baseOptions, branchId: CALLER_BRANCH }),
        404,
        'ORDER_NOT_FOUND',
      );
    } finally {
      process.stderr.write = originalWrite;
    }

    const refusal = warnings.find((line) => line.includes('Cross-branch access refused'));
    assert.ok(refusal, `Expected a cross-branch warning, received: ${warnings.join('')}`);
    const entry = JSON.parse(refusal) as Record<string, unknown>;
    assert.equal(entry.level, 'warn');
    assert.equal(entry.entity, 'order');
    assert.equal(entry.table, 'orders');
    assert.equal(entry.id, 'order-1');
    assert.equal(entry.callerBranch, CALLER_BRANCH);
    assert.equal(entry.rowBranch, OTHER_BRANCH);
  });

  it('refuses a missing row with the same 404', async () => {
    const db = createFakeSupabase();
    db.onTable('orders', { data: null, error: null });

    await assertAppError(
      () => assertRowBelongsToBranch(db.client, { ...baseOptions, branchId: CALLER_BRANCH }),
      404,
      'ORDER_NOT_FOUND',
    );
  });

  it('reports a lookup failure as a 503, not a 404', async () => {
    /*
     * A transient database error must not be reported as "this record is gone".
     * That would be a wrong authorization decision made on no evidence, and it
     * would send support chasing a deletion that never happened. The code is
     * derived by stripping `_NOT_FOUND` and appending `_LOOKUP_FAILED`, so this
     * also pins that naming rule.
     */
    const db = createFakeSupabase();
    db.onTable('orders', { data: null, error: { message: 'connection reset' } });

    const error = await assertAppError(
      () => assertRowBelongsToBranch(db.client, { ...baseOptions, branchId: CALLER_BRANCH }),
      503,
      'ORDER_LOOKUP_FAILED',
    );
    assert.equal(error.message, 'The order could not be checked.');
  });

  it('treats a row with no branch as another branch’s, never as the caller’s', async () => {
    /*
     * A row whose `branch_id` is null is an anomaly — the column is `not null`,
     * so it can only mean a pre-migration row or a broken write. The comparison
     * is `!==`, so `null` never equals the caller's branch and the row is
     * refused. A `==` or a truthiness check would let it through, and an
     * unscoped row would be readable and writable by every branch at once.
     */
    const db = createFakeSupabase();
    db.onTable('orders', { data: { id: 'order-1', branch_id: null }, error: null });

    await assertAppError(
      () => assertRowBelongsToBranch(db.client, { ...baseOptions, branchId: CALLER_BRANCH }),
      404,
      'ORDER_NOT_FOUND',
    );
  });
});
