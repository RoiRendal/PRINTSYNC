import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { getInventoryForecast } from '../../src/modules/analytics/analytics.service.js';
import { resetShopTimeZoneCache } from '../../src/shared/shopClock.js';
import { createFakeSupabase, FakeSupabase } from './helpers/fakeSupabase.js';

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

const RANGE = { from: '2026-09-01', to: '2026-09-30' };
const HORIZON_DAYS = 30;
const BRANCH_ID = '11111111-1111-4111-8111-111111111111';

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

/**
 * Inventory fixtures carry a real stock and level so the reorder formula can be
 * exercised: the pure shortfall `forecast − stock`, and the status derivation.
 *
 * The three selling items start at stock 0 with level 0 — the fit is what these
 * cases are about, and a non-zero floor would add a reorder quantity that has
 * nothing to do with the trend. The blocked item is separate.
 */
const INVENTORY = [
  { id: 'item-rising', name: 'Rising Tee', sku: 'RS-1', stock: 0, reorder_level: 0, price: 100 },
  { id: 'item-flat', name: 'Flat Tee', sku: 'FL-1', stock: 0, reorder_level: 0, price: 100 },
  { id: 'item-falling', name: 'Falling Tee', sku: 'FA-1', stock: 0, reorder_level: 0, price: 100 },
  { id: 'item-idle', name: 'Idle Tee', sku: 'ID-1', stock: 0, reorder_level: 0, price: 100 },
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
];

async function forecastWith(sales: unknown[], inventory = INVENTORY) {
  const supabase = createFakeSupabase()
    .onTable('sales_transaction_items', { data: sales })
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

  /*
   * ---- The reorder quantity is the shortfall, and the status follows it ----
   *
   * The formula used to be `reorderLevel + forecast − stock`, which put the
   * level back in as safety stock and let a row read "healthy" beside a real
   * quantity — the Boss saw exactly that in production. The level is a
   * *trigger* now, not part of the order.
   */
  it('recommends the pure shortfall against the projection, not the level', async () => {
    // Stock 30, a flat 5/period series forecasting 20 over the horizon: the
    // projection is covered, so nothing is ordered — even though the level (10)
    // is far below the stock. The old formula would have said
    // 10 + 20 − 30 = 0 here too, so this case pins the floor, and the next pins
    // the disagreement.
    const { bySku } = await forecastWith(SALES, [
      { id: 'item-flat', name: 'Flat Tee', sku: 'FL-1', stock: 30, reorder_level: 10, price: 100 },
    ]);

    const flat = bySku.get('FL-1');
    assert.ok(flat);
    assert.equal(flat.forecastDemand, 20);
    assert.equal(flat.recommendedReorder, 0);
    assert.equal(flat.projectedEndStock, 10);
    assert.equal(flat.status, 'healthy');
  });

  it('orders only what the projection outruns, and never adds the level', async () => {
    // Stock 8 against a forecast of 20: 12 short. `End of Horizon` is −12. A
    // level of 50 does NOT enter the quantity (the old formula would have
    // ordered 50 + 20 − 8 = 62); it makes the item critical because the shelf
    // is already below it.
    const { bySku } = await forecastWith(SALES, [
      { id: 'item-flat', name: 'Flat Tee', sku: 'FL-1', stock: 8, reorder_level: 50, price: 100 },
    ]);

    const flat = bySku.get('FL-1');
    assert.ok(flat);
    assert.equal(flat.recommendedReorder, 12);
    assert.equal(flat.projectedEndStock, -12);
    assert.equal(flat.status, 'critical');
  });

  it('flags a warning when the projection outruns stock above the level', async () => {
    // Stock 15, level 5, forecast 20 → 5 short, and the level is not reached.
    const { bySku } = await forecastWith(SALES, [
      { id: 'item-flat', name: 'Flat Tee', sku: 'FL-1', stock: 15, reorder_level: 5, price: 100 },
    ]);

    const flat = bySku.get('FL-1');
    assert.ok(flat);
    assert.equal(flat.recommendedReorder, 5);
    assert.equal(flat.status, 'warning');
  });

  it('never reports a reorder quantity on a healthy row', async () => {
    // The invariant the Boss asked for: the two columns cannot disagree. This
    // runs over the whole fixture set, so any future status rule that stops
    // deriving from `recommendedReorder` fails here rather than on the screen.
    const { forecast } = await forecastWith(SALES);

    for (const item of forecast.items) {
      if (item.status === 'healthy') {
        assert.equal(
          item.recommendedReorder,
          0,
          `${item.name} is healthy but recommends reordering ${item.recommendedReorder}`,
        );
      }
      // And the corollary: any non-zero order is a warning or worse.
      if (item.recommendedReorder > 0) {
        assert.notEqual(item.status, 'healthy', `${item.name} recommends a reorder but reads healthy`);
      }
    }
  });

  it('reports units only — no financial projection rides along', async () => {
    /*
     * The panel this feeds used to draw an Income/Expenses chart. The "expenses"
     * series was `avgDailyDemand × unitPrice × 0.63 × 30`, where 0.63 was a
     * hardcoded cost ratio that nothing in the system produced, and it disagreed
     * with the forecast expenses beside it (which used the real `cost_price`).
     *
     * Asserted rather than left to the type checker, because a money figure
     * reappearing here is the first step of the same mistake, and it would
     * type-check perfectly well. `unitPrice` was the last money field on the
     * item — unused by the panel — and it too is gone.
     */
    const { forecast } = await forecastWith(SALES);

    assert.equal('projectedRevenue' in forecast, false);
    assert.equal('projectedCogs' in forecast, false);
    assert.equal('unitPrice' in forecast.items[0]!, false);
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
