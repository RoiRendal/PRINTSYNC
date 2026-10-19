import { describe, it, expect } from 'vitest';
import type { InventoryForecastItem } from '../api/analyticsApi';
import {
  chartRows,
  daysOfCover,
  derivedStatus,
  endOfHorizon,
  forecastTableRows,
  forecastTiles,
  formatRunOutDate,
  hasSalesHistory,
  topReorderItems,
  runOutDate,
} from './forecastModel';

/** A forecast row, with the fields the model reads; the rest defaulted. */
function item(name: string, overrides: Partial<InventoryForecastItem> = {}): InventoryForecastItem {
  return {
    name,
    sku: name,
    currentStock: 0,
    reorderLevel: 0,
    avgDailyDemand: 0,
    forecastDemand: 0,
    recommendedReorder: 0,
    unitPrice: 0,
    status: 'healthy',
    r2: null,
    thinHistory: false,
    ...overrides,
  };
}

/** Monday 19 October 2026, midday — "today" for every date assertion below. */
const NOW = new Date(2026, 9, 19, 12, 0);

/**
 * The status word, and the contradiction it used to stand beside.
 *
 * The old rule compared stock against the reorder level and the forecast
 * separately, while the order quantity restored the level on top of the
 * projected need — so a row could read "healthy" next to "order 18".
 * That is the exact case first here, taken from the audit: T-Shirt
 * (Black), stock 21, level 20, forecast 19.
 */
describe('derivedStatus reads the recommendation it sits beside', () => {
  it('calls the audit’s "healthy with an order owed" row a warning', () => {
    const tshirt = item('T-Shirt (Black)', {
      currentStock: 21,
      reorderLevel: 20,
      forecastDemand: 19,
      recommendedReorder: 18,
    });

    expect(derivedStatus(tshirt)).toBe('warning');
  });

  it('is critical at or below the reorder level, whatever else is true', () => {
    const atLevel = item('Tarpaulin', { currentStock: 5, reorderLevel: 5, forecastDemand: 40, recommendedReorder: 40 });

    expect(derivedStatus(atLevel)).toBe('critical');
  });

  it('is healthy only when nothing is owed', () => {
    const wellStocked = item('Mug', { currentStock: 100, reorderLevel: 20, forecastDemand: 15, recommendedReorder: 0 });

    expect(derivedStatus(wellStocked)).toBe('healthy');
  });

  it('ignores the payload status — it is the old rule, shown nowhere', () => {
    // The server's rule compares stock against the forecast, so a row it
    // called "critical" can owe nothing; the table sorts and shows by the
    // derived status instead.
    const stale = item('Legacy', { currentStock: 100, reorderLevel: 5, forecastDemand: 80, recommendedReorder: 0, status: 'critical' });

    expect(derivedStatus(stale)).toBe('healthy');
  });
});

/**
 * Days of cover — the "by when" figure, and its two edges.
 *
 * A zero rate is not zero cover: "runs out today" is a different (and
 * wrong) statement from "no computable cover". The null is what the
 * render turns into a dash with a reason.
 */
describe('daysOfCover', () => {
  it('divides stock by the observed daily rate', () => {
    const row = item('Tarpaulin', { currentStock: 10, avgDailyDemand: 1.5 });

    expect(daysOfCover(row)).toBeCloseTo(6.667, 3);
  });

  it('is null — never 0 — when the rate is zero', () => {
    const neverSold = item('New Item', { currentStock: 12, avgDailyDemand: 0 });

    expect(daysOfCover(neverSold)).toBeNull();
  });
});

/**
 * The run-out day: floored onto the day cover actually reaches zero,
 * on the shop's own calendar, not UTC.
 */
describe('runOutDate', () => {
  it('floors partial days to the day stock hits zero', () => {
    // 10 units at 1.5/day runs out during day 7 (6.67 days of cover), so
    // the last day with stock is the 25th.
    const row = item('Tarpaulin', { currentStock: 10, avgDailyDemand: 1.5 });

    expect(formatRunOutDate(runOutDate(row, NOW)!)).toBe('Oct 25');
  });

  it('lands on the exact day when cover is a whole number', () => {
    const row = item('Stickers', { currentStock: 7, avgDailyDemand: 1 });

    expect(formatRunOutDate(runOutDate(row, NOW)!)).toBe('Oct 26');
  });

  it('is null when cover is not computable', () => {
    const neverSold = item('New Item', { currentStock: 12, avgDailyDemand: 0 });

    expect(runOutDate(neverSold, NOW)).toBeNull();
  });
});

describe('endOfHorizon', () => {
  it('is stock minus the projection: negative exactly where an order is owed', () => {
    const short = item('Mug Print', { currentStock: 3, forecastDemand: 9 });

    expect(endOfHorizon(short)).toBe(-6);
  });

  it('is positive when the projection fits inside the stock on hand', () => {
    const covered = item('T-Shirt (Black)', { currentStock: 21, forecastDemand: 19 });

    expect(endOfHorizon(covered)).toBe(2);
  });
});

describe('hasSalesHistory', () => {
  it('is false only when the window has nothing to say', () => {
    expect(hasSalesHistory(item('New Item'))).toBe(false);
    expect(hasSalesHistory(item('Fading', { avgDailyDemand: 0.2 }))).toBe(true);
    // A projection floored up from a rate: still history.
    expect(hasSalesHistory(item('Slow', { forecastDemand: 4 }))).toBe(true);
  });
});

/**
 * The table's order: the status it DISPLAYS, urgent first, then the
 * order quantity, then name ascending so the order is deterministic.
 */
describe('forecastTableRows', () => {
  const rows = forecastTableRows([
    item('Zeta', { currentStock: 21, reorderLevel: 20, forecastDemand: 19, recommendedReorder: 18 }),
    item('Alpha', { currentStock: 4, reorderLevel: 5, forecastDemand: 40, recommendedReorder: 41 }),
    item('Middle', { currentStock: 6, reorderLevel: 3, forecastDemand: 10, recommendedReorder: 7 }),
    item('Calm', { currentStock: 100, reorderLevel: 20, forecastDemand: 15, recommendedReorder: 0 }),
  ]);

  it('puts critical first, then warning, then healthy', () => {
    expect(rows.map((row) => derivedStatus(row))).toEqual(['critical', 'warning', 'warning', 'healthy']);
  });

  it('breaks a status tie by the order quantity, then the name', () => {
    // Statuses: Alpha critical, Zeta warning (owes 18), Middle warning (owes
    // 7), Calm healthy — so the two warnings sort by quantity, not name.
    expect(rows.map((row) => row.name)).toEqual(['Alpha', 'Zeta', 'Middle', 'Calm']);
  });

  it('returns every row — the catalogue fits, nothing is sliced off', () => {
    const many = Array.from({ length: 12 }, (_, index) => item(`Item ${index}`));

    expect(forecastTableRows(many)).toHaveLength(12);
  });

  it('breaks an exact order-quantity tie by name ascending', () => {
    const tied = forecastTableRows([
      item('Bravo', { currentStock: 6, reorderLevel: 3, forecastDemand: 10, recommendedReorder: 7 }),
      item('Alpha', { currentStock: 6, reorderLevel: 3, forecastDemand: 10, recommendedReorder: 7 }),
    ]);

    expect(tied.map((row) => row.name)).toEqual(['Alpha', 'Bravo']);
  });
});

/**
 * The chart draws the table's own order, its most urgent ten, so the
 * two views show one list — and no y-axis label can run into the next.
 */
describe('chartRows', () => {
  it('keeps the table’s order and takes its top ten', () => {
    // The two orders deliberately OPPOSE each other: the order quantity
    // falls as the index rises, the projected demand rises. A chart that
    // sorted by demand (the old chart did) would reverse this list — the
    // assertion below fails for that reason, not by luck.
    const many = Array.from({ length: 12 }, (_, index) =>
      item(`Item ${String(index).padStart(2, '0')}`, {
        currentStock: 100 - index * 5,
        reorderLevel: 10,
        forecastDemand: 10 + index * 5,
        recommendedReorder: 40 - index,
      }),
    );

    const rows = chartRows(many);

    expect(rows).toHaveLength(10);
    expect(rows.map((row) => row.fullName)).toEqual(forecastTableRows(many).slice(0, 10).map((row) => row.name));
    expect(rows[0].fullName).toBe('Item 00'); // highest order quantity, not highest demand
  });

  it('shortens a long label and keeps the full name for the tooltip', () => {
    const long = item('Lint-Free Microfiber Shop Towels (100 sheets)', { currentStock: 1 });

    const [row] = chartRows([long]);

    expect(row.label).toBe('Lint-Free Microfiber Shop T…');
    expect(row.label.length).toBeLessThanOrEqual(28);
    expect(row.fullName).toBe('Lint-Free Microfiber Shop Towels (100 sheets)');
  });

  it('leaves a short label alone', () => {
    const [row] = chartRows([item('Mug Print')]);

    expect(row.label).toBe('Mug Print');
  });
});

/**
 * The tiles count EVERY item — the same universe the table now shows, so
 * the tile and the rows cannot disagree about how many were counted.
 */
describe('forecastTiles', () => {
  const items = [
    item('Tarpaulin 3x5', { currentStock: 10, reorderLevel: 5, avgDailyDemand: 1.5, forecastDemand: 45, recommendedReorder: 40 }),
    item('Sublimation Shirt', { currentStock: 100, reorderLevel: 20, avgDailyDemand: 0.5, forecastDemand: 15, recommendedReorder: 0 }),
    item('Mug Print', { currentStock: 3, reorderLevel: 2, avgDailyDemand: 0.3, forecastDemand: 9, recommendedReorder: 8 }),
  ];

  it('totals the demand and the orders across every item', () => {
    const tiles = forecastTiles(items, NOW);

    expect(tiles.totalDemand).toBe(69); // 45 + 15 + 9
    expect(tiles.unitsToReorder).toBe(48); // 40 + 0 + 8
    expect(tiles.itemsToReorder).toBe(2); // the two that owe an order
  });

  it('names the soonest run-out with its day', () => {
    const tiles = forecastTiles(items, NOW);

    expect(tiles.soonest?.item.name).toBe('Tarpaulin 3x5'); // 6.7 days, the shortest cover
    expect(tiles.soonest?.daysOfCover).toBeCloseTo(6.667, 3);
    expect(formatRunOutDate(tiles.soonest!.runOut)).toBe('Oct 25');
  });

  it('has no soonest when no item has a computable cover', () => {
    const noRates = [item('Unsold A', { currentStock: 10 }), item('Unsold B', { currentStock: 4 })];

    expect(forecastTiles(noRates, NOW).soonest).toBeNull();
  });
});

describe('topReorderItems names what to buy first', () => {
  it('is the table\'s order, owed orders only, capped at five', () => {
    const many = [
      item('Alpha', { currentStock: 4, reorderLevel: 5, forecastDemand: 40, recommendedReorder: 41 }),
      item('Bravo', { currentStock: 6, reorderLevel: 3, forecastDemand: 10, recommendedReorder: 7 }),
      item('Calm', { currentStock: 100, reorderLevel: 20, forecastDemand: 15, recommendedReorder: 0 }),
      item('Delta', { currentStock: 2, reorderLevel: 2, forecastDemand: 30, recommendedReorder: 30 }),
      item('Echo', { currentStock: 8, reorderLevel: 5, forecastDemand: 9, recommendedReorder: 6 }),
      item('Foxtrot', { currentStock: 7, reorderLevel: 5, forecastDemand: 8, recommendedReorder: 6 }),
      item('Golf', { currentStock: 3, reorderLevel: 1, forecastDemand: 5, recommendedReorder: 3 }),
    ];

    const top = topReorderItems(many);

    // Alpha is critical (stock 4 under level 5) and owes the most, so it
    // leads; Delta is the other critical; then warnings by quantity:
    // Bravo 7, Echo/Foxtrot 6 (name ascending on the tie). Golf's 3 falls
    // past the cap of five.
    expect(top.map((entry) => entry.name)).toEqual(['Alpha', 'Delta', 'Bravo', 'Echo', 'Foxtrot']);
    expect(top[0]).toEqual({ name: 'Alpha', status: 'critical', qty: 41 });
    // Every entry owes something — the cap is taken from the owed list, so
    // no slot is spent on a healthy row.
    expect(top.every((entry) => entry.qty > 0)).toBe(true);
  });

  it('is empty when nothing is owed', () => {
    expect(topReorderItems([item('Calm', { currentStock: 100, reorderLevel: 20, recommendedReorder: 0 })])).toEqual([]);
  });
});
