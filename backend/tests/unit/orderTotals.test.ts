import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  balanceFromTotals,
  loadOutstandingBalance,
  sumPaymentsByOrder,
} from '../../src/shared/orderTotals.js';
import { createFakeSupabase, FakeSupabase } from './helpers/fakeSupabase.js';
import { assertAppError } from './helpers/assertAppError.js';

/*
 * One money rule, two callers.
 *
 * `orders.service.ts` sums many orders' payments to fill each row's `balanceDue`
 * as the screen reads it; `orderPayments.service.ts` sums one order's payments to
 * decide how much of a payment may be applied and calls the rest change. These
 * were two separate implementations until this module existed, which meant the
 * ceiling could have contradicted the balance the cashier was looking at — and a
 * disagreement there surfaces as "a payment the shop thought it accepted".
 *
 * So the arithmetic is asserted once, here, and each caller's *access pattern* is
 * asserted separately: sharing the sum must not force either path into the
 * other's query shape.
 */

describe('balanceFromTotals', () => {
  it('subtracts what was paid from what the order is worth', () => {
    assert.equal(balanceFromTotals(2300, 1000), 1300);
  });

  it('never returns a negative balance', () => {
    // `totalPaid` is allowed to exceed `amount`; a *balance* below zero would
    // read as money the shop owes, which nothing in the system tracks.
    assert.equal(balanceFromTotals(2300, 2500), 0);
    assert.equal(balanceFromTotals(500, 500), 0);
  });

  it('treats a missing amount or an empty total as zero rather than NaN', () => {
    // A `NaN` balance would sail through `balance <= 0` as false and be inserted
    // as the applied amount, so this is the guard that keeps arithmetic noise out
    // of the ledger.
    assert.equal(balanceFromTotals(Number(undefined), 0), 0);
    assert.equal(Number.isNaN(balanceFromTotals(500, 0)), false);
  });

  it('is the same arithmetic the screen and the ceiling both use', () => {
    // The point of the module: one expression, asserted once. If either caller
    // ever re-implements `max(0, amount - paid)` locally, this test cannot catch
    // it — but the duplication is now visible in review as a missing import.
    for (const [amount, paid, expected] of [
      [2300, 0, 2300],
      [2300, 1300, 1000],
      [2300, 2300, 0],
      [0, 0, 0],
    ] as const) {
      assert.equal(balanceFromTotals(amount, paid), expected);
    }
  });
});

describe('sumPaymentsByOrder', () => {
  it('sums per order and omits orders with no payments', async () => {
    const db = createFakeSupabase();
    db.onTable('order_payments', {
      data: [
        { order_id: 'o1', amount: 1000 },
        { order_id: 'o2', amount: 250 },
        { order_id: 'o1', amount: 300 },
      ],
      error: null,
    });

    const totals = await sumPaymentsByOrder(db.client, ['o1', 'o2', 'o3']);

    assert.equal(totals.get('o1'), 1300, 'two payments on one order must add up');
    assert.equal(totals.get('o2'), 250);
    // Absent, not zero: "nothing paid" and "unknown" are different answers, and a
    // caller that defaulted to zero would hide a broken read.
    assert.equal(totals.has('o3'), false);
  });

  it('makes no query at all for an empty id list', async () => {
    const db = createFakeSupabase();

    const totals = await sumPaymentsByOrder(db.client, []);

    assert.equal(totals.size, 0);
    assert.equal(db.callsFor('order_payments').length, 0, 'an empty list must not become a whole-table read');
  });

  it('reports a read failure with the humanized message a shop owner can act on', async () => {
    const db = createFakeSupabase();
    db.onTable('order_payments', { data: null, error: { message: 'timeout' } });

    await assertAppError(
      () => sumPaymentsByOrder(db.client, ['o1']),
      503,
      'ORDER_PAYMENTS_LOOKUP_FAILED',
    );
  });

  it('chunks a large id list rather than sending one oversized request', async () => {
    // PostgREST rejects a `.in()` list past ~16 KB as an opaque `fetch failed`,
    // so the export path — which hands over every order in the branch — must be
    // split. Two chunks here because the helper's own size is 200.
    const db = createFakeSupabase();
    db.onTable('order_payments', { data: [], error: null });
    const ids = Array.from({ length: 250 }, (_, index) => `o${index}`);

    await sumPaymentsByOrder(db.client, ids);

    const reads = db.callsFor('order_payments', 'select');
    assert.equal(reads.length, 2, '250 ids must not travel in a single query');
  });
});

describe('loadOutstandingBalance', () => {
  it('reads the order once and its payments once', async () => {
    const db: FakeSupabase = createFakeSupabase();
    db.onTable('orders', { data: { id: 'o1', amount: 2300 }, error: null });
    db.onTable('order_payments', { data: [{ amount: 1000 }], error: null });

    const balance = await loadOutstandingBalance(db.client, 'o1');

    assert.equal(balance, 1300);
    assert.deepEqual(FakeSupabase.filtersOf(db.lastCall('orders', 'select'), 'eq'), [['id', 'o1']]);
    assert.deepEqual(FakeSupabase.filtersOf(db.lastCall('order_payments', 'select'), 'eq'), [['order_id', 'o1']]);
  });

  it('returns null for a missing order so the caller owns the refusal wording', async () => {
    // A totals module throwing `ORDER_NOT_FOUND` would put a *branch-ownership*
    // refusal's message in a file that knows nothing about branches.
    const db = createFakeSupabase();
    db.onTable('orders', { data: null, error: null });

    assert.equal(await loadOutstandingBalance(db.client, 'missing'), null);
    assert.equal(db.callsFor('order_payments').length, 0, 'no payments read for an order that is not there');
  });

  it('reports an order read failure as a 503, distinct from "not found"', async () => {
    const db = createFakeSupabase();
    db.onTable('orders', { data: null, error: { message: 'connection reset' } });

    await assertAppError(() => loadOutstandingBalance(db.client, 'o1'), 503, 'ORDER_LOOKUP_FAILED');
  });

  it('reports a payments read failure as a 503', async () => {
    const db = createFakeSupabase();
    db.onTable('orders', { data: { id: 'o1', amount: 2300 }, error: null });
    db.onTable('order_payments', { data: null, error: { message: 'timeout' } });

    await assertAppError(() => loadOutstandingBalance(db.client, 'o1'), 503, 'ORDER_PAYMENTS_LOOKUP_FAILED');
  });
});
