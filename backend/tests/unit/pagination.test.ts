import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { loadInChunks, IN_FILTER_CHUNK_SIZE } from '../../src/shared/chunkedQuery.js';
import {
  calculateRange,
  createPaginatedResponse,
  fetchAllPages,
  parsePaginationQuery,
  EXPORT_PAGE_SIZE,
} from '../../src/shared/pagination.js';
import { assertAppError } from './helpers/assertAppError.js';

/**
 * The two helpers that exist because PostgREST truncates silently at 1,000 rows.
 *
 * ### Why one file rather than two
 *
 * `pagination` and `chunkedQuery` were two files that each paid a full Node
 * process start and module-graph load. They are one subject: `pagination` pages a
 * list the client asked for, and `chunkedQuery` splits an `in (...)` filter so a
 * single request never crosses PostgREST's header budget. Both are the same
 * defence against the same ceiling, and a reader who changes one should see the
 * other.
 *
 * `chunkedQuery`'s section is at the end, marked, with its original doc comment
 * intact.
 */

describe('shared/pagination', () => {
  describe('parsePaginationQuery', () => {
    it('defaults to page 1 and limit 20 when nothing is supplied', () => {
      assert.deepEqual(parsePaginationQuery({}), { page: 1, limit: 20 });
    });

    it('coerces query-string values, which always arrive as strings', () => {
      assert.deepEqual(parsePaginationQuery({ page: '3', limit: '50' }), { page: 3, limit: 50 });
    });

    it('ignores unrelated query parameters', () => {
      assert.deepEqual(parsePaginationQuery({ page: '2', limit: '10', search: 'banner', sort: 'name' }), {
        page: 2,
        limit: 10,
      });
    });

    it('accepts the documented boundaries', () => {
      assert.deepEqual(parsePaginationQuery({ page: 1, limit: 1 }), { page: 1, limit: 1 });
      assert.deepEqual(parsePaginationQuery({ page: '1', limit: '100' }), { page: 1, limit: 100 });
    });

    it('rejects a page below 1', async () => {
      await assertAppError(async () => parsePaginationQuery({ page: '0' }), 400, 'INVALID_PAGINATION');
      await assertAppError(async () => parsePaginationQuery({ page: '-4' }), 400, 'INVALID_PAGINATION');
    });

    it('rejects a limit outside 1..100', async () => {
      await assertAppError(async () => parsePaginationQuery({ limit: '0' }), 400, 'INVALID_PAGINATION');
      await assertAppError(async () => parsePaginationQuery({ limit: '101' }), 400, 'INVALID_PAGINATION');
    });

    it('rejects non-numeric and fractional values', async () => {
      await assertAppError(async () => parsePaginationQuery({ page: 'abc' }), 400, 'INVALID_PAGINATION');
      await assertAppError(async () => parsePaginationQuery({ limit: '2.5' }), 400, 'INVALID_PAGINATION');
    });

    it('rejects malformed query objects', async () => {
      await assertAppError(async () => parsePaginationQuery(null), 400, 'INVALID_PAGINATION');
      await assertAppError(async () => parsePaginationQuery('page=1'), 400, 'INVALID_PAGINATION');
    });
  });

  describe('calculateRange', () => {
    it('produces an inclusive range for the first page', () => {
      assert.deepEqual(calculateRange(1, 20), { start: 0, end: 19 });
    });

    it('offsets subsequent pages by the page size', () => {
      assert.deepEqual(calculateRange(2, 20), { start: 20, end: 39 });
      assert.deepEqual(calculateRange(3, 10), { start: 20, end: 29 });
    });

    it('handles a page size of one', () => {
      assert.deepEqual(calculateRange(5, 1), { start: 4, end: 4 });
    });

    it('always spans exactly `limit` rows', () => {
      for (const limit of [1, 5, 20, 100]) {
        const { start, end } = calculateRange(7, limit);
        assert.equal(end - start + 1, limit, `limit ${limit}`);
      }
    });
  });

  describe('createPaginatedResponse', () => {
    it('wraps rows in the pagination envelope', () => {
      const rows = [{ id: 'a' }, { id: 'b' }];

      assert.deepEqual(createPaginatedResponse(rows, 42, 2, 20), {
        data: rows,
        total: 42,
        page: 2,
        limit: 20,
      });
    });

    it('supports an empty result set', () => {
      assert.deepEqual(createPaginatedResponse([], 0, 1, 20), { data: [], total: 0, page: 1, limit: 20 });
    });
  });

  /**
   * The export path. PostgREST silently stops at 1,000 rows, so an export has
   * to page explicitly — otherwise a backup quietly loses everything past the
   * first page and reports success.
   */
  describe('fetchAllPages', () => {
    /** A loader that hands out `total` rows in pages of `pageSize`. */
    function tableLoader(total: number, pageSize: number) {
      const ranges: Array<[number, number]> = [];
      const load = async (start: number, end: number): Promise<string[]> => {
        ranges.push([start, end]);
        const available = Math.max(0, Math.min(pageSize, total - start));
        return Array.from({ length: available }, (_, index) => `row-${start + index}`);
      };
      return { load, ranges };
    }

    it('keeps paging past the first page until the table runs out', async () => {
      const { load } = tableLoader(2_400, 1_000);

      const rows = await fetchAllPages(load, 1_000);

      assert.equal(rows.length, 2_400);
    });

    it('returns every row exactly once, in order', async () => {
      const { load } = tableLoader(2_400, 1_000);

      const rows = await fetchAllPages(load, 1_000);

      assert.equal(rows[0], 'row-0');
      assert.equal(rows[2_399], 'row-2399');
      assert.equal(new Set(rows).size, 2_400, 'no row may be returned twice');
    });

    it('requests contiguous, non-overlapping ranges', async () => {
      const { load, ranges } = tableLoader(2_400, 1_000);

      await fetchAllPages(load, 1_000);

      assert.deepEqual(ranges, [
        [0, 999],
        [1_000, 1_999],
        [2_000, 2_999],
      ]);
    });

    // The whole point: 1,000 rows is exactly where an un-ranged read would have
    // stopped. A table of 1,000 or 1,400 must not come back as 1,000.
    it('does not stop at the PostgREST ceiling', async () => {
      const { load } = tableLoader(1_400, EXPORT_PAGE_SIZE);

      const rows = await fetchAllPages(load);

      assert.equal(rows.length, 1_400);
    });

    it('stops after one request when the first page is already short', async () => {
      const { load, ranges } = tableLoader(7, 1_000);

      const rows = await fetchAllPages(load, 1_000);

      assert.equal(rows.length, 7);
      assert.equal(ranges.length, 1, 'no second request for a short first page');
    });

    it('makes no request for an empty table', async () => {
      const { load, ranges } = tableLoader(0, 1_000);

      assert.deepEqual(await fetchAllPages(load, 1_000), []);
      assert.equal(ranges.length, 1, 'still one request — you cannot know it is empty otherwise');
    });

    it('refuses to spin forever when no page is ever short', async () => {
      const endless = async (): Promise<string[]> => Array.from({ length: 10 }, () => 'row');

      await assertAppError(async () => fetchAllPages(endless, 10, 3), 503, 'EXPORT_TOO_LARGE');
    });

    it('lets a page failure reach the caller', async () => {
      await assert.rejects(
        fetchAllPages(async () => {
          throw new Error('fetch failed');
        }, 10),
        /fetch failed/,
      );
    });
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * From chunkedQuery.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

const ids = (count: number) => Array.from({ length: count }, (_, index) => `id-${index}`);

describe('shared/chunkedQuery', () => {
  it('hands over every id exactly once, in order', async () => {
    const seen: string[] = [];
    const rows = await loadInChunks(ids(450), async (chunk) => {
      seen.push(...chunk);
      return chunk.map((id) => ({ id }));
    }, 200);

    assert.equal(seen.length, 450);
    assert.deepEqual(seen, ids(450));
    assert.equal(rows.length, 450);
  });

  it('splits at the chunk size, not at the row count', async () => {
    const sizes: number[] = [];
    await loadInChunks(ids(450), async (chunk) => {
      sizes.push(chunk.length);
      return [];
    }, 200);

    // 450 ids at 200 per request: 200, 200, 50.
    assert.deepEqual(sizes, [200, 200, 50]);
  });

  it('concatenates the rows from every chunk', async () => {
    const rows = await loadInChunks(ids(5), async (chunk) => chunk, 2);

    assert.deepEqual(rows, ['id-0', 'id-1', 'id-2', 'id-3', 'id-4']);
  });

  it('makes no request at all for an empty id list', async () => {
    let calls = 0;
    await loadInChunks([], async () => {
      calls += 1;
      return [];
    });

    assert.equal(calls, 0);
  });

  it('lets a chunk reject, so a real query error still reaches the caller', async () => {
    await assert.rejects(
      loadInChunks(ids(4), async () => {
        throw new Error('fetch failed');
      }, 2),
      /fetch failed/,
    );
  });

  // The whole point of the helper: 500 ids in one request blows PostgREST's
  // ~16 KB header budget, so no single chunk may come close to it.
  it('keeps the default chunk below the size measured to fail', () => {
    assert.ok(
      IN_FILTER_CHUNK_SIZE <= 200,
      `default chunk ${IN_FILTER_CHUNK_SIZE} must stay at or under the measured-safe 200`,
    );
  });
});
