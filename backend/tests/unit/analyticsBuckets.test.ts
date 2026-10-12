import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { getSalesTimeline } from '../../src/modules/analytics/analytics.service.js';
import { resetShopTimeZoneCache } from '../../src/shared/shopClock.js';
import { createFakeSupabase } from './helpers/fakeSupabase.js';

/**
 * Bucket labels are the options the Comparative Sales Performance section puts
 * in its Timeline A / Timeline B dropdowns, so a mislabelled bucket is a wrong
 * option in that dropdown — not a cosmetic slip. The section's period switcher
 * asks for a bucket size (a week, a month, a year) and the reader compares two
 * of whatever comes back.
 *
 * `month` and `year` are the new granularities. Before they existed the
 * switcher offered the next size down instead: "monthly" listed weeks
 * ("2026 W05") and "yearly" listed quarters, because those were the only
 * buckets the service could produce. These tests pin what each granularity
 * produces, including the three that predate the change — a guarantee that the
 * older labels ("2026-02-02", "2026 W06", "2026 Q1") stay exactly as they were.
 *
 * The zone is stubbed to UTC so the fixture dates land in the day they name.
 */

const RANGE = { from: '2025-11-01', to: '2026-09-30' };
const BRANCH_ID = '11111111-1111-4111-8111-111111111111';

/** Stub the transaction read with `rows` and the zone read with UTC. */
function timelineOf(rows: Array<{ total: number; created_at: string }>) {
  const fake = createFakeSupabase()
    .onTable('sales_transactions', { data: rows })
    .onTable('business_settings', { data: { time_zone: 'UTC' } });

  return (bucket: 'day' | 'week' | 'month' | 'quarter' | 'year') =>
    getSalesTimeline(fake.client, RANGE, bucket, BRANCH_ID);
}

describe('sales timeline buckets are labelled for the period they cover', () => {
  beforeEach(() => {
    // The zone is cached per branch in the module, so a case would otherwise
    // inherit whatever the previous one resolved.
    resetShopTimeZoneCache();
  });

  it('groups a month into one bucket named for the month', async () => {
    const timeline = timelineOf([
      { total: 100, created_at: '2026-02-03T02:00:00.000Z' },
      { total: 250, created_at: '2026-02-20T10:00:00.000Z' },
      { total: 400, created_at: '2026-03-05T10:00:00.000Z' },
    ]);

    const buckets = (await timeline('month')).buckets;

    assert.deepEqual(
      buckets.map((bucket) => bucket.label),
      ['February 2026', 'March 2026'],
    );
    // The month total is the sum of its sales — that is the figure the
    // comparison's "Total A" tile shows.
    assert.equal(buckets[0]?.revenue, 350);
    assert.equal(buckets[0]?.transactionCount, 2);
    assert.equal(buckets[1]?.revenue, 400);
    assert.equal(buckets[1]?.transactionCount, 1);
  });

  it('groups a year into one bucket named for the year', async () => {
    const timeline = timelineOf([
      { total: 120, created_at: '2025-11-14T06:30:00.000Z' },
      { total: 80, created_at: '2025-12-30T14:00:00.000Z' },
      { total: 500, created_at: '2026-02-02T04:15:00.000Z' },
    ]);

    const buckets = (await timeline('year')).buckets;

    assert.deepEqual(
      buckets.map((bucket) => bucket.label),
      ['2025', '2026'],
    );
    assert.equal(buckets[0]?.revenue, 200);
    assert.equal(buckets[0]?.transactionCount, 2);
    assert.equal(buckets[1]?.revenue, 500);
  });

  it('keeps December and January apart across the year boundary', async () => {
    // The boundary a naive month index merges: month 12 next to month 1 is two
    // different months in two different years, not one.
    const timeline = timelineOf([
      { total: 60, created_at: '2025-12-28T09:00:00.000Z' },
      { total: 90, created_at: '2026-01-06T09:00:00.000Z' },
    ]);

    const buckets = (await timeline('month')).buckets;

    assert.deepEqual(
      buckets.map((bucket) => bucket.label),
      ['December 2025', 'January 2026'],
    );
  });

  it('orders buckets by first sale rather than by label text', async () => {
    // "February 2026" sorts before "January 2026" alphabetically but after it
    // in time — the timeline dropdown must show chronological order.
    const timeline = timelineOf([
      { total: 10, created_at: '2026-02-02T01:00:00.000Z' },
      { total: 20, created_at: '2026-01-05T01:00:00.000Z' },
    ]);

    const buckets = (await timeline('month')).buckets;

    assert.deepEqual(
      buckets.map((bucket) => bucket.label),
      ['January 2026', 'February 2026'],
    );
  });

  it('leaves the day, week and quarter labels exactly as they were', async () => {
    // The granularities the product trends panel still uses — pinned so adding
    // month and year cannot quietly relabel what other screens read.
    const timeline = timelineOf([
      { total: 70, created_at: '2026-02-02T03:00:00.000Z' },
      { total: 30, created_at: '2026-02-09T03:00:00.000Z' },
    ]);

    assert.equal((await timeline('day')).buckets[0]?.label, '2026-02-02');
    assert.equal((await timeline('week')).buckets[0]?.label, '2026 W06');
    assert.equal((await timeline('quarter')).buckets[0]?.label, '2026 Q1');
  });
});
