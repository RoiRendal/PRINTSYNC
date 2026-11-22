import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteInsightReport, listInsightHistory } from './insightHistory.service.js';

type Filter = { method: string; column: string; value: unknown };

function fakeSupabase(response: { data: unknown[] | null; count: number | null; error: null }) {
  const filters: Filter[] = [];
  const query: Record<string, unknown> = {};
  for (const method of ['select', 'order', 'range', 'or', 'delete']) {
    query[method] = () => {
      if (method === 'delete') return query;
      return query;
    };
  }
  for (const method of ['eq', 'is']) {
    query[method] = (column: string, value: unknown) => {
      filters.push({ method, column, value });
      return query;
    };
  }
  query.then = (resolve: (value: typeof response) => unknown) => Promise.resolve(response).then(resolve);
  return { client: { from: () => query } as never, filters };
}

test('all-branches insight history includes records from every branch', async () => {
  const fake = fakeSupabase({ data: [], count: 0, error: null });

  await listInsightHistory(fake.client, {
    feature: 'sales', page: 1, pageSize: 20, branchScope: null,
  });

  assert.ok(!fake.filters.some(({ column }) => column === 'branch_id'));
});

test('branch-scoped insight history remains pinned to its branch', async () => {
  const fake = fakeSupabase({ data: [], count: 0, error: null });

  await listInsightHistory(fake.client, {
    feature: 'trend', page: 1, pageSize: 20, branchScope: 'balayan-id',
  });

  assert.deepEqual(fake.filters.find(({ column }) => column === 'branch_id'), {
    method: 'eq', column: 'branch_id', value: 'balayan-id',
  });
});

test('all-branches deletion targets only the requested insight id', async () => {
  const fake = fakeSupabase({ data: [], count: 1, error: null });

  await deleteInsightReport(fake.client, { id: 'report-id', branchScope: null });

  assert.deepEqual(fake.filters, [{ method: 'eq', column: 'id', value: 'report-id' }]);
});

test('branch-scoped deletion cannot target a report from another branch', async () => {
  const fake = fakeSupabase({ data: [], count: 1, error: null });

  await deleteInsightReport(fake.client, { id: 'report-id', branchScope: 'balayan-id' });

  assert.deepEqual(fake.filters, [
    { method: 'eq', column: 'id', value: 'report-id' },
    { method: 'eq', column: 'branch_id', value: 'balayan-id' },
  ]);
});
