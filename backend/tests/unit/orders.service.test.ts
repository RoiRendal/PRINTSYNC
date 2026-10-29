import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  archiveOrder,
  createOrder,
  deleteOrder,
  exportOrders,
  getOrder,
  getOrdersSummary,
  listOrders,
  restoreOrder,
  updateOrder,
  type OrderLineItem,
} from '../../src/modules/orders/orders.service.js';
import { createFakeSupabase, FakeSupabase } from './helpers/fakeSupabase.js';
import { assertAppError } from './helpers/assertAppError.js';
import { shopToday } from '../../src/shared/shopClock.js';
import { runWithRequestContext } from '../../src/shared/requestContext.js';

/**
 * A request as `middleware/requestId.ts` would have established it.
 *
 * The money RPCs write their own audit row, so these three values have to reach
 * them or the row is unattributable. `runWithRequestContext` is the real
 * mechanism, not a stand-in for it.
 */
const REQUEST_CONTEXT = {
  requestId: 'req-test-1',
  ipAddress: '203.0.113.9',
  userAgent: 'till/1.0',
};

/**
 * The branch every call is made as, and the branch every fixture row is filed
 * under. An order is owned by the branch that took it (migration
 * 20261002000300), so reads and writes carry `branch_id` and the `orders` table
 * is the only place it is stored — the line items and payments inherit it
 * through their parent and have no column of their own.
 */
const BRANCH = 'branch-balayan';

const ORDER_ROW = {
  id: 'order-1',
  customer: 'Acme Print Co',
  customer_id: 'customer-1',
  due_date: '2026-09-30',
  /*
   * `Pending` because it is the ONLY phase an order's details can be edited in
   * (see `EDITABLE_STATUS` in the service), and every test below is an edit. A
   * fixture in any other phase is refused before the behaviour under test is
   * reached — the phase gate has its own tests at the foot of `updateOrder`.
   */
  status: 'Pending',
  amount: 500,
  // The printing charge column, `not null default 0`. A row that predates the
  // field reads back as carrying no charge, which is what the mapper's `?? 0`
  // produces — the column itself can never be null.
  printing_cost: 0,
  notes: 'Rush job',
  is_custom: true,
  branch_id: BRANCH,
  created_at: '2026-09-15T08:30:00.000Z',
  updated_at: '2026-09-15T08:30:00.000Z',
};

const ITEM_ROWS = [
  // The Banner line names a process and carries a printing charge; the Sticker
  // line does neither, which is the shape of a line that is not printed.
  { order_id: 'order-1', inventory_item_id: 'inv-1', design_id: null, name: 'Banner', quantity: 2, unit_price: 150, print_type: 'sublimation', printing_cost: 350 },
  { order_id: 'order-1', inventory_item_id: null, design_id: 'design-1', name: 'Sticker', quantity: 3, unit_price: 50, print_type: null, printing_cost: 0 },
];

const PAYMENT_ROWS = [
  { order_id: 'order-1', amount: 200 },
  { order_id: 'order-1', amount: 50 },
];

/**
 * Queues the child reads every order hydration performs. Both lookups are
 * issued with `Promise.all`, so a response must exist for each even when the
 * test only cares about one of them failing.
 */
function queueOrderChildren(
  db: FakeSupabase,
  items: Record<string, unknown>[] = ITEM_ROWS,
  payments: Record<string, unknown>[] = PAYMENT_ROWS,
): void {
  db.queueTable('order_items', { data: items, error: null });
  db.queueTable('order_payments', { data: payments, error: null });
}

/** Queues a paginated `orders` read (array result + count). */
function queueOrderList(db: FakeSupabase, rows: Record<string, unknown>[], count = rows.length): void {
  db.queueTable('orders', { data: rows, error: null, count });
  queueOrderChildren(db);
}

/** Queues a single-order read (`maybeSingle()` returns the row itself). */
function queueOrderSingle(db: FakeSupabase, row: Record<string, unknown> | null = ORDER_ROW): void {
  db.queueTable('orders', { data: row, error: null });
  queueOrderChildren(db);
}

/*
 * `getShopTimeZone` reads `business_settings` to decide which calendar day an
 * order's date is rendered in. Every hydration path now passes the caller's
 * branch, so the time-zone read is branch-scoped too — which means the fake must
 * answer it. The row below is the Balayan settings row.
 */
const SETTINGS_ROW = {
  branch_id: BRANCH,
  timezone: 'Asia/Manila',
  currency: 'PHP',
};

/** Queues the branch time-zone read every hydration performs. */
function queueShopTimeZone(db: FakeSupabase, timeZone: string = 'Asia/Manila'): void {
  db.queueTable('business_settings', { data: { ...SETTINGS_ROW, timezone: timeZone }, error: null });
}

describe('orders.service', () => {
  describe('listOrders', () => {
    it('maps joined rows into a domain order record', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      const [order] = (await listOrders(db.client, { page: 1, limit: 20 }, BRANCH)).data;

      assert.ok(order);
      assert.equal(order.id, 'order-1');
      assert.equal(order.customer, 'Acme Print Co');
      assert.equal(order.customerId, 'customer-1');
      assert.equal(order.dueDate, '2026-09-30');
      // `item` is a comma-joined summary of the line item names.
      assert.equal(order.item, 'Banner, Sticker');
      // quantity is the sum of line item quantities.
      assert.equal(order.quantity, 5);
      assert.equal(order.amount, 500);
      // totalPaid is the sum of every payment row for the order.
      assert.equal(order.totalPaid, 250);
      assert.equal(order.balanceDue, 250);
      assert.equal(order.designId, 'design-1');
      assert.equal(order.notes, 'Rush job');
      assert.equal(order.isCustom, true);
      assert.equal(order.date, '2026-09-15');
      // The apparel printing charge, read straight off the column. Zero is the
      // "no printing service on this order" case the default writes.
      assert.equal(order.printingCost, 0);
      // `lineDiscount` is now part of the line contract. The fixture rows carry
      // no `line_discount` column, which is the "row written before per-line
      // discounts existed" case, so the mapper must default it to 0 rather than
      // emit undefined.
      //
      // `printType` is the opposite: it has no default, because a line that is
      // not printed has no process to name. The Banner row names one, the
      // Sticker row does not, and both spellings must survive the mapper.
      // `printingCost` is per line since 20261018000300 — the column is
      // `not null default 0`, so a line always reads a figure and an absent
      // column (a legacy row) reads 0 rather than undefined.
      assert.deepEqual(order.lineItems, [
        { itemId: 'inv-1', designId: undefined, name: 'Banner', quantity: 2, unitPrice: 150, lineDiscount: 0, printType: 'sublimation', printingCost: 350 },
        { itemId: undefined, designId: 'design-1', name: 'Sticker', quantity: 3, unitPrice: 50, lineDiscount: 0, printType: undefined, printingCost: 0 },
      ] satisfies OrderLineItem[]);
    });

    it('maps a non-zero printing charge onto the order', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [{ ...ORDER_ROW, amount: 850, printing_cost: 350 }]);
      queueShopTimeZone(db);

      const [order] = (await listOrders(db.client, { page: 1, limit: 20 }, BRANCH)).data;

      assert.equal(order?.amount, 850);
      assert.equal(order?.printingCost, 350);
    });

    it('narrows the list to the caller\'s branch', async () => {
      // An order list is a shop's own book. Without the predicate the table
      // would mix both branches and `total` would count them together.
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 1, limit: 20 }, BRANCH);

      assert.ok(FakeSupabase.hasFilter(db.callsFor('orders')[0], 'eq', ['branch_id', BRANCH]));
    });

    it('translates page/limit into an inclusive Supabase range', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 3, limit: 10 }, BRANCH);

      assert.deepEqual(FakeSupabase.filterOf(db.callsFor('orders')[0], 'range'), [20, 29]);
    });

    it('returns the pagination envelope with the exact row count', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      const response = await listOrders(db.client, { page: 2, limit: 5 }, BRANCH);

      assert.equal(response.total, 1);
      assert.equal(response.page, 2);
      assert.equal(response.limit, 5);
      assert.equal(response.data.length, 1);
    });

    it('filters by status in the query rather than in memory', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 1, limit: 20 }, BRANCH, { status: 'Ready for Pickup' });

      const call = db.callsFor('orders')[0];
      assert.deepEqual(FakeSupabase.filtersOf(call, 'eq'), [
        ['branch_id', BRANCH],
        ['status', 'Ready for Pickup'],
      ]);
    });

    it('sends no status filter when none was asked for', async () => {
      // The inverse bug: a filter applied unconditionally would hide orders from
      // every caller that never asked to filter, and the list would look broken
      // rather than over-eager. The branch filter is the only `.eq` expected.
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 1, limit: 20 }, BRANCH);

      assert.deepEqual(FakeSupabase.filtersOf(db.callsFor('orders')[0], 'eq'), [['branch_id', BRANCH]]);
    });

    it('reports the filtered total, not the table total', async () => {
      // The fake returns whatever `count` is queued, standing in for what PostgREST
      // computes once the filter is applied. The assertion that matters is that the
      // service passes that number straight through instead of substituting its own.
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW], 7);
      queueShopTimeZone(db);

      const response = await listOrders(db.client, { page: 1, limit: 20 }, BRANCH, { status: 'Ready for Pickup' });

      assert.equal(response.total, 7);
      assert.equal(response.data.length, 1);
    });

    it('still applies the range to a filtered query', async () => {
      // Filtering must not displace paging: a filtered list that always returned
      // page 1 would be a different bug with the same symptom.
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 2, limit: 5 }, BRANCH, { status: 'Pending' });

      const call = db.callsFor('orders')[0];
      assert.ok(FakeSupabase.hasFilter(call, 'eq', ['status', 'Pending']));
      assert.deepEqual(FakeSupabase.filterOf(call, 'range'), [5, 9]);
    });

    it('treats a null count as zero rather than NaN', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: [], error: null, count: null });

      const response = await listOrders(db.client, { page: 1, limit: 20 }, BRANCH);

      assert.equal(response.total, 0);
    });

    it('skips the item and payment lookups when the page is empty', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: [], error: null, count: 0 });

      const response = await listOrders(db.client, { page: 1, limit: 20 }, BRANCH);

      assert.deepEqual(response.data, []);
      assert.equal(db.callsFor('order_items').length, 0);
      assert.equal(db.callsFor('order_payments').length, 0);
    });

    it('maps a lookup failure to a 503 ORDERS_LOOKUP_FAILED', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: null, error: { message: 'connection reset' } });

      await assertAppError(() => listOrders(db.client, { page: 1, limit: 20 }, BRANCH), 503, 'ORDERS_LOOKUP_FAILED');
    });

    it('maps a line item lookup failure to a 503', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: [ORDER_ROW], error: null, count: 1 });
      db.queueTable('order_items', { data: null, error: { message: 'boom' } });
      db.queueTable('order_payments', { data: [], error: null });

      await assertAppError(() => listOrders(db.client, { page: 1, limit: 20 }, BRANCH), 503, 'ORDER_ITEMS_LOOKUP_FAILED');
    });

    it('hides archived jobs from the board', async () => {
      // The whole point of archiving: the job leaves the list. A list that forgot
      // this predicate would still return it, and no other assertion could tell.
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 1, limit: 20 }, BRANCH);

      const call = db.callsFor('orders')[0];
      assert.ok(FakeSupabase.hasFilter(call, 'is', ['archived_at', null]));
      // And not the opposite one: carrying both would return nothing at all.
      assert.equal(FakeSupabase.filterOf(call, 'not'), undefined);
    });

    it('reads the archive when asked, with the opposite predicate', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [{ ...ORDER_ROW, archived_at: '2026-10-08T00:00:00.000Z' }]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 1, limit: 20 }, BRANCH, { archived: true });

      const call = db.callsFor('orders')[0];
      assert.ok(FakeSupabase.hasFilter(call, 'not', ['archived_at', 'is', null]));
      assert.equal(FakeSupabase.filterOf(call, 'is'), undefined);
    });
  });

  describe('getOrder', () => {
    it('returns the mapped order for an existing id', async () => {
      const db = createFakeSupabase();
      queueOrderSingle(db);
      queueShopTimeZone(db);

      const order = await getOrder(db.client, 'order-1', BRANCH);

      assert.equal(order.id, 'order-1');
      assert.equal(order.balanceDue, 250);
    });

    it('raises 404 ORDER_NOT_FOUND when no row matches', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: null, error: null });

      await assertAppError(() => getOrder(db.client, 'missing', BRANCH), 404, 'ORDER_NOT_FOUND');
    });

    it('looks the order up by id **and** branch when a branch is given', async () => {
      // The id-only arity is still reachable — the RPC wrappers call it after
      // writing the branch themselves — so the branch predicate being *applied
      // when supplied* is what makes a by-id fetch safe from a route.
      const db = createFakeSupabase();
      queueOrderSingle(db);
      queueShopTimeZone(db);

      await getOrder(db.client, 'order-1', BRANCH);

      assert.deepEqual(FakeSupabase.filtersOf(db.lastCall('orders', 'select'), 'eq'), [
        ['id', 'order-1'],
        ['branch_id', BRANCH],
      ]);
    });

    it('omits the branch predicate when no branch is given', async () => {
      // Preserved deliberately: this is the internal read called *after* an RPC
      // has just written the branch, and adding a second predicate there would
      // be a redundant condition rather than a protection.
      const db = createFakeSupabase();
      queueOrderSingle(db);
      queueShopTimeZone(db);

      await getOrder(db.client, 'order-1');

      assert.deepEqual(FakeSupabase.filtersOf(db.lastCall('orders', 'select'), 'eq'), [['id', 'order-1']]);
    });

    it('leaves balanceDue at zero when payments exceed the order amount', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: ORDER_ROW, error: null });
      queueOrderChildren(db, ITEM_ROWS, [{ order_id: 'order-1', amount: 900 }]);
      queueShopTimeZone(db);

      const order = await getOrder(db.client, 'order-1', BRANCH);

      assert.equal(order.totalPaid, 900);
      assert.equal(order.balanceDue, 0);
    });
  });

  describe('createOrder', () => {
    it('applies defaults and forwards the actor to the create RPC', async () => {
      const db = createFakeSupabase();
      db.queueRpc('create_order_with_items', { data: { id: 'order-1' } });
      queueOrderSingle(db);
      queueShopTimeZone(db);

      const order = await createOrder(
        db.client,
        { customer: 'Acme Print Co', lineItems: [{ name: 'Banner', quantity: 1, unitPrice: 10, lineDiscount: 0 }], amount: 10 },
        'actor-1',
        BRANCH,
      );

      const rpcPayload = db.lastCall('create_order_with_items')?.payload as Record<string, unknown>;
      assert.equal(order.id, 'order-1');
      assert.equal(rpcPayload.p_customer, 'Acme Print Co');
      assert.equal(rpcPayload.p_status, 'Pending');
      assert.equal(rpcPayload.p_notes, '');
      assert.equal(rpcPayload.p_is_custom, false);
      assert.equal(rpcPayload.p_created_by, 'actor-1');
      assert.equal(rpcPayload.p_customer_id, null);
      assert.equal(rpcPayload.p_due_date, null);
      /*
       * No order-level printing charge on the wire. Since 20261018000300 the RPC
       * derives it from the lines, so a parameter would be a second source for
       * the same number — and an order whose header disagreed with its lines is
       * exactly the figure the receipt cannot explain.
       */
      assert.equal('p_printing_cost' in rpcPayload, false);
      // The branch the order is filed under, and the branch whose stock it
      // reserves. Required by the RPC as of 20261002000400.
      assert.equal(rpcPayload.p_branch_id, BRANCH);
    });

    it('forwards the per-line printing charge and process', async () => {
      const db = createFakeSupabase();
      db.queueRpc('create_order_with_items', { data: { id: 'order-1' } });
      queueOrderSingle(db);
      queueShopTimeZone(db);

      await createOrder(
        db.client,
        {
          customer: 'Acme Print Co',
          lineItems: [
            { name: 'Jersey', quantity: 1, unitPrice: 500, lineDiscount: 0, printType: 'dtf', printingCost: 350 },
          ],
          amount: 850,
        },
        'actor-1',
        BRANCH,
      );

      const rpcPayload = db.lastCall('create_order_with_items')?.payload as Record<string, unknown>;
      /*
       * Both ride inside the line item, not as parameters of their own: one order
       * can mix processes and charge them differently, so both are properties of
       * the line. Asserting the whole array (rather than a property of element 0)
       * also pins that nothing else was rewritten on the way through.
       */
      assert.deepEqual(rpcPayload.p_items, [
        { name: 'Jersey', quantity: 1, unitPrice: 500, lineDiscount: 0, printType: 'dtf', printingCost: 350 },
      ]);
    });

    it('carries the request context into the create RPC, which audits from inside', async () => {
      const db = createFakeSupabase();
      db.queueRpc('create_order_with_items', { data: { id: 'order-1' } });
      queueOrderSingle(db);
      queueShopTimeZone(db);

      await runWithRequestContext(REQUEST_CONTEXT, () =>
        createOrder(
          db.client,
          { customer: 'Acme Print Co', lineItems: [{ name: 'Banner', quantity: 1, unitPrice: 10, lineDiscount: 0 }], amount: 10 },
          'actor-1',
          BRANCH,
        ),
      );

      const rpcPayload = db.lastCall('create_order_with_items')?.payload as Record<string, unknown>;
      assert.equal(rpcPayload.p_audit_request_id, 'req-test-1');
      assert.equal(rpcPayload.p_audit_ip_address, '203.0.113.9');
      assert.equal(rpcPayload.p_audit_user_agent, 'till/1.0');
    });

    it('sends nulls when there is no request, as for the seeder and the CLI', async () => {
      const db = createFakeSupabase();
      db.queueRpc('create_order_with_items', { data: { id: 'order-1' } });
      queueOrderSingle(db);
      queueShopTimeZone(db);

      await createOrder(
        db.client,
        { customer: 'Acme Print Co', lineItems: [{ name: 'Banner', quantity: 1, unitPrice: 10, lineDiscount: 0 }], amount: 10 },
        'actor-1',
        BRANCH,
      );

      const rpcPayload = db.lastCall('create_order_with_items')?.payload as Record<string, unknown>;
      assert.equal(rpcPayload.p_audit_request_id, null);
      assert.equal(rpcPayload.p_audit_ip_address, null);
      assert.equal(rpcPayload.p_audit_user_agent, null);
    });

    it("surfaces the RPC's own refusal when creation fails", async () => {
      const db = createFakeSupabase();
      // `P0001` is what `raise exception` produces — a sentence written for this
      // moment, which is the only explanation the caller can act on.
      db.queueRpc('create_order_with_items', { data: null, error: { code: 'P0001', message: 'insufficient stock' } });

      await assertAppError(
        () =>
          createOrder(
            db.client,
            { customer: 'Acme', lineItems: [{ name: 'Banner', quantity: 1, unitPrice: 1, lineDiscount: 0 }], amount: 1 },
            'actor-1',
            BRANCH,
          ),
        400,
        'ORDER_CREATE_FAILED',
        'insufficient stock',
      );
    });

    it('does NOT surface a Postgres fault, which names columns and constraints', async () => {
      const db = createFakeSupabase();
      /*
       * The exact shape of the defect TRAPS.md records: a migration spliced a value
       * one slot early and the running till reported a type mismatch. That message
       * is the database describing itself, and it must reach the log, not the
       * counter.
       */
      db.queueRpc('create_order_with_items', {
        data: null,
        error: { code: '22P02', message: 'column "branch_id" is of type uuid, but expression is of type numeric' },
      });

      const error = await assertAppError(
        () =>
          createOrder(
            db.client,
            { customer: 'Acme', lineItems: [{ name: 'Banner', quantity: 1, unitPrice: 1, lineDiscount: 0 }], amount: 1 },
            'actor-1',
            BRANCH,
          ),
        400,
        'ORDER_CREATE_FAILED',
      );

      assert.equal(error.message.includes('branch_id'), false);
      assert.ok(error.message.length > 0, 'the caller still gets a sentence');
    });
  });

  describe('updateOrder', () => {
    const version = ORDER_ROW.updated_at;

    /*
     * The priced cart travels together.
     *
     * `amount`, `vatRate` and `cartDiscount` are the arithmetic of an order's
     * lines, not properties of the order that can be set on their own. Two defects
     * lived in the gap between that and the two update paths: `vatRate` and
     * `cartDiscount` were accepted by the schema, forwarded by the route, and then
     * **silently dropped** by the plain path's fixed `updates` list — a `PATCH`
     * that answered 200 with the field unchanged — and `amount` could be written
     * with no lines to be the total of.
     *
     * The rule that closes both is one rule: send any of the three, and you must
     * send the items they were priced from.
     */
    describe('the priced cart', () => {
      const refusal = 'ORDER_PRICE_REQUIRES_ITEMS';

      it('refuses a VAT rate without the line items', async () => {
        const db = createFakeSupabase();

        await assertAppError(
          () => updateOrder(db.client, 'order-1', { vatRate: 12 }, 'actor-1', version, BRANCH),
          400,
          refusal,
        );
      });

      it('refuses a total without the line items', async () => {
        const db = createFakeSupabase();

        await assertAppError(
          () => updateOrder(db.client, 'order-1', { amount: 9_999 }, 'actor-1', version, BRANCH),
          400,
          refusal,
        );
      });

      it('refuses a cart discount without the line items', async () => {
        const db = createFakeSupabase();

        await assertAppError(
          () => updateOrder(db.client, 'order-1', { cartDiscount: 50 }, 'actor-1', version, BRANCH),
          400,
          refusal,
        );
      });

      it('refuses before reading anything, so a rejected price writes nothing', async () => {
        const db = createFakeSupabase();

        await assertAppError(
          () => updateOrder(db.client, 'order-1', { amount: 1 }, 'actor-1', version, BRANCH),
          400,
          refusal,
        );

        // Not even the existing-order read happens: the request is wrong on its
        // face, and a round trip to discover that would be a round trip wasted.
        assert.equal(db.calls.length, 0);
      });

      it('writes the priced fields when the lines come with them', async () => {
        const db = createFakeSupabase();
        queueOrderSingle(db);
        queueShopTimeZone(db);
        db.queueRpc('replace_order_with_items', { data: { id: 'order-1' } });
        queueOrderSingle(db);

        await updateOrder(
          db.client,
          'order-1',
          {
            lineItems: [{ name: 'Jersey', quantity: 1, unitPrice: 500, lineDiscount: 0 }],
            amount: 540,
            vatRate: 8,
            cartDiscount: 0,
          },
          'actor-1',
          version,
          BRANCH,
        );

        const rpcPayload = db.lastCall('replace_order_with_items')?.payload as Record<string, unknown>;
        // A stored `0` discount is a real value, so it must survive as 0 rather
        // than being coalesced away to null.
        assert.equal(rpcPayload.p_vat_rate, 8);
        assert.equal(rpcPayload.p_cart_discount, 0);
        assert.equal(rpcPayload.p_amount, 540);
      });

      it('still moves a promise date on its own — the calendar depends on it', async () => {
        const db = createFakeSupabase();
        db.queueTable('orders', { data: { ...ORDER_ROW, due_date: '2026-10-30' }, error: null });
        queueOrderSingle(db, { ...ORDER_ROW, due_date: '2026-10-30' });
        queueShopTimeZone(db);

        // The regression guard for this rule: a due date is a schedule, not a
        // price, and refusing it would break the calendar's only write.
        await updateOrder(db.client, 'order-1', { dueDate: '2026-10-30' }, 'actor-1', version, BRANCH);

        assert.ok(db.lastCall('orders', 'update'), 'the date move must still reach the table');
      });

      it('still advances a phase on its own', async () => {
        const db = createFakeSupabase();
        db.queueTable('orders', { data: { ...ORDER_ROW, status: 'Designing' }, error: null });
        queueOrderSingle(db, { ...ORDER_ROW, status: 'Designing' });
        queueShopTimeZone(db);

        await updateOrder(db.client, 'order-1', { status: 'Designing' }, 'actor-1', version, BRANCH);

        assert.ok(db.lastCall('orders', 'update'));
      });
    });

    it('replaces line items through the dedicated RPC, keeping unchanged fields', async () => {
      const db = createFakeSupabase();
      // First read: the existing order (updateOrder reads it to merge).
      queueOrderSingle(db);
      queueShopTimeZone(db);
      db.queueRpc('replace_order_with_items', { data: { id: 'order-1' } });
      // Second read: the refreshed order after the RPC.
      queueOrderSingle(db);

      await updateOrder(
        db.client,
        'order-1',
        { lineItems: [{ name: 'Poster', quantity: 1, unitPrice: 20, lineDiscount: 0 }] },
        'actor-1',
        version,
        BRANCH,
      );

      const rpcPayload = db.lastCall('replace_order_with_items')?.payload as Record<string, unknown>;
      assert.equal(rpcPayload.p_order_id, 'order-1');
      assert.equal(rpcPayload.p_actor_id, 'actor-1');
      // The version the editor loaded travels with the write, so the RPC can
      // refuse it if the order moved on.
      assert.equal(rpcPayload.p_expected_updated_at, version);
      // Values not supplied fall back to the existing order.
      assert.equal(rpcPayload.p_customer, 'Acme Print Co');
      assert.equal(rpcPayload.p_status, 'Pending');
      assert.equal(rpcPayload.p_amount, 500);
      assert.equal(rpcPayload.p_notes, 'Rush job');
      assert.equal(rpcPayload.p_is_custom, true);
      assert.equal(rpcPayload.p_customer_id, 'customer-1');
      assert.equal(rpcPayload.p_due_date, '2026-09-30');
      // No order-level printing charge on an edit either: the RPC re-derives it
      // from the replacement lines, so the header follows the lines rather than
      // being merged alongside them.
      assert.equal('p_printing_cost' in rpcPayload, false);
      // The stock the replacement reserves is the caller's branch's.
      assert.equal(rpcPayload.p_branch_id, BRANCH);
    });

    it('forwards a changed per-line printing charge on an edit', async () => {
      const db = createFakeSupabase();
      queueOrderSingle(db);
      queueShopTimeZone(db);
      db.queueRpc('replace_order_with_items', { data: { id: 'order-1' } });
      queueOrderSingle(db);

      await updateOrder(
        db.client,
        'order-1',
        {
          lineItems: [{ name: 'Jersey', quantity: 1, unitPrice: 500, lineDiscount: 0, printType: 'sublimation', printingCost: 350 }],
        },
        'actor-1',
        version,
        BRANCH,
      );

      const rpcPayload = db.lastCall('replace_order_with_items')?.payload as Record<string, unknown>;
      assert.deepEqual(rpcPayload.p_items, [
        { name: 'Jersey', quantity: 1, unitPrice: 500, lineDiscount: 0, printType: 'sublimation', printingCost: 350 },
      ]);
    });

    it('carries the request context into the replace RPC, which audits the edit', async () => {
      const db = createFakeSupabase();
      // Read before the RPC to merge, and again after it to return the new version.
      queueOrderSingle(db);
      queueShopTimeZone(db);
      db.queueRpc('replace_order_with_items', { data: { id: 'order-1' } });
      queueOrderSingle(db);

      await runWithRequestContext(REQUEST_CONTEXT, () =>
        updateOrder(db.client, 'order-1', { lineItems: [{ name: 'Banner', quantity: 1, unitPrice: 10, lineDiscount: 0 }] }, 'actor-1', version, BRANCH),
      );

      const rpcPayload = db.lastCall('replace_order_with_items')?.payload as Record<string, unknown>;
      assert.equal(rpcPayload.p_audit_request_id, 'req-test-1');
      assert.equal(rpcPayload.p_audit_ip_address, '203.0.113.9');
      assert.equal(rpcPayload.p_audit_user_agent, 'till/1.0');
    });

    it('maps a lost race on the RPC path to a 409 carrying both versions', async () => {
      const db = createFakeSupabase();
      queueOrderSingle(db);
      queueShopTimeZone(db);
      db.queueRpc('replace_order_with_items', {
        data: null,
        error: {
          message: 'This order was changed by someone else while you were editing it.',
          details: JSON.stringify({
            orderId: 'order-1',
            expectedUpdatedAt: version,
            currentUpdatedAt: '2026-09-15T09:00:00.000Z',
          }),
        },
      });

      const error = await assertAppError(
        () =>
          updateOrder(
            db.client,
            'order-1',
            { lineItems: [{ name: 'Poster', quantity: 1, unitPrice: 20, lineDiscount: 0 }] },
            'actor-1',
            version,
            BRANCH,
          ),
        409,
        'ORDER_CONFLICT',
      );

      assert.deepEqual(error.details, {
        orderId: 'order-1',
        expectedUpdatedAt: version,
        currentUpdatedAt: '2026-09-15T09:00:00.000Z',
      });
    });

    it('patches scalar fields directly when no line items are supplied', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: { ...ORDER_ROW, status: 'Completed' }, error: null });
      queueOrderSingle(db);
      queueShopTimeZone(db);

      await updateOrder(db.client, 'order-1', { status: 'Completed', notes: 'Done' }, 'actor-1', version, BRANCH);

      const update = db.lastCall('orders', 'update');
      assert.equal(update?.kind, 'update');
      assert.deepEqual(update?.payload, { status: 'Completed', notes: 'Done' });
      // The version rides in the WHERE clause, which is what makes this path a
      // compare-and-swap rather than a blind overwrite. The branch is the third
      // condition for the same reason it is everywhere else: an id from another
      // branch must not match.
      assert.deepEqual(update?.filters.filter((filter) => filter.method === 'eq'), [
        { method: 'eq', args: ['id', 'order-1'] },
        { method: 'eq', args: ['branch_id', BRANCH] },
        { method: 'eq', args: ['updated_at', version] },
        // The phase gate. This patch carries `notes`, so it is a content edit and
        // may only match a Pending row — the predicate makes the check and the
        // write one statement rather than two.
        { method: 'eq', args: ['status', 'Pending'] },
      ]);
      // The line-item RPC must not be involved in a scalar patch.
      assert.equal(db.callsFor('replace_order_with_items').length, 0);
    });

    it('converts camelCase input to snake_case columns', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: ORDER_ROW, error: null });
      queueOrderSingle(db);
      queueShopTimeZone(db);

      await updateOrder(db.client, 'order-1', { customerId: 'customer-2', dueDate: '2026-10-01', isCustom: false }, 'actor-1', version, BRANCH);

      assert.deepEqual(db.lastCall('orders', 'update')?.payload, {
        is_custom: false,
        customer_id: 'customer-2',
        due_date: '2026-10-01',
      });
    });

    it('writes null when optional relations are cleared', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: ORDER_ROW, error: null });
      queueOrderSingle(db);
      queueShopTimeZone(db);

      await updateOrder(db.client, 'order-1', { customerId: undefined, dueDate: undefined }, 'actor-1', version, BRANCH);

      // `undefined` means "not supplied" in the update type, so nothing is sent.
      assert.deepEqual(db.lastCall('orders', 'update')?.payload, {});
    });

    it('raises 404 when the order to patch does not exist', async () => {
      const db = createFakeSupabase();
      // The update matches nothing, and the follow-up lookup confirms it is gone.
      db.queueTable('orders', { data: null, error: null }, { data: null, error: null });

      await assertAppError(
        () => updateOrder(db.client, 'missing', { status: 'Completed' }, 'actor-1', version, BRANCH),
        404,
        'ORDER_NOT_FOUND',
      );
    });

    it('reports a conflict, not a 404, when a scalar patch loses a race', async () => {
      const db = createFakeSupabase();
      // Nothing matched the compare-and-swap...
      db.queueTable('orders', { data: null, error: null });
      // ...but the order is still there, carrying a newer version.
      db.queueTable('orders', { data: { id: 'order-1', updated_at: '2026-09-15T09:00:00.000Z' }, error: null });

      const error = await assertAppError(
        () => updateOrder(db.client, 'order-1', { status: 'Completed' }, 'actor-1', version, BRANCH),
        409,
        'ORDER_CONFLICT',
      );

      assert.deepEqual(error.details, {
        orderId: 'order-1',
        expectedUpdatedAt: version,
        currentUpdatedAt: '2026-09-15T09:00:00.000Z',
      });
    });

    /*
     * The phase gate.
     *
     * A job's details are frozen once it leaves `Pending` — by then the shop floor
     * is working to the printed ticket, so a later edit would leave the record and
     * the floor disagreeing about the same job.
     *
     * ⚠ **What is refused is a change to anything OTHER than the status.**
     * Advancing a phase IS an update to this row, so a blanket "no updates past
     * Pending" would break the very arrows that move the job along. Both halves are
     * pinned below, because only pinning the refusal would let someone "fix" it by
     * blocking every update.
     */
    describe('the phase gate', () => {
      it('refuses a line-item edit once the order has left Pending', async () => {
        const db = createFakeSupabase();
        // The read the line-item path already performs returns a mid-flow order.
        queueOrderSingle(db, { ...ORDER_ROW, status: 'In Production' });

        const error = await assertAppError(
          () =>
            updateOrder(
              db.client,
              'order-1',
              { lineItems: [{ name: 'Poster', quantity: 1, unitPrice: 20, lineDiscount: 0 }] },
              'actor-1',
              version,
              BRANCH,
            ),
          409,
          'ORDER_PHASE_LOCKED',
        );

        assert.match(error.message, /already In Production/);
        // Refused BEFORE the RPC, so nothing was written and no stock moved.
        assert.equal(db.callsFor('replace_order_with_items').length, 0);
      });

      it('refuses a scalar content edit once the order has left Pending', async () => {
        const db = createFakeSupabase();
        // The compare-and-swap matched nothing — because of the phase predicate...
        db.queueTable('orders', { data: null, error: null });
        // ...and the row is still there, in a phase that is no longer editable.
        db.queueTable('orders', {
          data: { id: 'order-1', status: 'Ready for Pickup', updated_at: ORDER_ROW.updated_at },
          error: null,
        });

        const error = await assertAppError(
          () => updateOrder(db.client, 'order-1', { notes: 'Changed my mind' }, 'actor-1', version, BRANCH),
          409,
          'ORDER_PHASE_LOCKED',
        );

        assert.match(error.message, /already Ready for Pickup/);
      });

      it('reports the phase lock, not a version conflict, when both apply', async () => {
        const db = createFakeSupabase();
        db.queueTable('orders', { data: null, error: null });
        // The row has moved on in BOTH senses: a newer version, and a new phase.
        db.queueTable('orders', {
          data: { id: 'order-1', status: 'Completed', updated_at: '2026-09-15T09:00:00.000Z' },
          error: null,
        });

        // The phase lock is permanent, so it is the useful thing to say: reporting
        // a conflict would invite a retry that can never succeed.
        //
        // `notes` rather than `amount`: a total cannot travel without its lines
        // any more (`ORDER_PRICE_REQUIRES_ITEMS`), and this test is about which
        // error wins a two-way race, not about pricing.
        await assertAppError(
          () => updateOrder(db.client, 'order-1', { notes: 'Updated copy' }, 'actor-1', version, BRANCH),
          409,
          'ORDER_PHASE_LOCKED',
        );
      });

      it('still advances a phase on an order that is no longer Pending', async () => {
        const db = createFakeSupabase();
        db.queueTable('orders', { data: { ...ORDER_ROW, status: 'Delivered' }, error: null });
        queueOrderSingle(db);
        queueShopTimeZone(db);

        await updateOrder(db.client, 'order-1', { status: 'Delivered' }, 'actor-1', version, BRANCH);

        const eqs = (db.lastCall('orders', 'update')?.filters ?? []).filter((filter) => filter.method === 'eq');
        assert.equal(
          eqs.some((filter) => filter.args[0] === 'status'),
          false,
          'a status-only move must not be gated on the phase — that is how the board moves a job',
        );
        assert.deepEqual(db.lastCall('orders', 'update')?.payload, { status: 'Delivered' });
      });

      /*
       * The promise date is a SCHEDULE, not content (the Boss's call, 2026-10-23,
       * made for the calendar view). It is movable at every phase — the jobs a shop
       * needs to push back are the ones already in production — while everything
       * that describes what the job IS stays frozen past `Pending`.
       *
       * All three halves are pinned: the date moves, a date that travels with
       * content does not, and the line-item path is gated whatever else is sent.
       */
      it('moves a promise date on an order that has left Pending', async () => {
        const db = createFakeSupabase();
        // The compare-and-swap matched, so the write is allowed.
        db.queueTable('orders', {
          data: { ...ORDER_ROW, status: 'In Production', due_date: '2026-10-30' },
          error: null,
        });
        queueOrderSingle(db, { ...ORDER_ROW, status: 'In Production', due_date: '2026-10-30' });
        queueShopTimeZone(db);

        await updateOrder(db.client, 'order-1', { dueDate: '2026-10-30' }, 'actor-1', version, BRANCH);

        const write = db.lastCall('orders', 'update');
        const eqs = (write?.filters ?? []).filter((filter) => filter.method === 'eq');
        assert.equal(
          eqs.some((filter) => filter.args[0] === 'status'),
          false,
          'a date move must not be gated on the phase — it is a schedule, not content',
        );
        const payload = write?.payload as Record<string, unknown> | undefined;
        assert.equal(payload?.due_date, '2026-10-30');
      });

      it('still refuses a date move that travels with content', async () => {
        const db = createFakeSupabase();
        db.queueTable('orders', { data: null, error: null });
        db.queueTable('orders', {
          data: { id: 'order-1', status: 'Designing', updated_at: ORDER_ROW.updated_at },
          error: null,
        });

        // One field of content re-freezes the whole write: a request carrying
        // content is a content request, whatever else is in it.
        const error = await assertAppError(
          () =>
            updateOrder(
              db.client,
              'order-1',
              { dueDate: '2026-11-02', notes: 'Rush' },
              'actor-1',
              version,
              BRANCH,
            ),
          409,
          'ORDER_PHASE_LOCKED',
        );

        assert.match(error.message, /already Designing/);
      });

      it('refuses a line-item edit even when it also moves the date', async () => {
        const db = createFakeSupabase();
        queueOrderSingle(db, { ...ORDER_ROW, status: 'In Production' });

        // That path re-prices the order and re-reserves stock, so it is content by
        // any reading — a date beside it does not make the whole write scheduling.
        await assertAppError(
          () =>
            updateOrder(
              db.client,
              'order-1',
              {
                lineItems: [{ name: 'Poster', quantity: 1, unitPrice: 20, lineDiscount: 0 }],
                dueDate: '2026-11-02',
              },
              'actor-1',
              version,
              BRANCH,
            ),
          409,
          'ORDER_PHASE_LOCKED',
        );
        assert.equal(db.callsFor('replace_order_with_items').length, 0);
      });
    });
  });

  describe('deleteOrder', () => {
    it('passes the caller\'s branch into the RPC, which is where the boundary now lives', async () => {
      // `delete_order_with_items` gained `p_branch_id` in 20261011000200 and its
      // `for update` select carries `and branch_id = p_branch_id`. The id-only
      // pre-check that used to live in the service is gone — it was check-then-act
      // across two round trips, and the row is destroyed when this returns.
      const db = createFakeSupabase();
      db.queueRpc('delete_order_with_items', { data: { id: 'order-1' } });

      await deleteOrder(db.client, 'order-1', 'actor-1', BRANCH);

      const rpcPayload = db.lastCall('delete_order_with_items')?.payload as Record<string, unknown>;
      assert.equal(rpcPayload.p_branch_id, BRANCH);
      assert.equal(
        db.callsFor('orders', 'select').length,
        0,
        'no pre-check read: the branch test is inside the same transaction as the delete',
      );
    });

    it('surfaces the RPC\'s own refusal for an order outside the caller\'s branch', async () => {
      const db = createFakeSupabase();
      db.queueRpc('delete_order_with_items', {
        data: null,
        error: { code: 'P0001', message: 'Order not found' },
      });

      await assertAppError(
        () => deleteOrder(db.client, 'order-1', 'actor-1', BRANCH),
        404,
        'ORDER_DELETE_FAILED',
        'Order not found',
      );
    });

    it('delegates to the delete RPC with the actor', async () => {
      const db = createFakeSupabase();
      db.queueRpc('delete_order_with_items', { data: { id: 'order-1' } });

      await deleteOrder(db.client, 'order-1', 'actor-1', BRANCH);

      const rpcPayload = db.lastCall('delete_order_with_items')?.payload as Record<string, unknown>;
      assert.equal(rpcPayload.p_order_id, 'order-1');
      assert.equal(rpcPayload.p_actor_id, 'actor-1');
      assert.equal(rpcPayload.p_branch_id, BRANCH);
    });

    it('raises 404 ORDER_DELETE_FAILED with the RPC message', async () => {
      const db = createFakeSupabase();
      // The RPC refuses an unknown or another branch's id with `raise exception`,
      // so the caller is told which of the two happened.
      db.queueRpc('delete_order_with_items', {
        data: null,
        error: { code: 'P0001', message: 'order is locked' },
      });

      await assertAppError(() => deleteOrder(db.client, 'order-1', 'actor-1', BRANCH), 404, 'ORDER_DELETE_FAILED', 'order is locked');
    });

    it('carries the request context into the delete RPC, so the last record of the order is attributable', async () => {
      // The order row is gone once this returns. If the audit row does not name the
      // request, nothing does.
      const db = createFakeSupabase();
      db.queueRpc('delete_order_with_items', { data: { id: 'order-1' } });

      await runWithRequestContext(REQUEST_CONTEXT, () => deleteOrder(db.client, 'order-1', 'actor-1', BRANCH));

      const rpcPayload = db.lastCall('delete_order_with_items')?.payload as Record<string, unknown>;
      assert.equal(rpcPayload.p_audit_request_id, 'req-test-1');
      assert.equal(rpcPayload.p_audit_ip_address, '203.0.113.9');
      assert.equal(rpcPayload.p_audit_user_agent, 'till/1.0');
    });
  });

  /**
   * Taking a job off the board without destroying it.
   *
   * The property that matters most is the one it does NOT share with `deleteOrder`:
   * it must never call the delete RPC, because that releases the job's stock back
   * to inventory. For a finished job the material is gone, and putting it back
   * would overstate the shelf.
   */
  describe('archiveOrder', () => {
    it('stamps archived_at, scoped to the caller\'s branch, and releases no stock', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: { id: 'order-1' }, error: null });
      db.queueTable('orders', { data: null, error: null });

      await archiveOrder(db.client, 'order-1', BRANCH);

      const update = db.lastCall('orders', 'update');
      const payload = update?.payload as Record<string, unknown>;
      assert.ok(typeof payload.archived_at === 'string' && payload.archived_at.length > 0);
      // Only the flag — no status change, and nothing that could move stock.
      assert.deepEqual(Object.keys(payload), ['archived_at']);
      assert.ok(FakeSupabase.hasFilter(update, 'eq', ['branch_id', BRANCH]));
      // The stock-releasing RPC is the whole difference from delete.
      assert.equal(db.callsFor('delete_order_with_items').length, 0);
    });

    it('refuses an order outside the caller\'s branch, and writes nothing', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: null, error: null });

      await assertAppError(() => archiveOrder(db.client, 'order-1', BRANCH), 404, 'ORDER_NOT_FOUND');
      assert.equal(db.callsFor('orders', 'update').length, 0);
    });

    it('maps an update failure to a 400 ORDER_ARCHIVE_FAILED', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: { id: 'order-1' }, error: null });
      db.queueTable('orders', { data: null, error: { message: 'undefined column' } });

      await assertAppError(() => archiveOrder(db.client, 'order-1', BRANCH), 400, 'ORDER_ARCHIVE_FAILED');
    });
  });

  /**
   * Putting a job back on the board — the counterpart that makes archiving
   * reversible, and the reason it is not a delete with extra steps.
   */
  describe('restoreOrder', () => {
    it('clears archived_at, scoped to the caller\'s branch, and releases no stock', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: { id: 'order-1' }, error: null });
      db.queueTable('orders', { data: null, error: null });

      await restoreOrder(db.client, 'order-1', BRANCH);

      const update = db.lastCall('orders', 'update');
      assert.deepEqual(update?.payload, { archived_at: null });
      assert.ok(FakeSupabase.hasFilter(update, 'eq', ['branch_id', BRANCH]));
      // Archiving never released the job's stock, so restoring must not touch it.
      assert.equal(db.callsFor('delete_order_with_items').length, 0);
    });

    it('refuses an order outside the caller\'s branch, and writes nothing', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: null, error: null });

      await assertAppError(() => restoreOrder(db.client, 'order-1', BRANCH), 404, 'ORDER_NOT_FOUND');
      assert.equal(db.callsFor('orders', 'update').length, 0);
    });

    it('maps an update failure to a 400 ORDER_RESTORE_FAILED', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: { id: 'order-1' }, error: null });
      db.queueTable('orders', { data: null, error: { message: 'undefined column' } });

      await assertAppError(() => restoreOrder(db.client, 'order-1', BRANCH), 400, 'ORDER_RESTORE_FAILED');
    });
  });

  describe('exportOrders', () => {
    // A read with no `.range()` stops at PostgREST's 1,000-row ceiling and says
    // nothing, which is how a backup loses rows silently. The export must page.
    it('reads the branch in explicit pages, not in one un-ranged read', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      const orders = await exportOrders(db.client, BRANCH);

      assert.equal(orders.length, 1);
      const call = db.callsFor('orders')[0];
      assert.deepEqual(FakeSupabase.filterOf(call, 'range'), [0, 999]);
      assert.ok(FakeSupabase.hasFilter(call, 'eq', ['branch_id', BRANCH]));
    });

    // Ascending on purpose: a new order lands at the end, past the pages already
    // read, so paging cannot skip or duplicate a row while the shop is trading.
    // `id` breaks ties so the offset has a total order to walk.
    it('pages in a stable order and still presents newest first', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [{ ...ORDER_ROW, id: 'order-old' }, { ...ORDER_ROW, id: 'order-new' }]);
      queueShopTimeZone(db);

      const orders = await exportOrders(db.client, BRANCH);

      const call = db.callsFor('orders')[0];
      assert.deepEqual(FakeSupabase.filtersOf(call, 'order'), [
        ['created_at', { ascending: true }],
        ['id', { ascending: true }],
      ]);
      // Read ascending, reversed on the way out — so newest first, as before.
      assert.deepEqual(orders.map((order) => order.id), ['order-new', 'order-old']);
    });

    it('narrows to the window it was given', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);
      const from = '2026-10-05T16:00:00.000Z';
      const to = '2026-10-06T15:59:59.999Z';

      await exportOrders(db.client, BRANCH, { from, to });

      const call = db.callsFor('orders')[0];
      assert.ok(FakeSupabase.hasFilter(call, 'gte', ['created_at', from]));
      assert.ok(FakeSupabase.hasFilter(call, 'lte', ['created_at', to]));
    });

    // The safe default: a caller that says nothing gets everything, so a
    // mistyped request can never turn a backup into one day of data.
    it('reads the whole history when no window is given', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await exportOrders(db.client, BRANCH);

      const call = db.callsFor('orders')[0];
      assert.equal(FakeSupabase.filterOf(call, 'gte'), undefined);
      assert.equal(FakeSupabase.filterOf(call, 'lte'), undefined);
    });

    it('maps a lookup failure to a 503', async () => {
      const db = createFakeSupabase();
      db.queueTable('orders', { data: null, error: { message: 'down' } });

      await assertAppError(() => exportOrders(db.client, BRANCH), 503, 'ORDERS_LOOKUP_FAILED');
    });
  });

  describe('getOrdersSummary', () => {
    const RAW_SUMMARY = {
      total: '73',
      open: 14,
      byStatus: [
        { status: 'Pending', count: 3 },
        { status: 'In Production', count: 4 },
      ],
      lowStock: 5,
      totalStock: '148',
      totalValue: 52340.5,
      unpaidCount: 7,
      totalReceivable: 4125.5,
      intake14: [
        { date: '2026-09-30', count: 2 },
        { date: 'bogus', count: 9 },
      ],
      /*
       * The 20261024000100 keys, shaped as PostgREST actually returns them: a
       * numeric sum arrives as a string, counts as bigints. The third worklist row
       * carries a status the contract has no phase for, which is the boundary case
       * the mapper has to survive.
       */
      dueToday: '3',
      overdue: 2,
      collectedToday: '8450.00',
      worklist: [
        {
          id: 'order-late',
          customer: 'Maria Santos',
          status: 'In Production',
          dueDate: '2026-10-22',
          amount: '1850.00',
          paid: 1000,
          isCustom: true,
          branchName: 'Balayan',
        },
        {
          id: 'order-undated',
          customer: 'Batch 2026 Alumni',
          status: 'Pending',
          dueDate: null,
          amount: 4000,
          paid: 0,
          isCustom: false,
          branchName: 'Nasugbu',
        },
        {
          id: 'order-seventh-status',
          customer: 'Ghost',
          status: 'Archived',
          dueDate: '2026-10-30',
          amount: 10,
          paid: 0,
          isCustom: false,
          branchName: 'Balayan',
        },
      ],
      lowStockItems: [
        { id: 'item-1', name: 'Sublimation Paper A4', stock: '1', reorderLevel: 5, branchName: 'Balayan' },
      ],
      asOf: '2026-10-24T14:03:00',
    };

    function queueSummary(db: FakeSupabase, data: unknown = RAW_SUMMARY, error: unknown = null): void {
      db.queueRpc('get_orders_summary', { data, error });
    }

    it('reads the caller\'s branch through the RPC, and nothing else', async () => {
      const db = createFakeSupabase();
      queueSummary(db);

      await getOrdersSummary(db.client, BRANCH);

      const [call] = db.callsFor('get_orders_summary', 'rpc');
      assert.ok(call);
      assert.deepEqual(call.payload, { p_branch_id: BRANCH });
    });

    it('zero-fills the statuses, coerces the numerics, and keeps only well-formed intake rows', async () => {
      const db = createFakeSupabase();
      queueSummary(db);

      const summary = await getOrdersSummary(db.client, BRANCH);

      // PostgREST hands sums back as strings and the payload may drop a status;
      // the contract boundary coerces and zero-fills, exactly as it does today.
      assert.equal(summary.total, 73);
      assert.equal(summary.totalStock, 148);
      const designing = summary.byStatus.find((entry) => entry.status === 'Designing');
      assert.ok(designing);
      assert.equal(designing.count, 0);
      assert.equal(summary.unpaidCount, 7);
      assert.equal(summary.totalReceivable, 4125.5);
      // The malformed row is dropped rather than rendered as a NaN column.
      assert.deepEqual(summary.intake14, [{ date: '2026-09-30', count: 2 }]);
    });

    it('degrades an absent intake series to an empty one', async () => {
      const db = createFakeSupabase();
      // A database older than the intake migration simply has no key. The page
      // must render "nothing yet", not crash.
      queueSummary(db, { ...RAW_SUMMARY, intake14: null });

      const summary = await getOrdersSummary(db.client, BRANCH);
      assert.deepEqual(summary.intake14, []);
    });

    it('coerces the day figures and the worklist, and drops a row it cannot draw', async () => {
      const db = createFakeSupabase();
      queueSummary(db);

      const summary = await getOrdersSummary(db.client, BRANCH);

      // Numeric sums and bigints both arrive as strings; the contract types `number`.
      assert.equal(summary.dueToday, 3);
      assert.equal(summary.overdue, 2);
      assert.equal(summary.collectedToday, 8450);
      // The seventh status is dropped rather than handed to `phaseTone`, which has
      // no answer for it. The RPC's own ordering is preserved — nothing re-sorts.
      assert.deepEqual(
        summary.worklist.map((row) => row.id),
        ['order-late', 'order-undated'],
      );
      assert.deepEqual(summary.worklist[0], {
        id: 'order-late',
        customer: 'Maria Santos',
        status: 'In Production',
        dueDate: '2026-10-22',
        amount: 1850,
        paid: 1000,
        isCustom: true,
        branchName: 'Balayan',
      });
      // An undated job survives as `null` — not an empty string, not a guess.
      const undated = summary.worklist[1];
      assert.ok(undated);
      assert.equal(undated.dueDate, null);
      // The shop travels with the row: the combined view cannot draw a Branch
      // column without it, and the payload cannot know which view asked.
      assert.equal(undated.branchName, 'Nasugbu');
      assert.deepEqual(summary.lowStockItems, [
        { id: 'item-1', name: 'Sublimation Paper A4', stock: 1, reorderLevel: 5, branchName: 'Balayan' },
      ]);
      assert.equal(summary.asOf, '2026-10-24T14:03:00');
    });

    it('degrades every new key when the database predates the migration', async () => {
      const db = createFakeSupabase();
      queueSummary(db, {
        total: 0,
        open: 0,
        byStatus: [],
        lowStock: 0,
        totalStock: 0,
        totalValue: 0,
        unpaidCount: 0,
        totalReceivable: 0,
        intake14: [],
      });

      const summary = await getOrdersSummary(db.client, BRANCH);

      assert.equal(summary.dueToday, 0);
      assert.equal(summary.overdue, 0);
      assert.equal(summary.collectedToday, 0);
      assert.deepEqual(summary.worklist, []);
      assert.deepEqual(summary.lowStockItems, []);
      // Empty, so the page omits the stamp rather than printing a made-up time.
      assert.equal(summary.asOf, '');
    });

    it('rejects a malformed asOf instead of passing it to the page', async () => {
      const db = createFakeSupabase();
      queueSummary(db, { ...RAW_SUMMARY, asOf: '2026-10-24 14:03' });

      const summary = await getOrdersSummary(db.client, BRANCH);
      assert.equal(summary.asOf, '');
    });

    it('maps an RPC failure to a 503 with no fallback', async () => {
      const db = createFakeSupabase();
      queueSummary(db, null, { message: 'down' });

      await assertAppError(() => getOrdersSummary(db.client, BRANCH), 503, 'ORDERS_SUMMARY_FAILED');
    });
  });

  /*
   * The three filters the rebuilt Workspace's tiles link through. Each one exists
   * so that a tile's count can be reproduced by the list it opens, which means the
   * thing worth asserting is the PREDICATE — the part that has to agree with
   * `get_orders_summary`'s own counts.
   */
  describe('listOrders — the dashboard filters', () => {
    /** The one query a bare list call issues. */
    function listCall(db: FakeSupabase) {
      return db.callsFor('orders')[0];
    }

    /** Every `eq` filter on `due_date`, in the order applied. */
    function dueDateEquals(db: FakeSupabase): readonly (readonly unknown[])[] {
      return FakeSupabase.filtersOf(listCall(db), 'eq').filter((args) => args[0] === 'due_date');
    }

    it('?open=true excludes the two finished phases and says nothing about dates', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 1, limit: 20 }, BRANCH, { openOnly: true });

      const call = listCall(db);
      assert.ok(FakeSupabase.hasFilter(call, 'not', ['status', 'in', '("Completed","Delivered")']));
      // "Open" is a phase fact, not a scheduling one: no date predicate at all.
      assert.deepEqual(dueDateEquals(db), []);
      assert.deepEqual(FakeSupabase.filtersOf(call, 'lt'), []);
    });

    it('?due=today compares against the SHOP day, and implies open-only', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 1, limit: 20 }, BRANCH, { dueToday: true });

      const call = listCall(db);
      // The summary RPC counts `dueToday` over open work only; a list that counted
      // finished jobs too would show more rows than the tile promised.
      assert.ok(FakeSupabase.hasFilter(call, 'not', ['status', 'in', '("Completed","Delivered")']));
      const due = dueDateEquals(db);
      assert.equal(due.length, 1);
      /*
       * Compared with `shopToday()` rather than a literal: a hardcoded date would
       * rot tomorrow, and the point of the assertion is that the service asks the
       * shop's clock instead of slicing the browser's ISO string. The fixture's
       * settings row resolves to the default zone, so `shopToday()` is that clock.
       */
      assert.equal(due[0]?.[1], shopToday());
    });

    it('?overdue=true compares strictly before the shop day, and implies open-only', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 1, limit: 20 }, BRANCH, { overdue: true });

      const call = listCall(db);
      assert.ok(FakeSupabase.hasFilter(call, 'not', ['status', 'in', '("Completed","Delivered")']));
      const lt = FakeSupabase.filtersOf(call, 'lt');
      assert.deepEqual(lt, [['due_date', shopToday()]]);
      // Strictly before, so a job promised today is not also called late.
      assert.deepEqual(dueDateEquals(db), []);
    });

    it('applies no date predicate when neither flag is set', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 1, limit: 20 }, BRANCH);

      assert.deepEqual(dueDateEquals(db), []);
      assert.deepEqual(FakeSupabase.filtersOf(listCall(db), 'lt'), []);
      assert.deepEqual(FakeSupabase.filtersOf(listCall(db), 'not'), []);
    });
  });

  /*
   * The combined view. `null` reaches these functions only from
   * `resolveBranchScope`, which has already refused anyone without
   * `canViewAllBranches` — so what is left to prove here is that the service
   * actually drops the predicate instead of quietly scoping to something else.
   */
  describe('the combined view — null means no branch predicate', () => {
    it('listOrders applies no branch filter', async () => {
      const db = createFakeSupabase();
      queueOrderList(db, [ORDER_ROW]);
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 1, limit: 20 }, null);

      const call = db.callsFor('orders')[0];
      const branchFilters = FakeSupabase.filtersOf(call, 'eq').filter((args) => args[0] === 'branch_id');
      assert.deepEqual(branchFilters, []);
      // The archive predicate is still applied — dropping the branch must not
      // drop the rest of the query with it.
      assert.ok(FakeSupabase.hasFilter(call, 'is', ['archived_at', null]));
    });

    it('the unpaid board passes null through to the RPC', async () => {
      const db = createFakeSupabase();
      db.queueRpc('list_unpaid_orders', { data: { total: 0, orders: [] }, error: null });
      queueShopTimeZone(db);

      await listOrders(db.client, { page: 1, limit: 20 }, null, { unpaid: true });

      const [call] = db.callsFor('list_unpaid_orders', 'rpc');
      assert.ok(call);
      assert.deepEqual(call.payload, {
        p_branch_id: null,
        p_limit: 20,
        p_offset: 0,
        p_status: null,
      });
    });

    it('getOrdersSummary asks the RPC for every branch', async () => {
      const db = createFakeSupabase();
      db.queueRpc('get_orders_summary', { data: { total: 0, open: 0, byStatus: [], lowStock: 0, totalStock: 0, totalValue: 0, unpaidCount: 0, totalReceivable: 0, intake14: [] }, error: null });

      await getOrdersSummary(db.client, null);

      const [call] = db.callsFor('get_orders_summary', 'rpc');
      assert.ok(call);
      // Null is a real argument here, not an omission: the RPC reads "no branch
      // predicate" from it.
      assert.deepEqual(call.payload, { p_branch_id: null });
    });
  });

  describe('listOrders — the unpaid board', () => {
    /** Queues the RPC page plus the child reads the hydration performs. */
    function queueUnpaidPage(db: FakeSupabase, rows: Record<string, unknown>[], total = rows.length): void {
      db.queueRpc('list_unpaid_orders', { data: { total, orders: rows }, error: null });
      queueOrderChildren(db);
      queueShopTimeZone(db);
    }

    it('pages through the RPC with branch, page window and status', async () => {
      const db = createFakeSupabase();
      queueUnpaidPage(db, [ORDER_ROW]);

      await listOrders(db.client, { page: 2, limit: 20 }, BRANCH, { status: 'Pending', unpaid: true });

      const [call] = db.callsFor('list_unpaid_orders', 'rpc');
      assert.ok(call);
      assert.deepEqual(call.payload, {
        p_branch_id: BRANCH,
        p_limit: 20,
        p_offset: 20,
        p_status: 'Pending',
      });
      // The REST path is skipped entirely — the unpaid predicate is not
      // expressible as a PostgREST filter, so the board query must not run.
      assert.deepEqual(db.callsFor('orders'), []);
    });

    it('hydrates the RPC rows through the same mapping as the board', async () => {
      const db = createFakeSupabase();
      queueUnpaidPage(db, [ORDER_ROW]);

      const [order] = (await listOrders(db.client, { page: 1, limit: 20 }, BRANCH, { unpaid: true })).data;

      assert.ok(order);
      assert.equal(order.id, 'order-1');
      // The payment sum is the shared rule's, re-read through the same loader —
      // the RPC does not carry a paid total of its own, so there is exactly one
      // place the ledger is read.
      assert.equal(order.totalPaid, 250);
      assert.equal(order.balanceDue, 250);
    });

    it('reports the RPC total as the filtered count', async () => {
      const db = createFakeSupabase();
      queueUnpaidPage(db, [ORDER_ROW], 41);

      const page = await listOrders(db.client, { page: 1, limit: 20 }, BRANCH, { unpaid: true });

      assert.equal(page.total, 41);
    });

    it('maps an RPC failure to a 503', async () => {
      const db = createFakeSupabase();
      db.queueRpc('list_unpaid_orders', { data: null, error: { message: 'down' } });

      await assertAppError(
        () => listOrders(db.client, { page: 1, limit: 20 }, BRANCH, { unpaid: true }),
        503,
        'ORDERS_LOOKUP_FAILED',
      );
    });
  });
});
