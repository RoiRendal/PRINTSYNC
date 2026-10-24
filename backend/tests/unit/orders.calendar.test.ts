import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import {
  assertCalendarWindow,
  calendarSpanDays,
  listOrderCalendar,
  MAX_CALENDAR_SPAN_DAYS,
  UNDATED_PREVIEW_LIMIT,
} from '../../src/modules/orders/orders.service.js';
import { calendarQuerySchema, ordersRouter } from '../../src/routes/orders.routes.js';
import { resetShopTimeZoneCache, shopToday } from '../../src/shared/shopClock.js';
import { assertAppError } from './helpers/assertAppError.js';
import { createFakeSupabase, type FakeCall } from './helpers/fakeSupabase.js';

/**
 * The calendar's read: a **window**, not a page.
 *
 * The list endpoint pages the newest 20 rows, which is the wrong question for a
 * calendar — a month view needs every job *in that month*, however old it is.
 * These tests pin the shape of the query (which column the window is applied to,
 * and that it is an inclusive range), the projection, and the two things a
 * calendar can silently get wrong: an order taken before 08:00 landing on the
 * previous day, and a job with no due date disappearing without a word.
 */

const BRANCH = 'branch-balayan';
const SHOP_TZ = 'Asia/Manila';

/** One visible month, so the scheduling-filter tests can vary only their own flag. */
const WINDOW = { from: '2026-10-25', to: '2026-12-05', anchor: 'due' } as const;

/** One `orders` row, as PostgREST hands it back. */
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'order-1',
    customer: 'Acme Print Co',
    status: 'In Production',
    due_date: '2026-10-28',
    amount: 1250.5,
    is_custom: true,
    created_at: '2026-10-24T04:11:02.117Z',
    updated_at: '2026-10-24T05:00:00.000Z',
    ...overrides,
  };
}

function setup() {
  const fake = createFakeSupabase();
  // The shop's own zone. `getShopTimeZone` falls back to Asia/Manila anyway, but
  // configuring it keeps the fallback warning out of the run and proves the
  // conversion reads the setting rather than a constant.
  fake.onTable('business_settings', { data: { time_zone: SHOP_TZ } });
  return fake;
}

/** The filters of the nth `orders` read, without the paging range. */
function filtersOf(fake: ReturnType<typeof setup>, index = 0): FakeCall['filters'] {
  const calls = fake.calls.filter((call) => call.target === 'orders');
  const call = calls[index];
  assert.ok(call, `expected an orders read at index ${index}, saw ${calls.length}`);
  return call.filters.filter((filter) => filter.method !== 'range');
}

beforeEach(() => {
  // The zone is cached per branch for 30s; a cached value from another file's
  // fixtures would make the conversion assertions below vacuous.
  resetShopTimeZoneCache();
});

describe('listOrderCalendar — the window', () => {
  it('windows the due date, on the board only, with a total order for paging', async () => {
    const fake = setup();
    fake.queueTable('orders', { data: [row()] }, { data: [] });

    await listOrderCalendar(fake.client, { from: '2026-10-25', to: '2026-12-05', anchor: 'due' }, BRANCH);

    assert.deepEqual(filtersOf(fake), [
      { method: 'eq', args: ['branch_id', BRANCH] },
      // The archive is not the board: an archived job is off it by definition.
      { method: 'is', args: ['archived_at', null] },
      // Inclusive at both ends — a job due on the last day of the grid is on screen.
      { method: 'gte', args: ['due_date', '2026-10-25'] },
      { method: 'lte', args: ['due_date', '2026-12-05'] },
      // `id` is not tidiness: offset paging over a sort with duplicates can return
      // a row twice and skip another.
      { method: 'order', args: ['due_date', { ascending: true }] },
      { method: 'order', args: ['id', { ascending: true }] },
    ]);
  });

  it('drops the branch predicate for the combined view, and keeps the window', async () => {
    const fake = setup();
    fake.queueTable('orders', { data: [row()] }, { data: [] });

    await listOrderCalendar(fake.client, { from: '2026-10-25', to: '2026-12-05', anchor: 'due' }, null);

    const filters = filtersOf(fake);
    // `null` is head office's combined view — the route refuses anyone else before
    // it gets here. What must not happen is a silent fallback to some branch.
    assert.deepEqual(
      filters.filter((filter) => filter.method === 'eq' && filter.args[0] === 'branch_id'),
      [],
    );
    // And the rest of the query survives: dropping the branch must not drop the
    // board predicate or the window with it.
    assert.ok(filters.some((filter) => filter.method === 'is' && filter.args[0] === 'archived_at'));
    assert.ok(filters.some((filter) => filter.method === 'gte' && filter.args[0] === 'due_date'));
    assert.ok(filters.some((filter) => filter.method === 'lte' && filter.args[0] === 'due_date'));
  });

  /*
   * The calendar issues TWO orders queries — the window, and the undated preview
   * under it. The first version of the combined view guarded only the window, and
   * `.eq('branch_id', null)` serialised as `branch_id=eq.null`, which PostgREST
   * answers with `invalid input syntax for type uuid` — the whole calendar 503'd
   * for head office. The unit test above was green throughout, because it pinned
   * the window query and never looked at this one. A live probe found it; this
   * test is what keeps it found.
   */
  it('applies the same branch guard to the undated preview', async () => {
    const fake = setup();
    fake.queueTable('orders', { data: [row()] }, { data: [row({ due_date: null })] });

    await listOrderCalendar(fake.client, { from: '2026-10-25', to: '2026-12-05', anchor: 'due' }, null);

    const undated = filtersOf(fake, 1);
    assert.deepEqual(
      undated.filter((filter) => filter.method === 'eq' && filter.args[0] === 'branch_id'),
      [],
    );
    // The preview is still "undated and on the board" — dropping the branch must
    // not drop its own predicates.
    assert.ok(undated.some((filter) => filter.method === 'is' && filter.args[0] === 'due_date'));
    assert.ok(undated.some((filter) => filter.method === 'is' && filter.args[0] === 'archived_at'));
  });

  /*
   * The dashboard's three scheduling filters, on the calendar's copy of the board.
   *
   * The calendar is a second drawing of the same list, so these must mean exactly
   * what they mean there — including that a date filter implies "open only".
   */
  describe('the scheduling filters', () => {
    it('?open=true excludes the two finished phases and nothing about dates', async () => {
      const fake = setup();
      fake.queueTable('orders', { data: [row()] }, { data: [] });

      await listOrderCalendar(fake.client, { ...WINDOW, openOnly: true }, BRANCH);

      const filters = filtersOf(fake);
      assert.ok(filters.some((f) => f.method === 'not' && f.args[0] === 'status'));
      // "Open" says nothing about when the work is promised.
      assert.deepEqual(
        filters.filter((f) => f.method === 'eq' && f.args[0] === 'due_date'),
        [],
      );
    });

    it('?due=today compares against the shop day, and implies open-only', async () => {
      const fake = setup();
      fake.queueTable('orders', { data: [row()] }, { data: [] });

      await listOrderCalendar(fake.client, { ...WINDOW, dueToday: true }, BRANCH);

      const filters = filtersOf(fake);
      // The tile counts `dueToday` over open work, so the calendar must too.
      assert.ok(filters.some((f) => f.method === 'not' && f.args[0] === 'status'));
      assert.ok(filters.some((f) => f.method === 'eq' && f.args[0] === 'due_date' && f.args[1] === shopToday(SHOP_TZ)));
    });

    it('?overdue=true compares strictly before the shop day', async () => {
      const fake = setup();
      fake.queueTable('orders', { data: [row()] }, { data: [] });

      await listOrderCalendar(fake.client, { ...WINDOW, overdue: true }, BRANCH);

      const filters = filtersOf(fake);
      assert.ok(filters.some((f) => f.method === 'not' && f.args[0] === 'status'));
      assert.ok(filters.some((f) => f.method === 'lt' && f.args[0] === 'due_date' && f.args[1] === shopToday(SHOP_TZ)));
    });

    it('applies no schedule predicate when none is asked for', async () => {
      const fake = setup();
      fake.queueTable('orders', { data: [row()] }, { data: [] });

      await listOrderCalendar(fake.client, WINDOW, BRANCH);

      const filters = filtersOf(fake);
      assert.deepEqual(filters.filter((f) => f.method === 'not'), []);
      assert.deepEqual(filters.filter((f) => f.method === 'lt' && f.args[0] === 'due_date'), []);
    });

    it('skips the undated preview entirely under a date filter', async () => {
      /*
       * A date filter excludes every job that has no date, by definition — so the
       * preview that exists to surface exactly those jobs has nothing to show, and
       * running it would report "12 undated" under a "Due today" heading.
       */
      const fake = setup();
      fake.queueTable('orders', { data: [row()] });

      const result = await listOrderCalendar(fake.client, { ...WINDOW, overdue: true }, BRANCH);

      const ordersReads = fake.calls.filter((call) => call.target === 'orders');
      assert.equal(ordersReads.length, 1, 'only the window query should run');
      assert.deepEqual(result.undated, { count: 0, events: [] });
    });
  });

  it('windows created_at in the SHOP zone, not UTC, when the anchor is the order date', async () => {
    const fake = setup();
    fake.queueTable('orders', { data: [] });

    await listOrderCalendar(fake.client, { from: '2026-10-01', to: '2026-10-31', anchor: 'created' }, BRANCH);

    const filters = filtersOf(fake);
    // Manila is UTC+8: 1 October begins at 16:00 UTC on 30 September, and
    // 31 October ends at 15:59:59.999 UTC. A UTC boundary would drop the whole
    // morning shift of the first and admit eight hours of the last.
    assert.deepEqual(
      filters.filter((filter) => filter.method === 'gte' || filter.method === 'lte'),
      [
        { method: 'gte', args: ['created_at', '2026-09-30T16:00:00.000Z'] },
        { method: 'lte', args: ['created_at', '2026-10-31T15:59:59.999Z'] },
      ],
    );
    assert.deepEqual(
      filters.filter((filter) => filter.method === 'order'),
      [
        { method: 'order', args: ['created_at', { ascending: true }] },
        { method: 'order', args: ['id', { ascending: true }] },
      ],
    );
  });

  it('carries the status filter onto the window AND the undated tail', async () => {
    const fake = setup();
    fake.queueTable('orders', { data: [] }, { data: [] });

    await listOrderCalendar(
      fake.client,
      { from: '2026-10-25', to: '2026-11-05', anchor: 'due', status: 'In Production' },
      BRANCH,
    );

    assert.ok(filtersOf(fake, 0).some((filter) => filter.method === 'eq' && filter.args[0] === 'status'));
    assert.ok(filtersOf(fake, 1).some((filter) => filter.method === 'eq' && filter.args[0] === 'status'));
  });

  it('pages until a short page, so a busy month is not cut at PostgREST’s silent 1,000', async () => {
    const fake = setup();
    const firstPage = Array.from({ length: 1000 }, (_, index) => row({ id: `order-${index}` }));
    fake.queueTable('orders', { data: firstPage }, { data: [row({ id: 'order-last' })] });

    const result = await listOrderCalendar(
      fake.client,
      { from: '2026-10-01', to: '2026-10-31', anchor: 'created' },
      BRANCH,
    );

    assert.equal(result.events.length, 1001);
    /*
     * One recorded query, two ranges: the fake records a query when it starts,
     * and `fetchAllPages` re-ranges the same builder. The offsets are what prove
     * the second page was actually asked for rather than the first re-read.
     */
    const ranges = fake.calls
      .filter((call) => call.target === 'orders')
      .flatMap((call) => call.filters.filter((filter) => filter.method === 'range'));
    assert.deepEqual(
      ranges.map((filter) => filter.args),
      [
        [0, 999],
        [1000, 1999],
      ],
    );
  });

  it('reports a failed read as an outage rather than an empty month', async () => {
    const fake = setup();
    fake.queueTable('orders', { data: null, error: { message: 'boom' } });

    await assertAppError(
      () => listOrderCalendar(fake.client, { from: '2026-10-01', to: '2026-10-31', anchor: 'created' }, BRANCH),
      503,
      'ORDERS_LOOKUP_FAILED',
      'calendar',
    );
  });
});

describe('listOrderCalendar — the projection', () => {
  it('maps a row to the event the grid draws', async () => {
    const fake = setup();
    fake.queueTable('orders', { data: [row()] }, { data: [] });

    const { events } = await listOrderCalendar(
      fake.client,
      { from: '2026-10-25', to: '2026-11-05', anchor: 'due' },
      BRANCH,
    );

    assert.deepEqual(events, [
      {
        id: 'order-1',
        customer: 'Acme Print Co',
        status: 'In Production',
        dueDate: '2026-10-28',
        // 04:11 UTC is 12:11 in Manila — the same day, which is the point.
        date: '2026-10-24',
        amount: 1250.5,
        isCustom: true,
        updatedAt: '2026-10-24T05:00:00.000Z',
      },
    ]);
  });

  it('dates a job in the shop’s day, not UTC’s — the 07:30 sale belongs to that morning', async () => {
    const fake = setup();
    // 2026-10-23T23:30Z is 07:30 on the 24th in Manila.
    fake.queueTable('orders', { data: [row({ created_at: '2026-10-23T23:30:00.000Z' })] }, { data: [] });

    const { events } = await listOrderCalendar(
      fake.client,
      { from: '2026-10-25', to: '2026-11-05', anchor: 'due' },
      BRANCH,
    );

    assert.equal(events[0]?.date, '2026-10-24');
  });

  it('omits dueDate entirely for a job that predates the field', async () => {
    const fake = setup();
    fake.queueTable('orders', { data: [] }, { data: [row({ due_date: null })] });

    const result = await listOrderCalendar(
      fake.client,
      { from: '2026-10-25', to: '2026-11-05', anchor: 'due' },
      BRANCH,
    );

    const [undated] = result.undated.events;
    assert.ok(undated);
    // Absent, never `''`: `undefined` is what the contract means by "no date".
    assert.equal('dueDate' in undated, false);
  });
});

describe('listOrderCalendar — the undated tail', () => {
  it('reports the jobs a due-date calendar cannot place, with their count', async () => {
    const fake = setup();
    fake.queueTable('orders', { data: [row()] }, { data: [row({ id: 'u1', due_date: null }), row({ id: 'u2', due_date: null })] });

    const result = await listOrderCalendar(
      fake.client,
      { from: '2026-10-25', to: '2026-11-05', anchor: 'due' },
      BRANCH,
    );

    assert.equal(result.undated.count, 2);
    assert.deepEqual(
      result.undated.events.map((event) => event.id),
      ['u1', 'u2'],
    );
    // The second read is the undated one, and it is a null test rather than a range.
    assert.ok(filtersOf(fake, 1).some((filter) => filter.method === 'is' && filter.args[0] === 'due_date'));
  });

  it('caps the preview at 100 but reports the true count', async () => {
    const fake = setup();
    const undated = Array.from({ length: 105 }, (_, index) => row({ id: `u${index}`, due_date: null }));
    fake.queueTable('orders', { data: [] }, { data: undated });

    const result = await listOrderCalendar(
      fake.client,
      { from: '2026-10-25', to: '2026-11-05', anchor: 'due' },
      BRANCH,
    );

    assert.equal(result.undated.count, 105);
    assert.equal(result.undated.events.length, UNDATED_PREVIEW_LIMIT);
  });

  it('does not look for one at all when the calendar is plotted by order date', async () => {
    const fake = setup();
    fake.queueTable('orders', { data: [row()] });

    const result = await listOrderCalendar(
      fake.client,
      { from: '2026-10-01', to: '2026-10-31', anchor: 'created' },
      BRANCH,
    );

    // Every order has the day it was taken, so there is no invisible tail — and
    // no second read to pay for one.
    assert.deepEqual(result.undated, { count: 0, events: [] });
    assert.equal(fake.calls.filter((call) => call.target === 'orders').length, 1);
  });
});

describe('listOrderCalendar — the unpaid filter', () => {
  it('drops the jobs whose payments already cover them', async () => {
    const fake = setup();
    fake.queueTable(
      'orders',
      { data: [row({ id: 'paid', amount: 500 }), row({ id: 'owed', amount: 500 })] },
      { data: [] },
    );
    fake.onTable('order_payments', {
      data: [
        { order_id: 'paid', amount: 500 },
        { order_id: 'owed', amount: 100 },
      ],
    });

    const result = await listOrderCalendar(
      fake.client,
      { from: '2026-10-25', to: '2026-11-05', anchor: 'due', unpaid: true },
      BRANCH,
    );

    assert.deepEqual(
      result.events.map((event) => event.id),
      ['owed'],
    );
  });

  it('never reads a payment when the filter is off', async () => {
    const fake = setup();
    fake.queueTable('orders', { data: [row()] }, { data: [] });

    await listOrderCalendar(fake.client, { from: '2026-10-25', to: '2026-11-05', anchor: 'due' }, BRANCH);

    // The whole point of the slim projection is not paying for reads the grid
    // does not draw — and a payment sum is exactly that when nobody asked.
    assert.equal(fake.calls.filter((call) => call.target === 'order_payments').length, 0);
  });
});

describe('calendarSpanDays', () => {
  it('counts whole days between two keys, and goes negative backwards', () => {
    assert.equal(calendarSpanDays('2026-10-01', '2026-10-01'), 0);
    assert.equal(calendarSpanDays('2026-10-01', '2026-10-02'), 1);
    assert.equal(calendarSpanDays('2026-10-01', '2026-10-31'), 30);
    assert.equal(calendarSpanDays('2026-10-31', '2026-10-01'), -30);
    // A leap day is a day, not a rounding error.
    assert.equal(calendarSpanDays('2028-02-28', '2028-03-01'), 2);
  });

  it('agrees with the route’s ceiling — a month grid fits, two months and a bit is the edge', () => {
    // 42 days is the widest a month grid ever gets; 62 leaves room for a
    // week view's seven days plus a month of context.
    assert.ok(calendarSpanDays('2026-09-27', '2026-11-07') < MAX_CALENDAR_SPAN_DAYS);
  });
});

describe('assertCalendarWindow', () => {
  it('refuses a backwards window instead of answering an empty month', async () => {
    await assertAppError(
      async () => assertCalendarWindow('2026-10-31', '2026-10-01'),
      400,
      'INVALID_ORDER_QUERY',
      'ends before it starts',
    );
  });

  it('refuses a window wider than the limit, and names the limit', async () => {
    await assertAppError(
      async () => assertCalendarWindow('2026-01-01', '2026-12-31'),
      400,
      'INVALID_ORDER_QUERY',
      `${MAX_CALENDAR_SPAN_DAYS} days`,
    );
  });

  it('allows the widest grid and refuses the day after it', async () => {
    // 62 days inclusive is the ceiling — a month grid (42) and a week (7) both fit
    // with room to spare.
    await assert.doesNotReject(async () => assertCalendarWindow('2026-09-01', '2026-11-01'));
    await assertAppError(
      async () => assertCalendarWindow('2026-09-01', '2026-11-02'),
      400,
      'INVALID_ORDER_QUERY',
    );
  });
});

describe('the /calendar route', () => {
  it('is registered before /:id, or Express reads "calendar" as an order id', () => {
    // The same trap `/summary` sits ahead of. It cannot be caught by calling the
    // service — the route simply never runs — so the registration order is what
    // gets asserted.
    const stack = (ordersRouter as unknown as { stack: Array<{ route?: { path?: string } }> }).stack;
    const paths = stack
      .map((layer) => layer.route?.path)
      .filter((path): path is string => typeof path === 'string');

    const calendar = paths.indexOf('/calendar');
    const byId = paths.indexOf('/:id');
    assert.ok(calendar >= 0, `expected a /calendar route, saw: ${paths.join(', ')}`);
    assert.ok(byId >= 0, `expected a /:id route, saw: ${paths.join(', ')}`);
    assert.ok(calendar < byId, `/calendar is registered after /:id — ${paths.join(', ')}`);
  });
});

describe('calendarQuerySchema', () => {
  it('requires both ends of the window, as real dates', () => {
    assert.equal(calendarQuerySchema.safeParse({ from: '2026-10-01', to: '2026-10-31' }).success, true);
    assert.equal(calendarQuerySchema.safeParse({ to: '2026-10-31' }).success, false);
    assert.equal(calendarQuerySchema.safeParse({ from: '2026-10-01' }).success, false);
    assert.equal(calendarQuerySchema.safeParse({ from: '2026-10-01', to: '2026-02-31' }).success, false);
  });

  it('accepts the two anchors and refuses a third', () => {
    assert.equal(calendarQuerySchema.safeParse({ from: '2026-10-01', to: '2026-10-31', anchor: 'due' }).success, true);
    assert.equal(calendarQuerySchema.safeParse({ from: '2026-10-01', to: '2026-10-31', anchor: 'created' }).success, true);
    assert.equal(calendarQuerySchema.safeParse({ from: '2026-10-01', to: '2026-10-31', anchor: 'delivery' }).success, false);
  });

  it('reads unpaid the way the list does — only the literal "true"', () => {
    const base = { from: '2026-10-01', to: '2026-10-31' };
    assert.equal(calendarQuerySchema.safeParse({ ...base, unpaid: 'true' }).success, true);
    // `z.coerce.boolean()` would read this as true, which is why the list does
    // not use it either.
    assert.equal(calendarQuerySchema.safeParse({ ...base, unpaid: 'false' }).success, false);
  });
});
