import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import {
  getInventoryForecast,
  getProductTrends,
  getSalesTimeline,
} from '../../src/modules/analytics/analytics.service.js';
import { resetShopTimeZoneCache } from '../../src/shared/shopClock.js';
import { EXPORT_PAGE_SIZE } from '../../src/shared/pagination.js';
import { FakeSupabase, createFakeSupabase } from './helpers/fakeSupabase.js';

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

const RANGE = { from: '2026-09-01', to: '2026-09-30' };
const BRANCH_ID = '11111111-1111-4111-8111-111111111111';

/** A full first page: the exact row count that implies "ask for another page". */
function fullPage<T>(make: (index: number) => T): T[] {
  return Array.from({ length: EXPORT_PAGE_SIZE }, (_, index) => make(index));
}

/** The sentinel that only exists once the second page is read. */
const SECOND_PAGE_TOTAL = 987_654.32;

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
      // The zone read happens first and must not consume the queue above.
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    const timeline = await getSalesTimeline(fake.client, RANGE, 'day', BRANCH_ID);

    // Two requests, not one: a full page is followed by another, a short page ends it.
    assert.equal(
      fake.callsFor('sales_transactions').length,
      2,
      'a full first page must be followed by a second request',
    );

    // The sentinel is only reachable if page two was actually consumed. A service
    // that read one page reports 1,000 and the chart looks fine.
    const revenue = timeline.buckets.reduce((sum, bucket) => sum + bucket.revenue, 0);
    assert.equal(Math.round(revenue * 100) / 100, EXPORT_PAGE_SIZE + SECOND_PAGE_TOTAL);
  });

  it('getSalesTimeline asks for each page with an explicit range', async () => {
    const fake = createFakeSupabase()
      .queueTable(
        'sales_transactions',
        { data: fullPage(() => ({ total: 1, created_at: '2026-09-01T00:00:00.000Z' })) },
        { data: [] },
      )
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    await getSalesTimeline(fake.client, RANGE, 'day', BRANCH_ID);

    const ranges = fake
      .callsFor('sales_transactions')
      .map((call) => FakeSupabase.filterOf(call, 'range'))
      .filter((args): args is readonly unknown[] => args !== undefined);

    assert.equal(ranges.length, 2, 'every request should carry a range, including the first');
    assert.deepEqual(ranges[0], [0, EXPORT_PAGE_SIZE - 1]);
    assert.deepEqual(ranges[1], [EXPORT_PAGE_SIZE, EXPORT_PAGE_SIZE * 2 - 1]);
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

  it('getInventoryForecast pages the inventory read', async () => {
    // The inventory read has no filter of its own, so it is the one most likely to
    // cross the cap unnoticed as line items are added.
    const fake = createFakeSupabase()
      .onTable('sales_transaction_items', { data: [] })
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
      .onTable('business_settings', { data: { time_zone: 'UTC' } });

    await getSalesTimeline(fake.client, RANGE, 'day', BRANCH_ID);

    for (const call of fake.callsFor('sales_transactions')) {
      assert.ok(
        FakeSupabase.hasFilter(call, 'eq', ['branch_id', BRANCH_ID]),
        'every page must stay narrowed to the caller branch',
      );
    }
  });
});
