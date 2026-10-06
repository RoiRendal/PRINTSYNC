import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { loadInChunks, IN_FILTER_CHUNK_SIZE } from '../../src/shared/chunkedQuery.js';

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
