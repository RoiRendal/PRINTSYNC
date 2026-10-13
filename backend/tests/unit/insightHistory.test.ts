import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  deleteInsightReport,
  listInsightHistory,
  saveInsightReport,
} from '../../src/modules/analytics/insightHistory.service.js';
import type { InsightReport } from '@printsync/shared-types';
import { assertAppError } from './helpers/assertAppError.js';
import { createFakeSupabase } from './helpers/fakeSupabase.js';

/*
 * Branch scoping and the write shape of the insight history.
 *
 * The history table is the database half of the insight panels, and the part
 * that can be subtly wrong without any type-check noticing is the SCOPE — the
 * same requirement the audit list carries:
 *
 *   * a request about one branch is filtered to that branch, so a manager
 *     never reads another shop's reports;
 *   * the combined (all-branches) view is `branch_id is null` — NOT "no
 *     predicate". A null scope is a real answer ("the reports generated in the
 *     combined view"), and dropping the predicate would silently widen it to
 *     every branch's rows, which is a leak wearing the costume of a default;
 *   * a delete is scoped the same way — the branch rides inside the DELETE's
 *     predicate, so another branch's id matches nothing and is answered with
 *     the 404 a missing id gets.
 *
 * These assert the shape of the queries the service builds, recorded by the
 * fake — a wrong scope still returns rows, so only the recorded filters can
 * reveal it.
 */

const BALAYAN = 'b0000000-0000-0000-0000-00000000000a';

const REPORT: InsightReport = {
  overview: 'Revenue rose week over week.',
  keyFindings: ['The leader doubled its units.', 'Two items stalled.', 'The newest week is still running.'],
  riskWatchout: 'The current week is a partial period.',
  recommendedAction: 'Restock the leading product.',
  confidence: 82.5,
};

/** A row as `insight_reports` stores it, before the service maps it. */
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'insight-1',
    branch_id: BALAYAN,
    feature: 'sales',
    report: REPORT,
    created_by: 'profile-1',
    created_at: '2026-10-12T02:00:00.000Z',
    ...overrides,
  };
}

/** The filters the service applied to `insight_reports`. */
function filtersOn(db: ReturnType<typeof createFakeSupabase>, kind: 'select' | 'delete') {
  return db.lastCall('insight_reports', kind)?.filters ?? [];
}

function branchFilter(db: ReturnType<typeof createFakeSupabase>, kind: 'select' | 'delete') {
  return filtersOn(db, kind).filter((f) => f.args[0] === 'branch_id');
}

function withLookups(db: ReturnType<typeof createFakeSupabase>) {
  db.onTable('profiles', { data: [] });
  return db;
}

describe('modules/analytics/insightHistory.service — the write', () => {
  it('stamps the row with the resolved branch, the feature and the actor', async () => {
    const db = createFakeSupabase();
    db.queueTable('insight_reports', { data: row() });

    const saved = await saveInsightReport(db.client, {
      feature: 'sales',
      report: REPORT,
      branchScope: BALAYAN,
      createdBy: 'profile-1',
    });

    const insert = db.lastCall('insight_reports', 'insert');
    assert.deepEqual(insert?.payload, {
      branch_id: BALAYAN,
      feature: 'sales',
      report: REPORT,
      created_by: 'profile-1',
    });
    assert.equal(saved.id, 'insight-1');
    assert.equal(saved.branchId, BALAYAN);
    assert.equal(saved.createdAt, '2026-10-12T02:00:00.000Z');
  });

  it('stores the combined view as a null branch rather than guessing one', async () => {
    const db = createFakeSupabase();
    db.queueTable('insight_reports', { data: row({ branch_id: null }) });

    await saveInsightReport(db.client, {
      feature: 'forecast',
      report: REPORT,
      branchScope: null,
      createdBy: 'profile-1',
    });

    const insert = db.lastCall('insight_reports', 'insert')?.payload as Record<string, unknown>;
    assert.equal(insert?.branch_id, null, 'a combined-view report keeps a null branch');
  });

  it('fails the request when the row cannot be stored', async () => {
    const db = createFakeSupabase();
    db.queueTable('insight_reports', { error: { message: 'constraint violation' } });

    await assertAppError(
      () =>
        saveInsightReport(db.client, {
          feature: 'sales',
          report: REPORT,
          branchScope: BALAYAN,
          createdBy: 'profile-1',
        }),
      503,
      'INSIGHT_HISTORY_WRITE_FAILED',
    );
  });
});

describe('modules/analytics/insightHistory.service — the list scope', () => {
  it('filters a branch scope to that branch', async () => {
    const db = withLookups(createFakeSupabase());
    db.queueTable('insight_reports', { data: [row()], count: 1 });

    await listInsightHistory(db.client, {
      feature: 'sales',
      page: 1,
      pageSize: 20,
      branchScope: BALAYAN,
    });

    const applied = branchFilter(db, 'select');
    assert.equal(applied.length, 1, 'expected exactly one branch predicate');
    assert.equal(applied[0]?.method, 'eq');
    assert.deepEqual(applied[0]?.args, ['branch_id', BALAYAN]);
  });

  it('answers a combined scope with `is null`, never with no predicate at all', async () => {
    // The trap this pins: a null scope is "the reports generated in the
    // combined view", and the tempting shortcut — omitting the predicate —
    // would answer with every branch's rows instead.
    const db = withLookups(createFakeSupabase());
    db.queueTable('insight_reports', { data: [row({ branch_id: null })], count: 1 });

    await listInsightHistory(db.client, {
      feature: 'sales',
      page: 1,
      pageSize: 20,
      branchScope: null,
    });

    const applied = branchFilter(db, 'select');
    assert.equal(applied.length, 1, 'a null scope is still a predicate');
    assert.equal(applied[0]?.method, 'is');
    assert.deepEqual(applied[0]?.args, ['branch_id', null]);
  });

  it('always filters by feature, orders newest first with an id tiebreaker, and pages', async () => {
    const db = withLookups(createFakeSupabase());
    db.queueTable('insight_reports', { data: [row()], count: 31 });

    const result = await listInsightHistory(db.client, {
      feature: 'trend',
      page: 2,
      pageSize: 20,
      branchScope: BALAYAN,
    });

    const filters = filtersOn(db, 'select');
    const feature = filters.filter((f) => f.args[0] === 'feature');
    assert.deepEqual(feature[0]?.args, ['feature', 'trend']);

    // Newest first, and a unique tiebreaker — offset paging over a sort with
    // duplicates can return one row twice and skip another.
    const orders = filters.filter((f) => f.method === 'order');
    assert.deepEqual(orders.map((f) => f.args[0]), ['created_at', 'id']);
    assert.deepEqual(orders[0]?.args[1], { ascending: false });

    const range = filters.find((f) => f.method === 'range');
    assert.deepEqual(range?.args, [20, 39]);

    assert.equal(result.total, 31);
    assert.equal(result.page, 2);
    assert.equal(result.pageSize, 20);
  });

  it('resolves the generator\'s name at read time, best-effort', async () => {
    const db = createFakeSupabase();
    db.onTable('profiles', { data: [{ id: 'profile-1', name: 'Grantly' }] });
    db.queueTable('insight_reports', { data: [row()], count: 1 });

    const result = await listInsightHistory(db.client, {
      feature: 'sales',
      page: 1,
      pageSize: 20,
      branchScope: BALAYAN,
    });

    assert.equal(result.items[0]?.createdByName, 'Grantly');
  });

  it('still returns the rows when the name lookup fails', async () => {
    const db = createFakeSupabase();
    db.onTable('profiles', { error: { message: 'profiles unavailable' } });
    db.queueTable('insight_reports', { data: [row()], count: 1 });

    const result = await listInsightHistory(db.client, {
      feature: 'sales',
      page: 1,
      pageSize: 20,
      branchScope: BALAYAN,
    });

    assert.equal(result.items.length, 1);
    assert.equal(result.items[0]?.createdByName, null);
  });

  it('surfaces a failed read as a 503 rather than an empty page', async () => {
    const db = withLookups(createFakeSupabase());
    db.queueTable('insight_reports', { error: { message: 'connection dropped' } });

    await assertAppError(
      () =>
        listInsightHistory(db.client, {
          feature: 'sales',
          page: 1,
          pageSize: 20,
          branchScope: BALAYAN,
        }),
      503,
      'INSIGHT_HISTORY_LOOKUP_FAILED',
    );
  });
});

describe('modules/analytics/insightHistory.service — the search', () => {
  /** The `or` expression the service built, or null when it built none. */
  function searchExpression(db: ReturnType<typeof createFakeSupabase>) {
    const call = filtersOn(db, 'select').find((f) => f.method === 'or');
    return call ? String(call.args[0]) : null;
  }

  it('searches the report\'s own words, across every text field', async () => {
    const db = withLookups(createFakeSupabase());
    db.queueTable('insight_reports', { data: [row()], count: 1 });

    await listInsightHistory(db.client, {
      feature: 'sales',
      page: 1,
      pageSize: 20,
      branchScope: BALAYAN,
      search: 'restock',
    });

    const expression = searchExpression(db);
    // The findings and the recommendation are why this is an `or` at all: the
    // specific word a manager remembers is rarely in the one-line overview.
    for (const path of ['overview', 'keyFindings', 'riskWatchout', 'recommendedAction']) {
      assert.ok(expression?.includes(`report->>${path}.ilike.`), `expected the ${path} path in: ${String(expression)}`);
    }
    assert.ok(expression?.includes('*restock*'), String(expression));
  });

  it('escapes LIKE metacharacters so a % cannot match everything', async () => {
    // Proved against the live database: unescaped, `%` matched rows containing
    // no percent sign at all. The expression is the only place a test can see
    // the escaping — an unescaped pattern still matches something.
    const db = withLookups(createFakeSupabase());
    db.queueTable('insight_reports', { data: [], count: 0 });

    await listInsightHistory(db.client, {
      feature: 'sales',
      page: 1,
      pageSize: 20,
      branchScope: BALAYAN,
      search: '50% off_sale',
    });

    const expression = searchExpression(db);
    assert.ok(expression?.includes('*50\\% off\\_sale*'), String(expression));
  });

  it('quotes the term so a comma cannot break the or expression', async () => {
    const db = withLookups(createFakeSupabase());
    db.queueTable('insight_reports', { data: [], count: 0 });

    await listInsightHistory(db.client, {
      feature: 'sales',
      page: 1,
      pageSize: 20,
      branchScope: BALAYAN,
      search: 'revenue, profit',
    });

    const expression = searchExpression(db);
    // Quoted, and still four paths — an unquoted comma would have split the
    // expression and silently dropped the later paths.
    assert.ok(expression?.includes('"*revenue, profit*"'), String(expression));
    assert.equal((expression?.match(/ilike/g) ?? []).length, 4, String(expression));
  });

  it('treats a blank search as no search at all', async () => {
    const db = withLookups(createFakeSupabase());
    db.queueTable('insight_reports', { data: [], count: 0 });

    await listInsightHistory(db.client, {
      feature: 'sales',
      page: 1,
      pageSize: 20,
      branchScope: BALAYAN,
      search: '   ',
    });

    // Not "match nothing": an empty box means the reader is not searching.
    assert.equal(searchExpression(db), null);
  });

  it('keeps the branch predicate when a search is present', async () => {
    // The two filters are independent, and the scope is the one that must never
    // be dropped — a search narrows what a reader may see, never widens it.
    const db = withLookups(createFakeSupabase());
    db.queueTable('insight_reports', { data: [row()], count: 1 });

    await listInsightHistory(db.client, {
      feature: 'sales',
      page: 1,
      pageSize: 20,
      branchScope: BALAYAN,
      search: 'restock',
    });

    const branch = branchFilter(db, 'select');
    assert.equal(branch.length, 1);
    assert.deepEqual(branch[0]?.args, ['branch_id', BALAYAN]);
    assert.ok(searchExpression(db) !== null);
  });
});

describe('modules/analytics/insightHistory.service — the delete', () => {
  it('deletes one row by id, with the branch in the predicate', async () => {
    const db = createFakeSupabase();
    db.queueTable('insight_reports', { data: [], count: 1 });

    await deleteInsightReport(db.client, { id: 'insight-1', branchScope: BALAYAN });

    const filters = filtersOn(db, 'delete');
    const branch = filters.filter((f) => f.args[0] === 'branch_id');
    assert.equal(branch.length, 1, 'the branch rides inside the DELETE');
    assert.deepEqual(branch[0]?.args, ['branch_id', BALAYAN]);
    const id = filters.filter((f) => f.args[0] === 'id');
    assert.deepEqual(id[0]?.args, ['id', 'insight-1']);
  });

  it('scopes a combined-view delete to the combined rows only', async () => {
    const db = createFakeSupabase();
    db.queueTable('insight_reports', { data: [], count: 1 });

    await deleteInsightReport(db.client, { id: 'insight-1', branchScope: null });

    const branch = branchFilter(db, 'delete');
    assert.equal(branch[0]?.method, 'is');
    assert.deepEqual(branch[0]?.args, ['branch_id', null]);
  });

  it('refuses with a 404 when the id matches nothing in the scope', async () => {
    // Another branch's row, or a deleted one: the predicate matches nothing,
    // and that is answered like a missing id rather than with a success.
    const db = createFakeSupabase();
    db.queueTable('insight_reports', { data: [], count: 0 });

    await assertAppError(
      () => deleteInsightReport(db.client, { id: 'insight-1', branchScope: BALAYAN }),
      404,
      'INSIGHT_NOT_FOUND',
    );
  });

  it('surfaces a failed delete as a 503', async () => {
    const db = createFakeSupabase();
    db.queueTable('insight_reports', { error: { message: 'delete refused' } });

    await assertAppError(
      () => deleteInsightReport(db.client, { id: 'insight-1', branchScope: BALAYAN }),
      503,
      'INSIGHT_HISTORY_DELETE_FAILED',
    );
  });
});
