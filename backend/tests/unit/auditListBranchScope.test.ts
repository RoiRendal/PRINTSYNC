import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { listAuditLogs } from '../../src/modules/audit/audit.service.js';
import { createFakeSupabase } from './helpers/fakeSupabase.js';

/*
 * Branch scoping of the audit list (Wave 4).
 *
 * Wave 4 gave the audit log a nullable branch, and the plan's "transparent
 * output" requirement has a server half that is easy to get subtly wrong:
 *
 *   * a branch-scoped reader is filtered to their own branch — including not
 *     being shown the unknown-branch rows, which cannot be attributed to them;
 *   * a head-office reader gets NO branch predicate at all, so the unknown rows
 *     survive. `branch_id in (<all known ids>)` looks equivalent and would drop
 *     every unknown row — which would be the third way of hiding the gap, after
 *     the backfill (leaving null) and the renderer (an explicit marker);
 *   * a reader with neither a branch nor the head-office flag cannot be
 *     attributed to a shop, and must see an EMPTY page rather than everything.
 *
 * None of this is observable from a type-check or a migration replay: it is the
 * shape of the query the service builds, so it is asserted here against the
 * recorded filters.
 */

const BALAYAN = 'b0000000-0000-0000-0000-00000000000a';
const NASUGBU = 'b0000000-0000-0000-0000-00000000000b';

/** A result row as `audit_logs` stores it, before the service maps it. */
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'audit-1',
    actor_id: null,
    action: 'order.created',
    entity_type: 'order',
    entity_id: 'order-1',
    metadata: {},
    ip_address: null,
    user_agent: null,
    branch_id: BALAYAN,
    created_at: '2026-10-11T02:00:00.000Z',
    ...overrides,
  };
}

/** The filters the service applied to `audit_logs`. */
function filtersOn(db: ReturnType<typeof createFakeSupabase>) {
  return db.lastCall('audit_logs', 'select')?.filters ?? [];
}

function branchFilter(db: ReturnType<typeof createFakeSupabase>) {
  return filtersOn(db).filter((f) => f.args[0] === 'branch_id');
}

/** Minimal tables the service reads to resolve names; all optional. */
function withLookups(db: ReturnType<typeof createFakeSupabase>) {
  db.onTable('profiles', { data: [] });
  db.onTable('branches', { data: [] });
  return db;
}

describe('modules/audit/audit.service — branch scoping of the list', () => {
  it('filters a branch-scoped reader to their own branch', async () => {
    const db = withLookups(createFakeSupabase());
    db.queueTable('audit_logs', { data: [row()], count: 1 });

    await listAuditLogs(db.client, {
      page: 1,
      pageSize: 20,
      branchId: BALAYAN,
      canViewAllBranches: false,
    });

    const applied = branchFilter(db);
    assert.equal(applied.length, 1, 'expected exactly one branch predicate');
    assert.equal(applied[0]?.method, 'eq');
    assert.deepEqual(applied[0]?.args, ['branch_id', BALAYAN]);
  });

  /**
   * NEGATIVE, and the subtlest rule of the wave.
   *
   * Head office must be able to SEE the unknown rows, and the only way to include
   * them is to not filter on `branch_id` at all. This asserts the predicate is
   * absent — so a later "tidy-up" that replaced it with `in (<all branch ids>)`,
   * which reads as equivalent and is not, would fail here.
   */
  it('applies NO branch predicate for head office, so unknown rows survive', async () => {
    const db = withLookups(createFakeSupabase());
    db.queueTable('audit_logs', {
      data: [row({ branch_id: BALAYAN }), row({ branch_id: null })],
      count: 2,
    });

    const result = await listAuditLogs(db.client, {
      page: 1,
      pageSize: 20,
      branchId: BALAYAN,
      canViewAllBranches: true,
    });

    assert.deepEqual(branchFilter(db), [], 'head office must not be branch-filtered');
    // And the null-branch row is really carried through, not dropped in the map.
    assert.equal(result.items.length, 2);
    assert.equal(result.items[1]?.branchId, null);
    assert.equal(result.items[1]?.branchName, null);
  });

  it('also withholds the predicate when head office has no branch of their own', async () => {
    // Head office is identified by the flag, not by holding a branch. An account
    // with the flag and a null branch must still see everything.
    const db = withLookups(createFakeSupabase());
    db.queueTable('audit_logs', { data: [row({ branch_id: null })], count: 1 });

    const result = await listAuditLogs(db.client, {
      page: 1,
      pageSize: 20,
      branchId: null,
      canViewAllBranches: true,
    });

    assert.deepEqual(branchFilter(db), []);
    assert.equal(result.items[0]?.branchId, null);
  });

  /**
   * NEGATIVE. An account with neither a branch nor the flag cannot be attributed
   * to a shop. Letting the predicate fall away would show them the whole
   * company's log — the failure this branch exists to prevent — so the service
   * scopes to a uuid no row can equal and returns an empty page.
   */
  it('shows nothing to a reader with no branch and no head-office flag', async () => {
    const db = withLookups(createFakeSupabase());
    db.queueTable('audit_logs', { data: [], count: 0 });

    const result = await listAuditLogs(db.client, {
      page: 1,
      pageSize: 20,
      branchId: null,
      canViewAllBranches: false,
    });

    const applied = branchFilter(db);
    assert.equal(applied.length, 1, 'the predicate must still be present');
    assert.equal(applied[0]?.method, 'eq');
    // Not a dropped filter, not a null comparison — a value nothing can equal.
    assert.notEqual(applied[0]?.args[1], null);
    assert.match(String(applied[0]?.args[1]), /^[0-9a-f-]{36}$/i);
    assert.equal(result.items.length, 0);
  });

  it('reports the row\'s branch id alongside the resolved branch name', async () => {
    const db = createFakeSupabase();
    db.onTable('profiles', { data: [] });
    db.onTable('branches', { data: [{ id: NASUGBU, name: 'Nasugbu' }] });
    db.queueTable('audit_logs', { data: [row({ branch_id: NASUGBU })], count: 1 });

    const result = await listAuditLogs(db.client, {
      page: 1,
      pageSize: 20,
      branchId: NASUGBU,
      canViewAllBranches: false,
    });

    assert.equal(result.items[0]?.branchId, NASUGBU);
    assert.equal(result.items[0]?.branchName, 'Nasugbu');
  });

  it('falls back to the raw id when a branch name cannot be resolved', async () => {
    // Best-effort lookup, like the actor and entity names. The row still reports
    // its branch id — a name lookup failure must never turn a known branch into
    // "unknown", which is a different and false claim.
    const db = createFakeSupabase();
    db.onTable('profiles', { data: [] });
    db.onTable('branches', { data: [], error: { message: 'unavailable' } });
    db.queueTable('audit_logs', { data: [row({ branch_id: BALAYAN })], count: 1 });

    const result = await listAuditLogs(db.client, {
      page: 1,
      pageSize: 20,
      branchId: BALAYAN,
      canViewAllBranches: false,
    });

    assert.equal(result.items[0]?.branchId, BALAYAN);
    assert.equal(result.items[0]?.branchName, null);
  });
});
