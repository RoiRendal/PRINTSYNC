import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import type { Request, Response } from 'express';

import {
  getAnalyticsSummary,
  getInventoryForecast,
  getProductTrends,
  getSalesTimeline,
} from '../../src/modules/analytics/analytics.service.js';
import { analyticsRouter } from '../../src/routes/analytics.routes.js';
import { ALL_BRANCHES, resolveAnalyticsBranchFilter } from '../../src/shared/analyticsBranchFilter.js';
import { AppError } from '../../src/shared/errors.js';
import { EXPORT_PAGE_SIZE } from '../../src/shared/pagination.js';
import { resetShopTimeZoneCache } from '../../src/shared/shopClock.js';
import { FakeSupabase, createFakeSupabase } from './helpers/fakeSupabase.js';

/**
 * Every analytics concern in one file: the service, its paging, its branch
 * scoping, the branch-selector resolver, and the routes that wire them together.
 *
 * ### Why one file rather than seven
 *
 * These were seven files — `analytics.service`, `analyticsBuckets`,
 * `analyticsPaging`, `analyticsForecast`, `analyticsBranchScoping`,
 * `analyticsBranchFilter` and `analyticsRouteBranch` — and each one paid the
 * full cost of starting a Node process and loading this backend's module graph
 * before its first assertion ran. Measured on 2026-10-16: a 22-test file cost
 * 5.3 s wall, of which 0.7 s was the tests. The startup is per *file*, not per
 * test, so seven small files cost seven startups to prove one subsystem.
 *
 * Merging them is safe because `node:test` runs each file in its own process
 * purely for isolation, and these seven share one subject: what the analytics
 * module returns, and to whom. The section boundaries below are marked, and
 * every original doc comment is preserved — they carry the reasoning for why
 * each assertion exists, which is the part that must not be lost.
 *
 * ### What each section guards
 *
 *   * the summary prefers the database function and never re-aggregates;
 *   * the timeline labels a bucket for the period it actually covers;
 *   * every wide read is paged, because PostgREST truncates at 1,000 rows
 *     silently — this project's `sales_transactions` is already past it;
 *   * the forecast is a regression, not a moving average;
 *   * every read is branch-scoped, and the one place a client-supplied branch
 *     is honoured refuses everything it should.
 */

/* ─────────────────────────────────────────────────────────────────────────────
 * Shared fixtures.
 *
 * `BRANCH_ID` is the branch the service-level cases act as, and is a real v4
 * UUID because Zod 4's `uuid()` checks the version and variant nibbles.
 * `BALAYAN`/`NASUGBU` are the two shops as the route and resolver tests name
 * them; the resolver tests predate the v4 fixture and use the plain form.
 * ──────────────────────────────────────────────────────────────────────────── */

const BRANCH_ID = '11111111-1111-4111-8111-111111111111';
const BALAYAN = '11111111-1111-1111-1111-111111111111';
const NASUGBU = '22222222-2222-2222-2222-222222222222';

/** The range most cases report on. */
const RANGE = { from: '2026-09-01', to: '2026-09-30' };

/* ─────────────────────────────────────────────────────────────────────────────
 * From analytics.service.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Which code path produces the analytics numbers.
 *
 * `getAnalyticsSummary` reads the `get_analytics_summary` RPC and nothing else.
 * There used to be a client-side fallback here that re-aggregated the same figures
 * from four table reads whenever the RPC failed; it was removed on 2026-09-21, and
 * the service carries the reasoning.
 *
 * Why it was dangerous is why these tests exist. The deployed function raised
 * `42803 aggregate function calls cannot be nested`, the service logged a warning
 * nobody read, and the dashboard kept drawing charts from the fallback — so a
 * *persistently broken* function looked identical to a working one from the
 * outside: a plausible summary and HTTP 200 either way.
 *
 * These tests pin the *branch*, not just the output. The RPC must be used when it
 * responds, a failure must surface as a 503 rather than a number, and the old
 * fallback's tables must never be read — that last one is what proves the second
 * implementation is gone rather than merely unreachable.
 */

/** A minimal but complete RPC payload, with values no fallback could invent. */
const RPC_PAYLOAD = {
  revenue: 111_111.11,
  transactionCount: 7,
  orderCount: 3,
  averageTransactionValue: 15_873.02,
  salesByDay: [{ date: '2026-09-01', revenue: 111_111.11, transactions: 7 }],
  ordersByStatus: [
    { status: 'Completed', count: 2 },
    { status: 'Pending', count: 1 },
  ],
  topItems: [{ name: 'Sentinel Item', quantity: 42, revenue: 111_111.11 }],
  inventoryAlerts: 9,
};

describe('analytics summary prefers the database function', () => {
  beforeEach(() => {
    // `getShopTimeZone` caches the resolved zone in the module, so without this a
    // case would inherit whatever the previous one configured.
    resetShopTimeZoneCache();
  });

  it('uses the RPC result and never touches the fallback tables', async () => {
    const supabase = createFakeSupabase().onRpc('get_analytics_summary', { data: RPC_PAYLOAD });

    const summary = await getAnalyticsSummary(supabase as never, RANGE, BRANCH_ID);

    // Values that exist only in the RPC payload: if any of these came back the
    // number must have come from the function rather than from re-aggregation.
    assert.equal(summary.revenue, 111_111.11);
    assert.equal(summary.transactionCount, 7);
    assert.equal(summary.orderCount, 3);
    assert.equal(summary.inventoryAlerts, 9);
    assert.equal(summary.topItems[0]?.name, 'Sentinel Item');

    // The decisive check. `sales_transactions` is only read by the fallback, so a
    // call against it would mean the RPC path was not taken. The fake throws on
    // an unconfigured table, so this proves the branch as well as counting it.
    assert.equal(supabase.callsFor('sales_transactions').length, 0);
    assert.equal(supabase.callsFor('inventory_items').length, 0);
    assert.equal(supabase.callsFor('get_analytics_summary', 'rpc').length, 1);
  });

  it('sends the range as whole days in the shop time zone', async () => {
    const supabase = createFakeSupabase().onRpc('get_analytics_summary', { data: RPC_PAYLOAD });

    await getAnalyticsSummary(supabase as never, RANGE, BRANCH_ID);

    const call = supabase.lastCall('get_analytics_summary', 'rpc');
    assert.ok(call, 'the analysis function should have been called');
    const args = call.payload as { p_from: string; p_to: string };

    // Endpoints are still widened to cover the whole day — a range that stopped at
    // 00:00:00 would silently exclude every sale made on the final day.
    //
    // What changed is *whose* day. These are 00:00 on the 1st and the last
    // millisecond of the 30th in Asia/Manila (UTC+8), not in UTC. The previous
    // expectations were the UTC boundaries, which started eight hours into the 1st
    // and ended eight hours before the end of the 30th: the whole morning of the
    // first day fell outside the window, and the last evening of the last day was
    // reported a day early.
    assert.equal(args.p_from, '2026-08-31T16:00:00.000Z');
    assert.equal(args.p_to, '2026-09-30T15:59:59.999Z');
  });

  it('moves the range when the shop time zone changes', async () => {
    // The decisive test for the *setting* rather than the constant: a fixed
    // `Asia/Manila` in the code would pass the assertion above and fail this one.
    const supabase = createFakeSupabase()
      .onRpc('get_analytics_summary', { data: RPC_PAYLOAD })
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    await getAnalyticsSummary(supabase as never, RANGE, BRANCH_ID);

    const args = supabase.lastCall('get_analytics_summary', 'rpc')?.payload as { p_from: string; p_to: string };
    assert.equal(args.p_from, '2026-09-01T00:00:00.000Z');
    assert.equal(args.p_to, '2026-09-30T23:59:59.999Z');
  });

  it('fails loudly when the function is unavailable, instead of re-aggregating', async () => {
    // Every table the old fallback read is configured here, and would have
    // produced a plausible summary. That is deliberate: it means the assertions
    // below cannot pass merely because a fixture was missing.
    const supabase = createFakeSupabase()
      .onRpc('get_analytics_summary', { data: null, error: { message: 'aggregate function calls cannot be nested' } })
      .onTable('sales_transactions', { data: [{ total: 500, created_at: '2026-09-02T10:00:00.000Z' }] })
      .onTable('orders', { data: [{ status: 'Completed' }] })
      .onTable('sales_transaction_items', { data: [] })
      .onTable('inventory_items', { data: [] });

    await assert.rejects(
      () => getAnalyticsSummary(supabase as never, RANGE),
      (error: unknown) => {
        const appError = error as { statusCode?: number; code?: string };
        assert.equal(appError.statusCode, 503);
        assert.equal(appError.code, 'ANALYTICS_LOOKUP_FAILED');
        return true;
      },
    );

    // The decisive assertion. Those four tables were read *only* by the fallback,
    // so zero calls is what proves the second implementation is gone rather than
    // merely unreachable from here.
    assert.equal(supabase.callsFor('sales_transactions').length, 0);
    assert.equal(supabase.callsFor('orders').length, 0);
    assert.equal(supabase.callsFor('sales_transaction_items').length, 0);
    assert.equal(supabase.callsFor('inventory_items').length, 0);
  });

  it('fails the same way when the function returns nothing at all', async () => {
    // `data: null` with no error is the shape a missing function can take. It must
    // not be read as "no sales in this range" — that is a real number to a person
    // reading a chart, and it would be a lie.
    const supabase = createFakeSupabase().onRpc('get_analytics_summary', { data: null });

    await assert.rejects(
      () => getAnalyticsSummary(supabase as never, RANGE),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'ANALYTICS_LOOKUP_FAILED');
        return true;
      },
    );
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * From analyticsBuckets.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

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

/** The timeline cases span more than a year, unlike the other sections here. */
const TIMELINE_RANGE = { from: '2025-11-01', to: '2026-09-30' };

/**
 * Stub the two money reads with `rows` (walk-in receipts) and `payments`
 * (custom-job payments), and the zone read with UTC.
 */
function timelineOf(
  rows: Array<{ total: number; created_at: string }>,
  payments: Array<{ amount: number; created_at: string }> = [],
) {
  const fake = createFakeSupabase()
    .onTable('sales_transactions', { data: rows })
    .onTable('order_payments', { data: payments })
    .onTable('business_settings', { data: { time_zone: 'UTC' } });

  return (bucket: 'day' | 'week' | 'month' | 'quarter' | 'year') =>
    getSalesTimeline(fake.client, TIMELINE_RANGE, bucket, BRANCH_ID);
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

  it('adds custom-job payments to the bucket of the day they were received', async () => {
    // The Boss's report: a ₱862.40 custom order with ₱200 recorded moved no
    // figure on the analytics page, because only walk-in receipts were counted.
    // Both money sources chart now — and a payment lands in the bucket of its
    // own date, not its order's booking date.
    const timeline = timelineOf(
      [{ total: 500, created_at: '2026-02-03T02:00:00.000Z' }],
      [
        { amount: 200, created_at: '2026-02-03T04:00:00.000Z' },
        { amount: 150, created_at: '2026-03-05T10:00:00.000Z' },
      ],
    );

    const buckets = (await timeline('month')).buckets;

    assert.deepEqual(
      buckets.map((bucket) => bucket.label),
      ['February 2026', 'March 2026'],
    );
    // February = the ₱500 walk-in sale plus the ₱200 payment on the job.
    assert.equal(buckets[0]?.revenue, 700);
    assert.equal(buckets[0]?.transactionCount, 2);
    // A payment alone is still a money event on the day it arrived.
    assert.equal(buckets[1]?.revenue, 150);
    assert.equal(buckets[1]?.transactionCount, 1);
  });
});

describe('product trends count custom-job lines', () => {
  beforeEach(() => {
    // The zone is cached per branch in the module, so a case would otherwise
    // inherit whatever the previous one resolved.
    resetShopTimeZoneCache();
  });

  it('adds a job line to the bucket of the day its order was taken', async () => {
    // The gap this closes: before 2026-10-21 these lines were read by nothing,
    // so a product the shop sold mostly through jobs trended at zero.
    const fake = createFakeSupabase()
      .onTable('sales_transaction_items', {
        data: [
          { id: 'row-1', name: 'Jersey', quantity: 2, transaction: { total: 0, created_at: '2026-09-02T02:00:00.000Z' } },
        ],
      })
      .onTable('order_items', {
        data: [
          { id: 'job-1', name: 'Jersey', quantity: 5, order: { created_at: '2026-09-02T04:00:00.000Z' } },
          { id: 'job-2', name: 'Jersey', quantity: 3, order: { created_at: '2026-09-03T04:00:00.000Z' } },
        ],
      })
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    const trends = await getProductTrends(fake.client, RANGE, 'day', BRANCH_ID);

    const perDay = new Map(
      trends.buckets.map((bucket) => [bucket.label, bucket.items[0]?.quantity ?? 0]),
    );
    // Same product name, one demand series: the walk-in 2 plus the 5 cut for
    // the job that was taken the same day.
    assert.equal(perDay.get('2026-09-02'), 7);
    assert.equal(perDay.get('2026-09-03'), 3);
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * From analyticsPaging.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Every analytics read must be **paged**, because PostgREST caps an un-ranged read
 * at 1,000 rows and does it silently.
 *
 * This is not a hypothetical. `sales_transactions` carries more than 1,000 rows in
 * the live project, so any wide date range already crosses the cap — and the three
 * functions below read `sales_transactions` / `sales_transaction_items` with no
 * `.range()` at all. The result was not an error: revenue came back smaller, the
 * trend line was fitted to the first 1,000 line items, and the forecast read the
 * tail of the range as zero demand. All three still drew a chart.
 *
 * ## Why these tests assert call counts rather than values
 *
 * `FakeSupabase` hands back whatever a test registered regardless of the range it
 * was given, so a value assertion cannot distinguish "read every row" from "read
 * the first page". What *can* be distinguished is how many requests the service
 * made. A paged read against a full first page makes a **second** call; a bare
 * read makes one and stops. That is the whole behaviour under test, so that is
 * what is asserted.
 *
 * ## The fixtures are chosen to make a single-read service fail loudly
 *
 * Page one is exactly `EXPORT_PAGE_SIZE` rows — a *full* page, which is the only
 * thing that tells `fetchAllPages` there may be more. Page two is one row, and its
 * `total` is a sentinel no other row shares: a service that stops after one page
 * cannot produce it. If someone removes the paging, the value assertions fail too,
 * not just the call-count ones.
 */

/** A full first page: the exact row count that implies "ask for another page". */
function fullPage<T>(make: (index: number) => T): T[] {
  return Array.from({ length: EXPORT_PAGE_SIZE }, (_, index) => make(index));
}

/** The sentinel that only exists once the second page is read. */
const SECOND_PAGE_TOTAL = 987_654.32;

/** The same sentinel for the payments read — invisible to a one-page service. */
const PAYMENT_SECOND_PAGE_TOTAL = 123_456.78;

describe('analytics reads are paged past PostgREST\u2019s 1,000-row cap', () => {
  beforeEach(() => {
    // The time zone is cached per branch in the module, so a case would otherwise
    // inherit whatever the previous one resolved.
    resetShopTimeZoneCache();
  });

  it('getSalesTimeline reads a second page and counts the revenue on it', async () => {
    const fake = createFakeSupabase()
      .queueTable(
        'sales_transactions',
        {
          data: fullPage((index) => ({
            total: 1,
            created_at: `2026-09-01T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
          })),
        },
        { data: [{ total: SECOND_PAGE_TOTAL, created_at: '2026-09-15T12:00:00.000Z' }] },
      )
      // The payments read pages exactly like the receipts read — a full first
      // page followed by a one-row page carrying its own sentinel.
      .queueTable(
        'order_payments',
        {
          data: fullPage(() => ({ amount: 1, created_at: '2026-09-01T00:00:00.000Z' })),
        },
        { data: [{ amount: PAYMENT_SECOND_PAGE_TOTAL, created_at: '2026-09-15T12:00:00.000Z' }] },
      )
      // The zone read happens first and must not consume the queues above.
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    const timeline = await getSalesTimeline(fake.client, RANGE, 'day', BRANCH_ID);

    // Two requests per money source, not one: a full page is followed by
    // another, a short page ends it.
    assert.equal(
      fake.callsFor('sales_transactions').length,
      2,
      'a full first page must be followed by a second request',
    );
    assert.equal(
      fake.callsFor('order_payments').length,
      2,
      'the payments read must page like the receipts read',
    );

    // The sentinels are only reachable if page two was actually consumed. A
    // service that read one page reports the page-one rows and the chart looks
    // fine — which is the whole trap this section exists for. The expected
    // total is rounded too: four float additions in one order and a bucket sum
    // in another can differ in the last bit, which is not the assertion.
    const revenue = timeline.buckets.reduce((sum, bucket) => sum + bucket.revenue, 0);
    const expected =
      EXPORT_PAGE_SIZE + SECOND_PAGE_TOTAL + EXPORT_PAGE_SIZE + PAYMENT_SECOND_PAGE_TOTAL;
    assert.equal(Math.round(revenue * 100) / 100, Math.round(expected * 100) / 100);
  });

  it('getSalesTimeline asks for each page with an explicit range', async () => {
    const fake = createFakeSupabase()
      .queueTable(
        'sales_transactions',
        { data: fullPage(() => ({ total: 1, created_at: '2026-09-01T00:00:00.000Z' })) },
        { data: [] },
      )
      .queueTable(
        'order_payments',
        { data: fullPage(() => ({ amount: 1, created_at: '2026-09-01T00:00:00.000Z' })) },
        { data: [] },
      )
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    await getSalesTimeline(fake.client, RANGE, 'day', BRANCH_ID);

    for (const table of ['sales_transactions', 'order_payments']) {
      const ranges = fake
        .callsFor(table)
        .map((call) => FakeSupabase.filterOf(call, 'range'))
        .filter((args): args is readonly unknown[] => args !== undefined);

      assert.equal(ranges.length, 2, `${table}: every request should carry a range, including the first`);
      assert.deepEqual(ranges[0], [0, EXPORT_PAGE_SIZE - 1]);
      assert.deepEqual(ranges[1], [EXPORT_PAGE_SIZE, EXPORT_PAGE_SIZE * 2 - 1]);
    }
  });

  it('getProductTrends reads a second page and includes its quantity', async () => {
    const fake = createFakeSupabase()
      .queueTable(
        'sales_transaction_items',
        {
          data: fullPage((index) => ({
            id: `row-${index}`,
            name: 'Banner',
            quantity: 1,
            transaction: { total: 0, created_at: '2026-09-01T00:00:00.000Z' },
          })),
        },
        {
          data: [
            {
              id: 'second-page-row',
              name: 'Sentinel Item',
              quantity: 4242,
              transaction: { total: 0, created_at: '2026-09-15T12:00:00.000Z' },
            },
          ],
        },
      )
      .onTable('order_items', { data: [] })
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    const trends = await getProductTrends(fake.client, RANGE, 'day', BRANCH_ID);

    assert.equal(fake.callsFor('sales_transaction_items').length, 2);

    // A single item that only exists on page two — absent if the read stopped early.
    const sentinel = trends.buckets
      .flatMap((bucket) => bucket.items)
      .find((item) => item.name === 'Sentinel Item');
    assert.ok(sentinel, 'the item on the second page must be trended');
    assert.equal(sentinel.quantity, 4242);
  });

  it('getInventoryForecast pages the demand read', async () => {
    const fake = createFakeSupabase()
      .queueTable(
        'sales_transaction_items',
        {
          data: fullPage((index) => ({
            id: `row-${index}`,
            inventory_item_id: 'item-1',
            name: 'Tee',
            quantity: 1,
            unit_price: 100,
            transaction: { created_at: '2026-09-01T00:00:00.000Z' },
          })),
        },
        { data: [] },
      )
      .onTable('order_items', { data: [] })
      .onTable('inventory_items', {
        data: [{ id: 'item-1', name: 'Tee', sku: 'T-1', stock: 0, reorder_level: 0, price: 100 }],
      })
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    await getInventoryForecast(fake.client, RANGE, 30, BRANCH_ID);

    assert.equal(
      fake.callsFor('sales_transaction_items').length,
      2,
      'demand history beyond 1,000 rows changes the fitted trend, so it must be paged',
    );
  });

  it('getInventoryForecast pages the custom-job demand read', async () => {
    // A shop doing most of its work on custom jobs can hold more than 1,000
    // order lines — the same silent cap, on the read that was added last.
    const fake = createFakeSupabase()
      .onTable('sales_transaction_items', { data: [] })
      .queueTable(
        'order_items',
        {
          data: fullPage((index) => ({
            id: `row-${index}`,
            inventory_item_id: 'item-1',
            name: 'Tee',
            quantity: 1,
            unit_price: 100,
            order: { created_at: '2026-09-01T00:00:00.000Z' },
          })),
        },
        { data: [{ id: 'sentinel-row', inventory_item_id: 'item-1', name: 'Tee', quantity: 4242, unit_price: 100, order: { created_at: '2026-09-15T12:00:00.000Z' } }] },
      )
      .onTable('inventory_items', {
        data: [{ id: 'item-1', name: 'Tee', sku: 'T-1', stock: 0, reorder_level: 0, price: 100 }],
      })
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    const forecast = await getInventoryForecast(fake.client, RANGE, 30, BRANCH_ID);

    assert.equal(fake.callsFor('order_items').length, 2);

    // The sentinel is only reachable if page two was consumed: 1,000 on page
    // one plus 4,242 on page two is 524.2 units/day over the 30-day range.
    const tee = forecast.items.find((item) => item.sku === 'T-1');
    assert.ok(tee, 'the item the job lines belong to must appear');
    assert.equal(tee.avgDailyDemand, Math.round((5242 / 30) * 100) / 100);
  });

  it('getInventoryForecast pages the inventory read', async () => {
    // The inventory read has no filter of its own, so it is the one most likely to
    // cross the cap unnoticed as line items are added.
    const fake = createFakeSupabase()
      .onTable('sales_transaction_items', { data: [] })
      .onTable('order_items', { data: [] })
      .queueTable(
        'inventory_items',
        {
          data: fullPage((index) => ({
            id: `item-${index}`,
            name: `Item ${index}`,
            sku: `SKU-${index}`,
            stock: 0,
            reorder_level: 0,
            price: 100,
          })),
        },
        { data: [{ id: 'sentinel-item', name: 'Sentinel', sku: 'SEN-1', stock: 0, reorder_level: 0, price: 100 }] },
      )
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    const forecast = await getInventoryForecast(fake.client, RANGE, 30, BRANCH_ID);

    assert.equal(fake.callsFor('inventory_items').length, 2);
    assert.ok(
      forecast.items.some((item) => item.sku === 'SEN-1'),
      'an item on the second page must appear in the forecast',
    );
  });

  it('pages the reads while keeping them branch-scoped', async () => {
    // Paging must not have cost the branch predicate: a second page that dropped
    // `.eq('branch_id', …)` would page the whole table across both shops.
    const fake = createFakeSupabase()
      .queueTable(
        'sales_transactions',
        { data: fullPage(() => ({ total: 1, created_at: '2026-09-01T00:00:00.000Z' })) },
        { data: [] },
      )
      .queueTable(
        'order_payments',
        { data: fullPage(() => ({ amount: 1, created_at: '2026-09-01T00:00:00.000Z' })) },
        { data: [] },
      )
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    await getSalesTimeline(fake.client, RANGE, 'day', BRANCH_ID);

    for (const call of fake.callsFor('sales_transactions')) {
      assert.ok(
        FakeSupabase.hasFilter(call, 'eq', ['branch_id', BRANCH_ID]),
        'every page must stay narrowed to the caller branch',
      );
    }

    // `order_payments` has no branch column of its own — the predicate rides
    // the parent order, exactly as the product-trends read does through its
    // parent transaction.
    for (const call of fake.callsFor('order_payments')) {
      assert.ok(
        FakeSupabase.hasFilter(call, 'eq', ['order.branch_id', BRANCH_ID]),
        'every page of payments must stay narrowed to the caller branch',
      );
    }
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * From analyticsForecast.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The forecast is a regression, and these tests exist to keep it one.
 *
 * §1.3 of the paper states that "the amount sold for a particular time period …
 * is the x (independent) variable, and the amount sold for the garment or
 * material is the y (dependent) variable" and that the system determines demand
 * "thanks to the identification of the trend line". §3.4 repeats it: "a regression
 * analysis algorithm implemented in the system." The word is load-bearing — it is
 * also what the RRL uses to say how this system differs from the studies beside it.
 *
 * The implementation this replaced divided total quantity by the range and
 * multiplied by the horizon: a flat rate scaled forward. That is a moving average,
 * and the defect these cases pin is not that it is imprecise but that it is **blind
 * to direction** — a line rising from 2 to 20 and one falling from 20 to 2 have the
 * same mean, so the old code recommended the same reorder quantity for both.
 *
 * So the fixtures below are built on purpose: three items with **identical total
 * sales and identical observed daily averages**, differing only in the shape of
 * their history. A projection that cannot tell them apart is not a regression, and
 * the suite fails rather than quietly shipping one.
 */

const HORIZON_DAYS = 30;

/**
 * One timestamp per historical period.
 *
 * The range is 30 days and the service fits over four periods of 7.5 days, so
 * these sit at roughly +3, +11, +18 and +25 days — one inside each period. They
 * are relative to the *widened* range start (2026-08-31T16:00Z, midnight of
 * 1 September in Asia/Manila), not to the calendar date the caller passed.
 */
const PERIOD_STAMPS = [
  '2026-09-03T16:00:00.000Z',
  '2026-09-11T16:00:00.000Z',
  '2026-09-18T16:00:00.000Z',
  '2026-09-25T16:00:00.000Z',
];

const INVENTORY = [
  { id: 'item-rising', name: 'Rising Tee', sku: 'RS-1', stock: 0, reorder_level: 0, price: 100, cost_price: 60 },
  { id: 'item-flat', name: 'Flat Tee', sku: 'FL-1', stock: 0, reorder_level: 0, price: 100, cost_price: 60 },
  { id: 'item-falling', name: 'Falling Tee', sku: 'FA-1', stock: 0, reorder_level: 0, price: 100, cost_price: 60 },
  { id: 'item-idle', name: 'Idle Tee', sku: 'ID-1', stock: 0, reorder_level: 0, price: 100, cost_price: 60 },
  { id: 'item-thin', name: 'Thin Tee', sku: 'TH-1', stock: 0, reorder_level: 0, price: 100, cost_price: 60 },
];

/** One sales row per period, in the quantity that period sold. */
function salesRows(itemId: string, name: string, perPeriod: readonly number[]): unknown[] {
  return perPeriod.map((quantity, period) => {
    const createdAt = PERIOD_STAMPS[period];
    if (!createdAt) throw new Error(`fixture has no timestamp for period ${period}`);
    return {
      inventory_item_id: itemId,
      name,
      quantity,
      unit_price: 100,
      transaction: { created_at: createdAt },
    };
  });
}

// Every selling item moves exactly 20 units across the range (2+4+6+8, 5+5+5+5,
// 8+6+4+2). Only the shape differs — which is the whole point.
const SALES = [
  ...salesRows('item-rising', 'Rising Tee', [2, 4, 6, 8]),
  ...salesRows('item-flat', 'Flat Tee', [5, 5, 5, 5]),
  ...salesRows('item-falling', 'Falling Tee', [8, 6, 4, 2]),
  // Two periods with sales out of four, and the shape fits a flat line badly:
  // the case both fit-quality signals exist for.
  ...salesRows('item-thin', 'Thin Tee', [10, 0, 0, 10]),
];

/** One custom-job line per period, in the quantity that period's job committed. */
function jobRows(itemId: string, name: string, perPeriod: readonly number[]): unknown[] {
  return perPeriod.map((quantity, period) => {
    const createdAt = PERIOD_STAMPS[period];
    if (!createdAt) throw new Error(`fixture has no timestamp for period ${period}`);
    return {
      inventory_item_id: itemId,
      name,
      quantity,
      unit_price: 100,
      order: { created_at: createdAt },
    };
  });
}

async function forecastWith(sales: unknown[], inventory = INVENTORY, orderItems: unknown[] = []) {
  const supabase = createFakeSupabase()
    .onTable('sales_transaction_items', { data: sales })
    .onTable('order_items', { data: orderItems })
    .onTable('inventory_items', { data: inventory });

  const forecast = await getInventoryForecast(supabase as never, RANGE, HORIZON_DAYS, BRANCH_ID);
  const bySku = new Map(forecast.items.map((item) => [item.sku, item]));
  return { forecast, bySku, supabase };
}

describe('inventory forecast fits a trend line to past periods', () => {
  beforeEach(() => {
    // `getShopTimeZone` caches per branch, so without this a case inherits the
    // zone a previous one resolved.
    resetShopTimeZoneCache();
  });

  it('projects a rising item above its own observed average', async () => {
    const { bySku } = await forecastWith(SALES);
    const rising = bySku.get('RS-1');
    assert.ok(rising);

    // Fitted line is y = 2x + 2, evaluated at x = 4,5,6,7 → 10+12+14+16.
    assert.equal(rising.forecastDemand, 52);
    // The observed rate is unchanged in meaning: 20 units over 30 days.
    assert.equal(rising.avgDailyDemand, 0.67);
  });

  it('projects a falling item below its own observed average, and never below zero', async () => {
    const { bySku } = await forecastWith(SALES);
    const falling = bySku.get('FA-1');
    assert.ok(falling);

    // Fitted line is y = -2x + 8, which reaches zero by the end of the horizon.
    // Each period is floored at zero, so the total is zero rather than the -20 the
    // raw line would give — a negative requirement would cancel out the items that
    // are actually growing.
    assert.equal(falling.forecastDemand, 0);
    assert.equal(falling.avgDailyDemand, 0.67);
  });

  it('reproduces the flat projection when there is no trend', async () => {
    const { bySku } = await forecastWith(SALES);
    const flat = bySku.get('FL-1');
    assert.ok(flat);

    // A horizontal series fits to slope 0 at its mean: 5 per period × 4 periods.
    // This is the value a moving average would also have produced, which is the
    // point — regression agrees with the old method where there is no trend, and
    // disagrees only where one exists.
    assert.equal(flat.forecastDemand, 20);
  });

  it('separates three items with identical totals and identical averages', async () => {
    // The decisive case. Under the previous moving average all three projected 20,
    // because all three sold 20 units over 30 days. A regression has to order them.
    const { bySku } = await forecastWith(SALES);
    const rising = bySku.get('RS-1');
    const flat = bySku.get('FL-1');
    const falling = bySku.get('FA-1');
    assert.ok(rising && flat && falling);

    assert.equal(rising.avgDailyDemand, flat.avgDailyDemand);
    assert.equal(flat.avgDailyDemand, falling.avgDailyDemand);

    assert.ok(
      rising.forecastDemand > flat.forecastDemand && flat.forecastDemand > falling.forecastDemand,
      `expected rising > flat > falling, got ${rising.forecastDemand} / ${flat.forecastDemand} / ${falling.forecastDemand}`,
    );
  });

  it('forecasts nothing for an item with no sales history', async () => {
    const { bySku } = await forecastWith(SALES);
    const idle = bySku.get('ID-1');
    assert.ok(idle);

    // No rows means a flat line at zero — not a share of another item's rate.
    assert.equal(idle.forecastDemand, 0);
    assert.equal(idle.avgDailyDemand, 0);
  });

  it('reports units only — no financial projection rides along', async () => {
    /*
     * The panel this feeds used to draw an Income/Expenses chart. The "expenses"
     * series was `avgDailyDemand × unitPrice × 0.63 × 30`, where 0.63 was a
     * hardcoded cost ratio that nothing in the system produced, and it disagreed
     * with the forecast expenses beside it (which used the real `cost_price`).
     * Both projections were removed with the panel.
     *
     * Asserted rather than left to the type checker, because a money figure
     * reappearing here is the first step of the same mistake, and it would
     * type-check perfectly well.
     */
    const { forecast } = await forecastWith(SALES);

    assert.equal('projectedRevenue' in forecast, false);
    assert.equal('projectedCogs' in forecast, false);
  });

  it('still scopes both reads to the caller branch', async () => {
    const { supabase } = await forecastWith(SALES);

    // The forecast pairs one shop's demand with *that* shop's stock; an unscoped
    // read would be wrong twice over. Demand is scoped through the embedded
    // parent, because `sales_transaction_items` has no `branch_id` of its own.
    assert.ok(
      FakeSupabase.hasFilter(supabase.lastCall('sales_transaction_items'), 'eq', ['transaction.branch_id', BRANCH_ID]),
      'the sales read should be narrowed to the caller branch',
    );
    assert.ok(
      FakeSupabase.hasFilter(supabase.lastCall('inventory_items'), 'eq', ['branch_id', BRANCH_ID]),
      'the inventory read should be narrowed to the caller branch',
    );
  });
});

/**
 * Fit quality — the honest signal the old "forecast confidence" pretended to be.
 *
 * R² says how much of the per-period movement the line explains; the thin flag
 * says the line rests on fewer periods than the fit itself considers a sample.
 * Both come from the same fit that produces the projection, and each has an
 * "answerless" case that is a fact rather than a failure: a series with no
 * variance has no R², and a series with no sales has neither.
 */
describe('inventory forecast counts custom-job demand', () => {
  beforeEach(() => {
    // `getShopTimeZone` caches per branch, so without this a case would inherit
    // whatever the previous one resolved.
    resetShopTimeZoneCache();
  });

  it('folds job lines into the same observed rate as walk-in sales', async () => {
    // A flat 5-per-period item that also moves 5 per period on custom jobs
    // consumes 10 per period — the stock the shop actually gets through.
    const { bySku } = await forecastWith(
      salesRows('item-flat', 'Flat Tee', [5, 5, 5, 5]),
      undefined,
      jobRows('item-flat', 'Flat Tee', [5, 5, 5, 5]),
    );
    const flat = bySku.get('FL-1');
    assert.ok(flat);
    // 40 units over the 30-day range — 20 at the till, 20 on jobs.
    assert.equal(flat.avgDailyDemand, 1.33);
  });

  it('lets a custom-only item trend like any other', async () => {
    // The gap this closes: an item sold ONLY on jobs forecast zero demand, so
    // a shop doing all its work on custom orders was told to reorder nothing.
    const { bySku } = await forecastWith([], undefined, jobRows('item-rising', 'Rising Tee', [2, 4, 6, 8]));

    const rising = bySku.get('RS-1');
    assert.ok(rising);
    // The same fitted line the walk-in sales produce — y = 2x + 2 over x = 4..7.
    assert.equal(rising.forecastDemand, 52);
    assert.equal(rising.avgDailyDemand, 0.67);
    assert.equal(rising.thinHistory, false);
  });

  it('dates a job line in the period of its order, not its delivery', async () => {
    // One 10-unit job booked in the first period: the history must show that
    // period holding 10, and a one-selling-period history is a thin one.
    const { bySku } = await forecastWith([], undefined, [
      {
        inventory_item_id: 'item-idle',
        name: 'Idle Tee',
        quantity: 10,
        unit_price: 100,
        order: { created_at: PERIOD_STAMPS[0] },
      },
    ]);

    const idle = bySku.get('ID-1');
    assert.ok(idle);
    assert.equal(idle.avgDailyDemand, 0.33);
    assert.equal(idle.thinHistory, true);
  });

  it('skips a job line no inventory item was linked to', async () => {
    // A line the staff renamed without linking stock cannot be attributed to
    // any inventory row — guessing would put demand on the wrong trend line.
    const { forecast } = await forecastWith([], undefined, [
      {
        inventory_item_id: null,
        name: 'Mystery Print',
        quantity: 99,
        unit_price: 100,
        order: { created_at: PERIOD_STAMPS[0] },
      },
    ]);

    assert.ok(
      forecast.items.every((item) => item.avgDailyDemand === 0),
      'an unlinked line must not create demand on any item',
    );
  });
});

describe('inventory forecast reports how well the line fits', () => {
  beforeEach(() => {
    resetShopTimeZoneCache();
  });

  it('reports a perfect fit for an exact line', async () => {
    const { bySku } = await forecastWith(SALES);
    const rising = bySku.get('RS-1');
    assert.ok(rising);

    // 2, 4, 6, 8 lies exactly on y = 2x + 2 — nothing is left to explain.
    assert.equal(rising.r2, 1);
    assert.equal(rising.thinHistory, false); // sold in all four periods
  });

  it('reports no R² when the history has no variance to explain', async () => {
    const { bySku } = await forecastWith(SALES);
    const flat = bySku.get('FL-1');
    assert.ok(flat);

    // Every period sold 5: ssTot is 0, so R² is undefined. Null is the honest
    // answer — 1 would claim a fit and 0 a failure, and neither is true.
    assert.equal(flat.r2, null);
  });

  it('flags a history fitted on fewer periods than the fit considers a sample', async () => {
    const { bySku } = await forecastWith(SALES);
    const thin = bySku.get('TH-1');
    assert.ok(thin);

    // Sold in two of four periods. The projection still ships (a flat line at
    // the mean), but the panel must be able to say it rests on almost nothing.
    assert.equal(thin.thinHistory, true);
    // The shape is 10, 0, 0, 10: the best line is the mean, and it explains
    // none of the movement — 0, not null, because there IS variance.
    assert.equal(thin.r2, 0);
  });

  it('flags an item with no sales at all, and gives it no R²', async () => {
    const { bySku } = await forecastWith(SALES);
    const idle = bySku.get('ID-1');
    assert.ok(idle);

    assert.equal(idle.thinHistory, true);
    assert.equal(idle.r2, null);
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * From analyticsBranchScoping.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/*
 * Phase 4 moved the analytics reads from business-wide to branch-scoped, and the
 * RPC from two parameters to three.
 *
 * These tests assert the **query shape** rather than a returned value, because the
 * fake Supabase does not evaluate filters — it hands back whatever the test
 * registered. That makes a value assertion worthless for a scoping test: a service
 * that dropped `.eq('branch_id', …)` would still return the configured row and the
 * test would pass. Asserting the predicate instead is what actually proves the
 * branch reached the query.
 *
 * The single most important case is the first one below: that `p_branch_id` is
 * **sent at all**. Before Phase 4 the RPC was called with two arguments and
 * aggregated every branch, and nothing anywhere failed — it just returned a bigger
 * number.
 */

/** The args of the one `get_analytics_summary` call. */
function summaryRpcArgs(fake: FakeSupabase): Record<string, unknown> {
  const call = fake.lastCall('get_analytics_summary', 'rpc');
  assert.ok(call, 'expected get_analytics_summary to be called');
  return call.payload as Record<string, unknown>;
}

describe('getAnalyticsSummary — the RPC is branch-scoped', () => {
  it('passes p_branch_id to get_analytics_summary', async () => {
    const fake = createFakeSupabase()
      .onTable('business_settings', { data: { time_zone: 'Asia/Manila' } })
      .onRpc('get_analytics_summary', {
        data: { revenue: 0, transactionCount: 0, orderCount: 0, salesByDay: [], ordersByStatus: [], topItems: [], inventoryAlerts: 0 },
      });

    await getAnalyticsSummary(fake.client, RANGE, BALAYAN);

    assert.equal(summaryRpcArgs(fake).p_branch_id, BALAYAN);
  });

  it('passes p_branch_id: null for the combined view, not an absent argument', async () => {
    // `null` is the explicit "all branches" instruction the migration defines. An
    // omitted argument would rely on the SQL default, which happens to be null too —
    // but the two are not the same promise, and only one of them survives a future
    // change of default.
    const fake = createFakeSupabase()
      .onTable('business_settings', { data: { time_zone: 'Asia/Manila' } })
      .onRpc('get_analytics_summary', {
        data: { revenue: 0, transactionCount: 0, orderCount: 0, salesByDay: [], ordersByStatus: [], topItems: [], inventoryAlerts: 0 },
      });

    await getAnalyticsSummary(fake.client, RANGE, null);

    const args = summaryRpcArgs(fake);
    assert.ok('p_branch_id' in args, 'p_branch_id must be sent explicitly');
    assert.equal(args.p_branch_id, null);
  });

  it('still sends p_from and p_to alongside the branch', async () => {
    const fake = createFakeSupabase()
      .onTable('business_settings', { data: { time_zone: 'Asia/Manila' } })
      .onRpc('get_analytics_summary', {
        data: { revenue: 0, transactionCount: 0, orderCount: 0, salesByDay: [], ordersByStatus: [], topItems: [], inventoryAlerts: 0 },
      });

    await getAnalyticsSummary(fake.client, RANGE, BALAYAN);

    const args = summaryRpcArgs(fake);
    assert.ok(typeof args.p_from === 'string' && args.p_from.length > 0);
    assert.ok(typeof args.p_to === 'string' && args.p_to.length > 0);
  });

  it('reads the time zone for the branch it is reporting on', async () => {
    const fake = createFakeSupabase()
      .onTable('business_settings', { data: { time_zone: 'Asia/Manila' } })
      .onRpc('get_analytics_summary', {
        data: { revenue: 0, transactionCount: 0, orderCount: 0, salesByDay: [], ordersByStatus: [], topItems: [], inventoryAlerts: 0 },
      });

    await getAnalyticsSummary(fake.client, RANGE, NASUGBU);

    const settingsCall = fake.lastCall('business_settings', 'select');
    assert.ok(
      FakeSupabase.hasFilter(settingsCall, 'eq', ['branch_id', NASUGBU]),
      'the time zone must be read for the branch being reported on',
    );
  });
});

/*
 * The timeline reads the two money sources — `sales_transactions` for walk-in
 * receipts and `order_payments` for custom-job payments — and each must stay
 * narrowed to the caller's branch. `order_payments` has no branch column of
 * its own, so its predicate rides the parent order (`order.branch_id`), the
 * same rule the product-trends read uses through its parent transaction.
 *
 * The reads that once built a branch-scoped cost map for COGS are long gone:
 * those figures left with the Profit Margin panel, so there is no cost map
 * left to mis-scope — what remains to prove is that both money reads are
 * still narrowed.
 */
describe('getSalesTimeline — both money reads are branch-scoped', () => {
  it('narrows each read to the branch, payments through the parent order', async () => {
    const fake = createFakeSupabase()
      .onTable('business_settings', { data: { time_zone: 'Asia/Manila' } })
      .onTable('sales_transactions', { data: [] })
      .onTable('order_payments', { data: [] });

    await getSalesTimeline(fake.client, RANGE, 'day', BALAYAN);

    assert.ok(
      FakeSupabase.hasFilter(fake.lastCall('sales_transactions'), 'eq', ['branch_id', BALAYAN]),
      'sales_transactions must be scoped by its own branch_id',
    );

    assert.ok(
      FakeSupabase.hasFilter(fake.lastCall('order_payments'), 'eq', ['order.branch_id', BALAYAN]),
      'order_payments must be scoped through its parent order',
    );

    // The decisive half: the two reads that existed only for COGS are gone, so a
    // cost map cannot be built against the wrong shop because there isn't one.
    assert.equal(fake.callsFor('sales_transaction_items').length, 0);
    assert.equal(fake.callsFor('inventory_items').length, 0);
  });

  it('adds no branch predicate for the combined view', async () => {
    const fake = createFakeSupabase()
      .onTable('business_settings', { data: { time_zone: 'Asia/Manila' } })
      .onTable('sales_transactions', { data: [] })
      .onTable('order_payments', { data: [] });

    await getSalesTimeline(fake.client, RANGE, 'day', null);

    for (const table of ['sales_transactions', 'order_payments']) {
      assert.equal(
        FakeSupabase.filtersOf(fake.lastCall(table), 'eq').some((args) => String(args[0]).endsWith('branch_id')),
        false,
        `the combined view must not carry a branch predicate on ${table}`,
      );
    }
  });
});

describe('getProductTrends — scoped through each parent', () => {
  it('narrows each read to the branch: sales via transaction, jobs via order', async () => {
    const fake = createFakeSupabase()
      .onTable('business_settings', { data: { time_zone: 'Asia/Manila' } })
      .onTable('sales_transaction_items', { data: [] })
      .onTable('order_items', { data: [] });

    await getProductTrends(fake.client, RANGE, 'day', BALAYAN);

    assert.ok(
      FakeSupabase.hasFilter(fake.lastCall('sales_transaction_items'), 'eq', ['transaction.branch_id', BALAYAN]),
    );
    // `order_items` has no branch column of its own — the predicate rides the
    // parent order, the same rule the payment timeline uses.
    assert.ok(
      FakeSupabase.hasFilter(fake.lastCall('order_items'), 'eq', ['order.branch_id', BALAYAN]),
    );
  });
});

describe('getInventoryForecast — demand and stock from the same branch', () => {
  it('scopes all three reads to the branch', async () => {
    const fake = createFakeSupabase()
      .onTable('business_settings', { data: { time_zone: 'Asia/Manila' } })
      .onTable('sales_transaction_items', { data: [] })
      .onTable('order_items', { data: [] })
      .onTable('inventory_items', { data: [] });

    await getInventoryForecast(fake.client, RANGE, 30, BALAYAN);

    assert.ok(
      FakeSupabase.hasFilter(fake.lastCall('sales_transaction_items'), 'eq', ['transaction.branch_id', BALAYAN]),
      'demand must come from this branch’s sales',
    );
    assert.ok(
      FakeSupabase.hasFilter(fake.lastCall('order_items'), 'eq', ['order.branch_id', BALAYAN]),
      'demand must come from this branch’s jobs too',
    );
    assert.ok(
      FakeSupabase.hasFilter(fake.lastCall('inventory_items'), 'eq', ['branch_id', BALAYAN]),
      'stock on hand must be this branch’s stock — otherwise the forecast mixes two shops',
    );
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * From analyticsBranchFilter.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/*
 * `resolveAnalyticsBranchFilter` is the single place in this backend where a
 * **client-supplied** branch is honoured. Everywhere else the branch comes from
 * `request.auth.profile.branchId`, and `scripts/check-branch-source.mjs` fails at
 * the source level if that stops being true.
 *
 * Because it is the one exception, its tests lean on the *refusals*. A passing
 * happy path proves the head-office selector works; only the negatives prove the
 * exception is a boundary rather than a convenience. Each "may not" case below is a
 * request a real client could construct by hand — a single query parameter standing
 * between a staff account and the other shop's revenue.
 */

/** Asserts that `run()` throws a 403 `AppError` with the expected code. */
function expectForbidden(run: () => unknown, code: string): void {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof AppError, `Expected an AppError refusal, received: ${String(caught)}`);
  assert.equal(caught.statusCode, 403, `Expected HTTP 403 for ${code}`);
  assert.equal(caught.code, code);
}

describe('resolveAnalyticsBranchFilter — staff', () => {
  it('defaults to the caller’s own branch when no selector is sent', () => {
    assert.deepEqual(
      resolveAnalyticsBranchFilter({ canViewAllBranches: false, ownBranchId: BALAYAN }),
      { branchId: BALAYAN, isCombined: false },
    );
  });

  it('treats an empty string exactly like "not sent", not like "all branches"', () => {
    // `?branch=` yields `''`. Read as "combined", a stray ampersand would be a
    // leak; it must fall back to the caller's own branch like any absent choice.
    const filter = resolveAnalyticsBranchFilter({
      canViewAllBranches: false,
      ownBranchId: BALAYAN,
      requestedBranchId: '',
    });
    assert.deepEqual(filter, { branchId: BALAYAN, isCombined: false });
    assert.notEqual(filter.branchId, '');
  });

  it('may name its own branch explicitly', () => {
    assert.deepEqual(
      resolveAnalyticsBranchFilter({ canViewAllBranches: false, ownBranchId: BALAYAN, requestedBranchId: BALAYAN }),
      { branchId: BALAYAN, isCombined: false },
    );
  });

  it('is refused the other branch’s analytics', () => {
    expectForbidden(
      () =>
        resolveAnalyticsBranchFilter({
          canViewAllBranches: false,
          ownBranchId: BALAYAN,
          requestedBranchId: NASUGBU,
        }),
      'BRANCH_SELECTION_FORBIDDEN',
    );
  });

  it('is refused the combined view — "all" is not a branch staff may ask for', () => {
    expectForbidden(
      () =>
        resolveAnalyticsBranchFilter({
          canViewAllBranches: false,
          ownBranchId: BALAYAN,
          requestedBranchId: ALL_BRANCHES,
        }),
      'BRANCH_SELECTION_FORBIDDEN',
    );
  });

  it('is refused when it has no branch at all, rather than answered business-wide', () => {
    // The dangerous alternative is to return `null` and aggregate every branch —
    // a leak that presents as a success.
    expectForbidden(
      () => resolveAnalyticsBranchFilter({ canViewAllBranches: false, ownBranchId: null }),
      'BRANCH_NOT_ASSIGNED',
    );
  });

  it('is refused a cross-branch read even when it has no branch of its own', () => {
    expectForbidden(
      () =>
        resolveAnalyticsBranchFilter({
          canViewAllBranches: false,
          ownBranchId: null,
          requestedBranchId: NASUGBU,
        }),
      'BRANCH_SELECTION_FORBIDDEN',
    );
  });
});

describe('resolveAnalyticsBranchFilter — head office', () => {
  it('defaults to its own branch, NOT the combined view', () => {
    // A dashboard that opens on a two-shop total is a number someone screenshots
    // as "this month". The combined view has to be a deliberate pick.
    assert.deepEqual(
      resolveAnalyticsBranchFilter({ canViewAllBranches: true, ownBranchId: BALAYAN }),
      { branchId: BALAYAN, isCombined: false },
    );
  });

  it('may read another branch', () => {
    assert.deepEqual(
      resolveAnalyticsBranchFilter({ canViewAllBranches: true, ownBranchId: BALAYAN, requestedBranchId: NASUGBU }),
      { branchId: NASUGBU, isCombined: false },
    );
  });

  it('may read the combined view', () => {
    assert.deepEqual(
      resolveAnalyticsBranchFilter({
        canViewAllBranches: true,
        ownBranchId: BALAYAN,
        requestedBranchId: ALL_BRANCHES,
      }),
      { branchId: null, isCombined: true },
    );
  });

  it('may read the combined view with no home branch of its own', () => {
    // The plan’s head-office shape: `branch_id` null + `can_view_all_branches`.
    assert.deepEqual(
      resolveAnalyticsBranchFilter({
        canViewAllBranches: true,
        ownBranchId: null,
        requestedBranchId: ALL_BRANCHES,
      }),
      { branchId: null, isCombined: true },
    );
  });

  it('falls back to the combined view when it has no home branch and no choice', () => {
    assert.deepEqual(
      resolveAnalyticsBranchFilter({ canViewAllBranches: true, ownBranchId: null }),
      { branchId: null, isCombined: true },
    );
  });

  it('treats an empty string as "no choice", never as a branch id of ""', () => {
    assert.deepEqual(
      resolveAnalyticsBranchFilter({ canViewAllBranches: true, ownBranchId: BALAYAN, requestedBranchId: '' }),
      { branchId: BALAYAN, isCombined: false },
    );
  });
});

/*
 * The property that matters most: the permission has to change the answer for a
 * cross-branch read (or it does nothing) and must NOT change it for the caller's
 * own branch (or it is doing something other than what it claims).
 */
describe('resolveAnalyticsBranchFilter — the permission is load-bearing', () => {
  it('gives the two account kinds different answers for the other branch', () => {
    let staff: unknown = 'refused';
    try {
      staff = resolveAnalyticsBranchFilter({
        canViewAllBranches: false,
        ownBranchId: BALAYAN,
        requestedBranchId: NASUGBU,
      });
    } catch {
      staff = 'refused';
    }
    const headOffice = resolveAnalyticsBranchFilter({
      canViewAllBranches: true,
      ownBranchId: BALAYAN,
      requestedBranchId: NASUGBU,
    });

    assert.equal(staff, 'refused');
    assert.equal(headOffice.branchId, NASUGBU);
  });

  it('gives the two account kinds the same answer for their own branch', () => {
    assert.deepEqual(
      resolveAnalyticsBranchFilter({ canViewAllBranches: false, ownBranchId: BALAYAN }),
      resolveAnalyticsBranchFilter({ canViewAllBranches: true, ownBranchId: BALAYAN }),
    );
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * From analyticsRouteBranch.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/*
 * The analytics route's branch handling, driven through the **real** router.
 *
 * The resolver has its own unit tests, and the service has its own scoping tests.
 * Neither proves the two are connected: a route that forgot to call the resolver
 * would pass both suites while sending the caller's own branch for every request —
 * functionally correct for staff and quietly broken for head office. So this file
 * invokes the actual Express handler and inspects what it did.
 *
 * It reads the handler off the router rather than importing it, because the handler
 * is an inline closure. The pattern is the one `eventsStreamBranch.test.ts` uses,
 * and for the same reason: re-implementing the logic in the test would prove
 * nothing about the handler.
 */

/** The handler registered for `path` on `analyticsRouter`, or a loud failure. */
function handlerFor(path: string) {
  const layer = analyticsRouter.stack.find((entry) => entry.route?.path === path);
  assert.ok(layer?.route, `expected a route for ${path}`);
  /*
   * The last layer is the handler; the earlier ones are `authenticate` (arity 3)
   * and a permission guard. Selecting by arity 2 is how the SSE test identifies
   * its handler, and it is more robust than a positional index.
   */
  const handler = layer.route.stack.find((entry) => entry.handle.length === 2)?.handle;
  assert.ok(handler, `expected an async handler for ${path}`);
  return handler as (request: unknown, response: unknown) => Promise<void>;
}

/** Which paths `effectiveBranch` is wired into — every analytics read. */
const BRANCH_SCOPED_PATHS = ['/summary', '/sales-timeline', '/product-trends', '/inventory-forecast'];

interface Harness {
  statusCode: number | null;
  body: unknown;
  /** The RPC arguments recorded by the fake supabase, in call order. */
  rpcCalls: { name: string; args: Record<string, unknown> }[];
}

/**
 * Builds the request/response pair the handler expects.
 *
 * `supabase` is injected by replacing the admin-client singleton — the same
 * approach the service tests avoid, but here the point is precisely to observe what
 * the *handler* passes downstream, and the handler obtains its client from that
 * singleton. The fake is only ever asked for the calls it recorded.
 */
function makePair(options: {
  query: Record<string, unknown>;
  canViewAllBranches: boolean;
  branchId: string | null;
  permissions: string[];
}): { request: Request; response: Response; captured: Harness } {
  const captured: Harness = { statusCode: 200, body: null, rpcCalls: [] };

  const response = {
    status(code: number) {
      captured.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      captured.body = payload;
      return this;
    },
    // The API's `sendSuccess` writes through `json`; `set`/`setHeader` are called
    // by Express internals a plain object cannot provide.
    set() { return this; },
    setHeader() { return this; },
    header() { return this; },
  } as unknown as Response;

  const request = {
    query: options.query,
    params: {},
    auth: {
      permissions: options.permissions,
      profile: {
        id: 'user-1',
        name: 'Tester',
        phone: '',
        position: '',
        roleId: 'role-1',
        branchId: options.branchId,
        canViewAllBranches: options.canViewAllBranches,
      },
    },
  } as unknown as Request;

  return { request, response, captured };
}

/** Runs a handler and returns either its captured response or the thrown error. */
async function invoke(
  path: string,
  options: Parameters<typeof makePair>[0],
): Promise<{ captured: Harness; error: unknown }> {
  const { request, response, captured } = makePair(options);
  let error: unknown;
  try {
    await handlerFor(path)(request, response);
  } catch (thrown) {
    error = thrown;
  }
  return { captured, error };
}

describe('analytics routes — the branch selector is permission-gated', () => {
  for (const path of BRANCH_SCOPED_PATHS) {
    it(`${path}: a staff account asking for another branch is refused with 403`, async () => {
      const { error } = await invoke(path, {
        query: { from: '2026-09-01', to: '2026-09-30', bucket: 'day', horizonDays: '30', branch: NASUGBU },
        canViewAllBranches: false,
        branchId: BALAYAN,
        permissions: ['analytics.read'],
      });

      assert.ok(error instanceof AppError, `expected a refusal on ${path}`);
      assert.equal(error.statusCode, 403);
      assert.equal(error.code, 'BRANCH_SELECTION_FORBIDDEN');
    });

    it(`${path}: a staff account asking for all branches is refused with 403`, async () => {
      const { error } = await invoke(path, {
        query: { from: '2026-09-01', to: '2026-09-30', bucket: 'day', horizonDays: '30', branch: 'all' },
        canViewAllBranches: false,
        branchId: BALAYAN,
        permissions: ['analytics.read'],
      });

      assert.ok(error instanceof AppError, `expected a refusal on ${path}`);
      assert.equal(error.statusCode, 403);
      assert.equal(error.code, 'BRANCH_SELECTION_FORBIDDEN');
    });
  }

  it('refuses a malformed branch value rather than ignoring it', async () => {
    // An over-long or empty value is a 400, not a silent fall-back to "my own
    // branch" — a request that named a branch and was answered with a different one
    // is the kind of thing that gets filed as "the report showed the wrong shop".
    const { error } = await invoke('/summary', {
      query: { from: '2026-09-01', to: '2026-09-30', branch: 'x'.repeat(200) },
      canViewAllBranches: true,
      branchId: BALAYAN,
      permissions: ['analytics.read'],
    });

    assert.ok(error instanceof AppError);
    assert.equal(error.statusCode, 400);
    assert.equal(error.code, 'INVALID_ANALYTICS_QUERY');
  });
});

describe('analytics routes — branch-comparison is head-office only', () => {
  it('is protected by a guard ahead of its handler', () => {
    // The comparison endpoint carries no `?branch=` and reads the branch list
    // itself, so its protection is entirely in the middleware stack. Asserting a
    // guard exists keeps that true if the route is ever edited.
    const layer = analyticsRouter.stack.find((entry) => entry.route?.path === '/branch-comparison');
    assert.ok(layer?.route, 'expected the branch-comparison route');
    assert.ok(
      layer.route.stack.length >= 2,
      'expected at least an authenticate guard and the handler',
    );
  });

  it('a staff account is refused by the head-office guard with 403', async () => {
    // Drives the guard directly, since the handler would need a live supabase.
    const layer = analyticsRouter.stack.find((entry) => entry.route?.path === '/branch-comparison');
    assert.ok(layer?.route);
    const guard = layer.route.stack.find((entry) => entry.handle.length === 3)?.handle;
    assert.ok(guard, 'expected a 3-arity guard (authenticate or requireHeadOffice)');

    // The second guard in the stack is `requireHeadOffice`.
    const guards = layer.route.stack.filter((entry) => entry.handle.length === 3);
    const headOfficeGuard = guards[1]?.handle;
    assert.ok(headOfficeGuard, 'expected requireHeadOffice in the stack');

    let error: unknown;
    const { request, response } = makePair({
      query: { from: '2026-09-01', to: '2026-09-30' },
      canViewAllBranches: false,
      branchId: BALAYAN,
      permissions: ['analytics.read'],
    });
    (headOfficeGuard as (req: unknown, res: unknown, next: (e?: unknown) => void) => void)(
      request,
      response,
      (thrown?: unknown) => { error = thrown; },
    );

    assert.ok(error instanceof AppError, 'requireHeadOffice must refuse a staff account');
    assert.equal(error.statusCode, 403);
    assert.equal(error.code, 'BRANCH_SELECTION_FORBIDDEN');
  });

  it('a head-office account passes the head-office guard', () => {
    const layer = analyticsRouter.stack.find((entry) => entry.route?.path === '/branch-comparison');
    assert.ok(layer?.route);
    const guards = layer.route.stack.filter((entry) => entry.handle.length === 3);
    const headOfficeGuard = guards[1]?.handle as (req: unknown, res: unknown, next: (e?: unknown) => void) => void;
    assert.ok(headOfficeGuard);

    let error: unknown;
    let advanced = false;
    const { request, response } = makePair({
      query: { from: '2026-09-01', to: '2026-09-30' },
      canViewAllBranches: true,
      branchId: BALAYAN,
      permissions: ['analytics.read'],
    });
    headOfficeGuard(request, response, (thrown?: unknown) => {
      if (thrown) error = thrown;
      else advanced = true;
    });

    assert.equal(error, undefined);
    assert.equal(advanced, true, 'a head-office account must reach the handler');
  });
});
