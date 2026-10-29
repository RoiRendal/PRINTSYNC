import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  archiveTransaction,
  createTransaction,
  deleteTransaction,
  exportTransactions,
  findTransactionByIdempotencyKey,
  getTransaction,
  listTransactions,
  restoreTransaction,
  voidTransaction,
  type TransactionInput,
} from '../../src/modules/payments/payments.service.js';
import { createFakeSupabase, FakeSupabase } from './helpers/fakeSupabase.js';
import { assertAppError } from './helpers/assertAppError.js';
import { runWithRequestContext } from '../../src/shared/requestContext.js';

/**
 * A request as `middleware/requestId.ts` would have established it.
 *
 * The sale RPC writes its own audit row inside the money transaction, so these
 * three values have to reach it or a committed sale has an unattributable record.
 */
const REQUEST_CONTEXT = {
  requestId: 'req-sale-1',
  ipAddress: '203.0.113.9',
  userAgent: 'till/1.0',
};

/**
 * A branch's till history is its own (migration 20261002000300), so every read
 * and write is narrowed to the caller's branch. The line items and payments
 * inherit the branch through their parent row and carry no column of their own.
 */
const BRANCH = 'branch-balayan';

const TRANSACTION_ROW = {
  id: 'txn-1',
  status: 'completed',
  subtotal: 200,
  discount: 20,
  tax: 24,
  total: 204,
  payment_method: 'Cash',
  branch_id: BRANCH,
  created_at: '2026-09-15T09:15:00.000Z',
};

const ITEM_ROWS = [
  { transaction_id: 'txn-1', inventory_item_id: 'inv-1', name: 'Glossy Paper', quantity: 2, unit_price: 100 },
];

const PAYMENT_ROWS = [{ transaction_id: 'txn-1', amount: 204 }];

/** Both child lookups run under `Promise.all`, so each needs a response. */
function queueTransactionChildren(
  db: FakeSupabase,
  items: Record<string, unknown>[] = ITEM_ROWS,
  payments: Record<string, unknown>[] = PAYMENT_ROWS,
): void {
  db.queueTable('sales_transaction_items', { data: items, error: null });
  db.queueTable('payments', { data: payments, error: null });
}

function queueTransactionList(db: FakeSupabase, rows: Record<string, unknown>[], count = rows.length): void {
  db.queueTable('sales_transactions', { data: rows, error: null, count });
  queueTransactionChildren(db);
}

function queueTransactionSingle(db: FakeSupabase, row: Record<string, unknown> | null = TRANSACTION_ROW): void {
  db.queueTable('sales_transactions', { data: row, error: null });
  queueTransactionChildren(db);
}

/** Queues the branch time-zone read every hydration performs. */
function queueShopTimeZone(db: FakeSupabase, timeZone: string = 'Asia/Manila'): void {
  db.queueTable('business_settings', { data: { branch_id: BRANCH, timezone: timeZone, currency: 'PHP' }, error: null });
}

describe('payments.service', () => {
  describe('listTransactions', () => {
    it('maps rows and joins line items with captured payments', async () => {
      const db = createFakeSupabase();
      queueTransactionList(db, [TRANSACTION_ROW]);
      queueShopTimeZone(db);

      const [transaction] = (await listTransactions(db.client, { page: 1, limit: 20 }, BRANCH)).data;

      assert.ok(transaction);
      assert.equal(transaction.id, 'txn-1');
      assert.equal(transaction.status, 'completed');
      assert.equal(transaction.subtotal, 200);
      assert.equal(transaction.discount, 20);
      assert.equal(transaction.tax, 24);
      assert.equal(transaction.total, 204);
      assert.equal(transaction.paymentMethod, 'Cash');
      assert.equal(transaction.paymentAmount, 204);
      assert.equal(transaction.date, '2026-09-15');
      // `lineDiscount` joined the line contract, and the fixture rows predate the
      // column — so this also asserts the "row written before per-line discounts
      // existed" case defaults to 0 instead of leaking undefined.
      assert.deepEqual(transaction.items, [
        { itemId: 'inv-1', name: 'Glossy Paper', quantity: 2, unitPrice: 100, lineDiscount: 0 },
      ]);
    });

    it('narrows the till history to the caller\'s branch', async () => {
      // Without the predicate the list would show both shops' takings and
      // `total` would count them together — the exact leak branch separation
      // exists to prevent.
      const db = createFakeSupabase();
      queueTransactionList(db, [TRANSACTION_ROW]);
      queueShopTimeZone(db);

      await listTransactions(db.client, { page: 1, limit: 20 }, BRANCH);

      assert.ok(FakeSupabase.hasFilter(db.callsFor('sales_transactions')[0], 'eq', ['branch_id', BRANCH]));
    });

    it('reads the customer off the sale, empty for an anonymous walk-in', async () => {
      const db = createFakeSupabase();
      queueTransactionList(db, [TRANSACTION_ROW]);
      queueShopTimeZone(db);

      const [transaction] = (await listTransactions(db.client, { page: 1, limit: 20 }, BRANCH)).data;

      // `TRANSACTION_ROW` carries no `customer`, which is the row written before
      // the column existed. The contract promises a string, not null.
      assert.equal(transaction?.customer, '');
    });

    it('only sums captured payments', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: [TRANSACTION_ROW], error: null, count: 1 });
      queueTransactionChildren(db);
      queueShopTimeZone(db);

      await listTransactions(db.client, { page: 1, limit: 20 }, BRANCH);

      assert.deepEqual(FakeSupabase.filterOf(db.callsFor('payments')[0], 'eq'), ['status', 'captured']);
    });

    it('defaults paymentAmount to zero when no captured payment exists', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: [TRANSACTION_ROW], error: null, count: 1 });
      queueTransactionChildren(db, ITEM_ROWS, []);
      queueShopTimeZone(db);

      const [transaction] = (await listTransactions(db.client, { page: 1, limit: 20 }, BRANCH)).data;

      assert.ok(transaction);
      assert.equal(transaction.paymentAmount, 0);
    });

    it('translates page/limit into an inclusive range', async () => {
      const db = createFakeSupabase();
      queueTransactionList(db, []);

      await listTransactions(db.client, { page: 4, limit: 15 }, BRANCH);

      assert.deepEqual(FakeSupabase.filterOf(db.callsFor('sales_transactions')[0], 'range'), [45, 59]);
    });

    it('hides archived receipts from the history', async () => {
      // The whole point of archiving: the row leaves the list. A list that forgot
      // this predicate would still return the archived sale, and no other
      // assertion could tell — the rows would look perfectly normal.
      const db = createFakeSupabase();
      queueTransactionList(db, [TRANSACTION_ROW]);
      queueShopTimeZone(db);

      await listTransactions(db.client, { page: 1, limit: 20 }, BRANCH);

      const call = db.callsFor('sales_transactions')[0];
      assert.ok(FakeSupabase.hasFilter(call, 'is', ['archived_at', null]));
      // And the opposite predicate is absent: the two are one choice, so carrying
      // both would return nothing at all.
      assert.equal(FakeSupabase.filterOf(call, 'not'), undefined);
    });

    it('reads the archive when asked, with the opposite predicate', async () => {
      const db = createFakeSupabase();
      queueTransactionList(db, [{ ...TRANSACTION_ROW, archived_at: '2026-10-08T00:00:00.000Z' }]);
      queueShopTimeZone(db);

      await listTransactions(db.client, { page: 1, limit: 20 }, BRANCH, true);

      const call = db.callsFor('sales_transactions')[0];
      assert.ok(FakeSupabase.hasFilter(call, 'not', ['archived_at', 'is', null]));
      assert.equal(FakeSupabase.filterOf(call, 'is'), undefined);
    });

    it('skips child lookups for an empty page', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: [], error: null, count: 0 });

      const response = await listTransactions(db.client, { page: 1, limit: 20 }, BRANCH);

      assert.deepEqual(response.data, []);
      assert.equal(db.callsFor('sales_transaction_items').length, 0);
      assert.equal(db.callsFor('payments').length, 0);
    });

    it('maps a lookup failure to a 503 TRANSACTIONS_LOOKUP_FAILED', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: null, error: { message: 'timeout' } });

      await assertAppError(() => listTransactions(db.client, { page: 1, limit: 20 }, BRANCH), 503, 'TRANSACTIONS_LOOKUP_FAILED');
    });

    it('maps a payment lookup failure to a 503 PAYMENTS_LOOKUP_FAILED', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: [TRANSACTION_ROW], error: null, count: 1 });
      db.queueTable('sales_transaction_items', { data: ITEM_ROWS, error: null });
      db.queueTable('payments', { data: null, error: { message: 'boom' } });
      queueShopTimeZone(db);

      await assertAppError(() => listTransactions(db.client, { page: 1, limit: 20 }, BRANCH), 503, 'PAYMENTS_LOOKUP_FAILED');
    });
  });

  describe('getTransaction', () => {
    it('returns the mapped transaction', async () => {
      const db = createFakeSupabase();
      queueTransactionSingle(db);
      queueShopTimeZone(db);

      const transaction = await getTransaction(db.client, 'txn-1', BRANCH);

      assert.equal(transaction.id, 'txn-1');
      assert.equal(transaction.paymentAmount, 204);
    });

    it('raises 404 TRANSACTION_NOT_FOUND when no row matches', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: null, error: null });

      await assertAppError(() => getTransaction(db.client, 'missing', BRANCH), 404, 'TRANSACTION_NOT_FOUND');
    });

    it('looks the sale up by id **and** branch when a branch is given', async () => {
      const db = createFakeSupabase();
      queueTransactionSingle(db);
      queueShopTimeZone(db);

      await getTransaction(db.client, 'txn-1', BRANCH);

      assert.deepEqual(FakeSupabase.filtersOf(db.lastCall('sales_transactions', 'select'), 'eq'), [
        ['id', 'txn-1'],
        ['branch_id', BRANCH],
      ]);
    });

    it('omits the branch predicate when no branch is given', async () => {
      // The internal arity the RPC wrappers use, after the branch was just
      // written by that RPC.
      const db = createFakeSupabase();
      queueTransactionSingle(db);
      queueShopTimeZone(db);

      await getTransaction(db.client, 'txn-1');

      assert.deepEqual(FakeSupabase.filtersOf(db.lastCall('sales_transactions', 'select'), 'eq'), [['id', 'txn-1']]);
    });
  });

  describe('findTransactionByIdempotencyKey', () => {
    it('returns the transaction a checkout committed under that key', async () => {
      const db = createFakeSupabase();
      queueTransactionSingle(db);
      queueShopTimeZone(db);

      const transaction = await findTransactionByIdempotencyKey(db.client, 'key-1', BRANCH);

      assert.ok(transaction);
      assert.equal(transaction.id, 'txn-1');
    });

    it('scopes the lookup to the caller\'s branch', async () => {
      // The key is a uuid and unguessable, but a lookup that returns another
      // shop's receipt is still the wrong answer to give.
      const db = createFakeSupabase();
      queueTransactionSingle(db);
      queueShopTimeZone(db);

      await findTransactionByIdempotencyKey(db.client, 'key-1', BRANCH);

      assert.deepEqual(FakeSupabase.filtersOf(db.lastCall('sales_transactions', 'select'), 'eq'), [
        ['idempotency_key', 'key-1'],
        ['branch_id', BRANCH],
      ]);
    });

    it('returns null — not an error — when nothing carries the key', async () => {
      // This is the ordinary answer, not a failure: most calls happen after a
      // checkout failed and nothing was written. Reporting it as an error would
      // make the caller treat "nothing happened" as "the lookup broke".
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: null, error: null });

      assert.equal(await findTransactionByIdempotencyKey(db.client, 'key-unknown', BRANCH), null);
    });

    it('raises 503 rather than reporting "no sale" when the lookup itself fails', async () => {
      // The one wrong answer. If a database outage were reported as "no sale",
      // the till would invite the cashier to ring the sale up a second time.
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: null, error: { message: 'connection reset' } });

      await assertAppError(
        () => findTransactionByIdempotencyKey(db.client, 'key-1', BRANCH),
        503,
        'TRANSACTION_LOOKUP_FAILED',
      );
    });
  });

  describe('createTransaction', () => {
    const baseInput: TransactionInput = {
      items: [{ name: 'Glossy Paper', quantity: 2, unitPrice: 100 }],
      subtotal: 200,
      discount: 20,
      tax: 24,
      total: 204,
      paymentMethod: 'Cash',
      paymentAmount: 250,
      idempotencyKey: 'a1b2c3d4-0000-4000-8000-000000000000',
    };

    it('forwards totals, payment method, actor and idempotency key to the create RPC', async () => {
      const db = createFakeSupabase();
      db.queueRpc('create_transaction_with_payment', { data: { id: 'txn-1' } });
      queueTransactionSingle(db);
      queueShopTimeZone(db);

      const transaction = await createTransaction(db.client, baseInput, 'actor-1', BRANCH);

      const payload = db.lastCall('create_transaction_with_payment')?.payload as Record<string, unknown>;
      assert.equal(payload.p_subtotal, 200);
      assert.equal(payload.p_discount, 20);
      assert.equal(payload.p_tax, 24);
      assert.equal(payload.p_total, 204);
      assert.equal(payload.p_payment_method, 'Cash');
      assert.equal(payload.p_received_amount, 250);
      assert.equal(payload.p_created_by, 'actor-1');
      assert.equal(payload.p_idempotency_key, baseInput.idempotencyKey);
      // The branch that rings up the sale, and the branch whose stock it
      // deducts. Required by the RPC as of 20261002000400.
      assert.equal(payload.p_branch_id, BRANCH);
      assert.equal(transaction.id, 'txn-1');
    });

    it('carries the request context into the sale RPC, which audits from inside', async () => {
      const db = createFakeSupabase();
      db.queueRpc('create_transaction_with_payment', { data: { id: 'txn-1' } });
      queueTransactionSingle(db);
      queueShopTimeZone(db);

      await runWithRequestContext(REQUEST_CONTEXT, () => createTransaction(db.client, baseInput, 'actor-1', BRANCH));

      const payload = db.lastCall('create_transaction_with_payment')?.payload as Record<string, unknown>;
      assert.equal(payload.p_audit_request_id, 'req-sale-1');
      assert.equal(payload.p_audit_ip_address, '203.0.113.9');
      assert.equal(payload.p_audit_user_agent, 'till/1.0');
    });

    it('surfaces the database message when creation fails', async () => {
      const db = createFakeSupabase();
      db.queueRpc('create_transaction_with_payment', { data: null, error: { message: 'totals do not match items' } });

      await assertAppError(
        () => createTransaction(db.client, { ...baseInput, subtotal: 999, total: 999 }, 'actor-1', BRANCH),
        400,
        'TRANSACTION_CREATE_FAILED',
        'totals do not match items',
      );
    });

    it('turns a structured stock shortfall into a 409 carrying the numbers', async () => {
      const db = createFakeSupabase();
      db.queueRpc('create_transaction_with_payment', {
        data: null,
        error: {
          message: 'Only 1 left in stock for "Glossy Paper" (2 requested).',
          details: JSON.stringify({ itemId: 'inv-1', itemName: 'Glossy Paper', available: 1, requested: 2 }),
        },
      });

      const error = await assertAppError(
        () => createTransaction(db.client, baseInput, 'actor-1', BRANCH),
        409,
        'INSUFFICIENT_STOCK',
      );

      // The POS points at the offending cart line from this, so the shape matters
      // as much as the status code.
      assert.deepEqual(error.details, { itemId: 'inv-1', itemName: 'Glossy Paper', available: 1, requested: 2 });
    });

    it('does not mistake a foreign `details` value for a stock shortfall', async () => {
      const db = createFakeSupabase();
      // Postgres puts constraint names in `details` too; only our own JSON payload
      // should be read as structured context.
      db.queueRpc('create_transaction_with_payment', {
        data: null,
        error: { message: 'duplicate key value violates unique constraint', details: 'sales_transactions_pkey' },
      });

      const error = await assertAppError(
        () => createTransaction(db.client, baseInput, 'actor-1', BRANCH),
        400,
        'TRANSACTION_CREATE_FAILED',
      );

      assert.equal(error.details, undefined);
    });
  });

  describe('voidTransaction', () => {
    it('passes the caller\'s branch into the RPC, which is where the boundary now lives', async () => {
      // `void_transaction` gained `p_branch_id` in 20261011000200 and its
      // `for update` select carries `and branch_id = p_branch_id`. The id-only
      // pre-check that used to live in the service is gone.
      const db = createFakeSupabase();
      db.queueRpc('void_transaction', { data: { id: 'txn-1' } });
      queueTransactionSingle(db, { ...TRANSACTION_ROW, status: 'voided' });
      queueShopTimeZone(db);

      await voidTransaction(db.client, 'txn-1', 'actor-1', BRANCH);

      const payload = db.lastCall('void_transaction')?.payload as Record<string, unknown>;
      assert.equal(payload.p_branch_id, BRANCH);

      // The read that used to gate the void: a select against `sales_transactions`
      // *before* the RPC. `getTransaction` legitimately re-reads the row after the
      // void to return it, so the discriminator is ordering, not the filter.
      const rpcIndex = db.calls.findIndex((call) => call.kind === 'rpc' && call.target === 'void_transaction');
      const readsBefore = db.calls
        .map((call, index) => ({ call, index }))
        .filter((entry) => entry.index < rpcIndex && entry.call.kind === 'select' && entry.call.target === 'sales_transactions');
      assert.deepEqual(readsBefore, []);
    });

    it('surfaces the RPC\'s own refusal for a sale outside the caller\'s branch', async () => {
      // The function raises when no `completed` row matches the branch, and the
      // service maps that to TRANSACTION_VOID_FAILED. There is no 404 here any
      // more — the pre-check that produced one is gone.
      const db = createFakeSupabase();
      db.queueRpc('void_transaction', {
        data: null,
        error: { code: 'P0001', message: 'Transaction not found for this branch' },
      });

      await assertAppError(
        () => voidTransaction(db.client, 'txn-1', 'actor-1', BRANCH),
        400,
        'TRANSACTION_VOID_FAILED',
        'Transaction not found for this branch',
      );
    });

    it('does NOT surface a Postgres fault on the void path either', async () => {
      const db = createFakeSupabase();
      db.queueRpc('void_transaction', {
        data: null,
        error: { code: '42P01', message: 'relation "public.sales_transaction" does not exist' },
      });

      const error = await assertAppError(
        () => voidTransaction(db.client, 'txn-1', 'actor-1', BRANCH),
        400,
        'TRANSACTION_VOID_FAILED',
      );

      // A missing table is our problem, not the cashier's, and the message names
      // the schema.
      assert.equal(error.message.includes('sales_transaction'), false);
    });

    it('voids through the RPC and returns the refreshed transaction', async () => {
      const db = createFakeSupabase();
      db.queueRpc('void_transaction', { data: { id: 'txn-1' } });
      queueTransactionSingle(db, { ...TRANSACTION_ROW, status: 'voided' });
      queueShopTimeZone(db);

      const transaction = await voidTransaction(db.client, 'txn-1', 'actor-1', BRANCH);

      const payload = db.lastCall('void_transaction')?.payload as Record<string, unknown>;
      assert.equal(payload.p_transaction_id, 'txn-1');
      assert.equal(payload.p_voided_by, 'actor-1');
      assert.equal(payload.p_branch_id, BRANCH);
      assert.equal(transaction.status, 'voided');
    });

    it('carries the request context into the void RPC, which audits the reversal', async () => {
      const db = createFakeSupabase();
      db.queueRpc('void_transaction', { data: { id: 'txn-1' } });
      queueTransactionSingle(db, { ...TRANSACTION_ROW, status: 'voided' });
      queueShopTimeZone(db);

      await runWithRequestContext(REQUEST_CONTEXT, () => voidTransaction(db.client, 'txn-1', 'actor-1', BRANCH));

      const payload = db.lastCall('void_transaction')?.payload as Record<string, unknown>;
      assert.equal(payload.p_audit_request_id, 'req-sale-1');
      assert.equal(payload.p_audit_ip_address, '203.0.113.9');
      assert.equal(payload.p_audit_user_agent, 'till/1.0');
    });

    it('maps a void failure to a 400 TRANSACTION_VOID_FAILED', async () => {
      const db = createFakeSupabase();
      // `P0001`: the RPC's own refusal, which is the sentence the counter needs.
      db.queueRpc('void_transaction', { data: null, error: { code: 'P0001', message: 'already voided' } });

      await assertAppError(() => voidTransaction(db.client, 'txn-1', 'actor-1', BRANCH), 400, 'TRANSACTION_VOID_FAILED', 'already voided');
    });
  });

  /**
   * Erasing a receipt outright, which is a different act from reversing it.
   *
   * Three rules are pinned here: the row has to belong to the caller's branch (the
   * delete arrives with an id alone); a sale that is still `completed` is
   * **reversed first**, because it has money and stock behind it; and a sale that
   * has already been voided is not reversed a second time, which is also the state
   * a half-finished delete leaves behind.
   */
  describe('deleteTransaction', () => {
    it('deletes a voided sale, scoped to the caller\'s branch', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: { id: 'txn-1', status: 'voided' }, error: null });
      db.queueTable('sales_transactions', { data: null, error: null });

      await deleteTransaction(db.client, 'txn-1', 'actor-1', BRANCH);

      const [ownershipRead, removal] = db.callsFor('sales_transactions');
      assert.ok(FakeSupabase.hasFilter(ownershipRead, 'eq', ['branch_id', BRANCH]));
      assert.equal(removal?.kind, 'delete');
      // The branch predicate is repeated on the delete itself: the ownership read
      // and the write must not be able to disagree about which row is meant.
      assert.ok(FakeSupabase.hasFilter(removal, 'eq', ['id', 'txn-1']));
      assert.ok(FakeSupabase.hasFilter(removal, 'eq', ['branch_id', BRANCH]));
    });

    it('reverses a live sale before removing it, so the stock goes back', async () => {
      // The whole reason this is not a bare DELETE. Erasing a `completed` sale on
      // its own would delete the only record that money was taken and stock left
      // the shelf, and leave the stock deducted forever.
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: { id: 'txn-1', status: 'completed' }, error: null });
      db.queueRpc('void_transaction', { data: { id: 'txn-1' } });
      db.queueTable('sales_transactions', { data: null, error: null });

      await deleteTransaction(db.client, 'txn-1', 'actor-1', BRANCH);

      const payload = db.lastCall('void_transaction')?.payload as Record<string, unknown>;
      assert.equal(payload.p_transaction_id, 'txn-1');
      assert.equal(payload.p_voided_by, 'actor-1');
      // And the row still went.
      assert.equal(db.callsFor('sales_transactions', 'delete').length, 1);
    });

    it('does not reverse a sale that is already voided', async () => {
      // `void_transaction` refuses anything not `completed`, so calling it again
      // would fail the delete on a row that is perfectly safe to remove — and a
      // voided row is exactly what a half-finished delete leaves behind.
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: { id: 'txn-1', status: 'voided' }, error: null });
      db.queueTable('sales_transactions', { data: null, error: null });

      await deleteTransaction(db.client, 'txn-1', 'actor-1', BRANCH);

      assert.equal(db.callsFor('void_transaction').length, 0);
    });

    it('carries the request context into the reversal it performs', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: { id: 'txn-1', status: 'completed' }, error: null });
      db.queueRpc('void_transaction', { data: { id: 'txn-1' } });
      db.queueTable('sales_transactions', { data: null, error: null });

      await runWithRequestContext(REQUEST_CONTEXT, () => deleteTransaction(db.client, 'txn-1', 'actor-1', BRANCH));

      const payload = db.lastCall('void_transaction')?.payload as Record<string, unknown>;
      assert.equal(payload.p_audit_request_id, 'req-sale-1');
      assert.equal(payload.p_audit_ip_address, '203.0.113.9');
    });

    it('refuses to delete a live sale whose reversal failed', async () => {
      // The one outcome this path exists to prevent: a live sale erased with its
      // stock still deducted. The row must survive a failed reversal.
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: { id: 'txn-1', status: 'completed' }, error: null });
      db.queueRpc('void_transaction', { data: null, error: { message: 'could not lock row' } });

      await assertAppError(() => deleteTransaction(db.client, 'txn-1', 'actor-1', BRANCH), 400, 'TRANSACTION_DELETE_FAILED');
      assert.equal(db.callsFor('sales_transactions', 'delete').length, 0);
    });

    it('refuses a sale outside the caller\'s branch, and deletes nothing', async () => {
      // A 404 rather than a 403: answering differently for "exists elsewhere" and
      // "does not exist" would let a caller probe the other branch's receipts.
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: null, error: null });

      await assertAppError(() => deleteTransaction(db.client, 'txn-1', 'actor-1', BRANCH), 404, 'TRANSACTION_NOT_FOUND');
      assert.equal(db.callsFor('sales_transactions', 'delete').length, 0);
      assert.equal(db.callsFor('void_transaction').length, 0);
    });

    it('maps a lookup failure to a 503 TRANSACTIONS_LOOKUP_FAILED', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: null, error: { message: 'timeout' } });

      await assertAppError(() => deleteTransaction(db.client, 'txn-1', 'actor-1', BRANCH), 503, 'TRANSACTIONS_LOOKUP_FAILED');
    });

    it('maps a delete failure to a 400 TRANSACTION_DELETE_FAILED', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: { id: 'txn-1', status: 'voided' }, error: null });
      db.queueTable('sales_transactions', { data: null, error: { message: 'foreign key violation' } });

      await assertAppError(() => deleteTransaction(db.client, 'txn-1', 'actor-1', BRANCH), 400, 'TRANSACTION_DELETE_FAILED');
    });
  });

  /**
   * Taking a receipt off the list without touching the books.
   *
   * The property that matters most is what this does NOT do: it must never move
   * stock, because the sale it is archiving is a real one whose goods are long
   * gone. Returning that stock would overstate the shelf, silently.
   */
  describe('archiveTransaction', () => {
    it('stamps archived_at, scoped to the caller\'s branch, and touches nothing else', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: { id: 'txn-1' }, error: null });
      db.queueTable('sales_transactions', { data: null, error: null });

      await archiveTransaction(db.client, 'txn-1', BRANCH);

      const update = db.lastCall('sales_transactions', 'update');
      const payload = update?.payload as Record<string, unknown>;
      assert.ok(typeof payload.archived_at === 'string' && payload.archived_at.length > 0);
      // Only the flag: no status change, no stock figure, nothing money-shaped.
      assert.deepEqual(Object.keys(payload), ['archived_at']);
      assert.ok(FakeSupabase.hasFilter(update, 'eq', ['branch_id', BRANCH]));
      // The reversal path is NOT taken — that is the whole difference from delete.
      assert.equal(db.callsFor('void_transaction').length, 0);
    });

    it('refuses a sale outside the caller\'s branch, and writes nothing', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: null, error: null });

      await assertAppError(() => archiveTransaction(db.client, 'txn-1', BRANCH), 404, 'TRANSACTION_NOT_FOUND');
      assert.equal(db.callsFor('sales_transactions', 'update').length, 0);
    });

    it('maps a lookup failure to a 503 TRANSACTIONS_LOOKUP_FAILED', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: null, error: { message: 'timeout' } });

      await assertAppError(() => archiveTransaction(db.client, 'txn-1', BRANCH), 503, 'TRANSACTIONS_LOOKUP_FAILED');
    });

    it('maps an update failure to a 400 TRANSACTION_ARCHIVE_FAILED', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: { id: 'txn-1' }, error: null });
      db.queueTable('sales_transactions', { data: null, error: { message: 'undefined column' } });

      await assertAppError(() => archiveTransaction(db.client, 'txn-1', BRANCH), 400, 'TRANSACTION_ARCHIVE_FAILED');
    });
  });

  /**
   * Putting a receipt back. The counterpart that makes archiving reversible, and
   * the reason it is not just a delete with extra steps.
   */
  describe('restoreTransaction', () => {
    it('clears archived_at, scoped to the caller\'s branch, and writes nothing else', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: { id: 'txn-1' }, error: null });
      db.queueTable('sales_transactions', { data: null, error: null });

      await restoreTransaction(db.client, 'txn-1', BRANCH);

      const update = db.lastCall('sales_transactions', 'update');
      assert.deepEqual(update?.payload, { archived_at: null });
      assert.ok(FakeSupabase.hasFilter(update, 'eq', ['branch_id', BRANCH]));
      // Nothing is put back on the shelf: archiving never moved stock, so restoring
      // must not either.
      assert.equal(db.callsFor('void_transaction').length, 0);
    });

    it('refuses a sale outside the caller\'s branch, and writes nothing', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: null, error: null });

      await assertAppError(() => restoreTransaction(db.client, 'txn-1', BRANCH), 404, 'TRANSACTION_NOT_FOUND');
      assert.equal(db.callsFor('sales_transactions', 'update').length, 0);
    });

    it('maps an update failure to a 400 TRANSACTION_RESTORE_FAILED', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: { id: 'txn-1' }, error: null });
      db.queueTable('sales_transactions', { data: null, error: { message: 'undefined column' } });

      await assertAppError(() => restoreTransaction(db.client, 'txn-1', BRANCH), 400, 'TRANSACTION_RESTORE_FAILED');
    });
  });

  describe('exportTransactions', () => {
    // A read with no `.range()` stops at PostgREST's 1,000-row ceiling and says
    // nothing — a silent hole in a backup. The export must page explicitly.
    it('reads the branch in explicit pages, not in one un-ranged read', async () => {
      const db = createFakeSupabase();
      queueTransactionList(db, [TRANSACTION_ROW]);
      queueShopTimeZone(db);

      const transactions = await exportTransactions(db.client, BRANCH);

      assert.equal(transactions.length, 1);
      const call = db.callsFor('sales_transactions')[0];
      assert.deepEqual(FakeSupabase.filterOf(call, 'range'), [0, 999]);
      assert.ok(FakeSupabase.hasFilter(call, 'eq', ['branch_id', BRANCH]));
    });

    it('pages in a stable order and still presents newest first', async () => {
      const db = createFakeSupabase();
      queueTransactionList(db, [
        { ...TRANSACTION_ROW, id: 'txn-old' },
        { ...TRANSACTION_ROW, id: 'txn-new' },
      ]);
      queueShopTimeZone(db);

      const transactions = await exportTransactions(db.client, BRANCH);

      const call = db.callsFor('sales_transactions')[0];
      assert.deepEqual(FakeSupabase.filtersOf(call, 'order'), [
        ['created_at', { ascending: true }],
        ['id', { ascending: true }],
      ]);
      assert.deepEqual(transactions.map((transaction) => transaction.id), ['txn-new', 'txn-old']);
    });

    it('narrows to the window it was given', async () => {
      const db = createFakeSupabase();
      queueTransactionList(db, [TRANSACTION_ROW]);
      queueShopTimeZone(db);
      const from = '2026-10-05T16:00:00.000Z';
      const to = '2026-10-06T15:59:59.999Z';

      await exportTransactions(db.client, BRANCH, { from, to });

      const call = db.callsFor('sales_transactions')[0];
      assert.ok(FakeSupabase.hasFilter(call, 'gte', ['created_at', from]));
      assert.ok(FakeSupabase.hasFilter(call, 'lte', ['created_at', to]));
    });

    it('reads the whole history when no window is given', async () => {
      const db = createFakeSupabase();
      queueTransactionList(db, [TRANSACTION_ROW]);
      queueShopTimeZone(db);

      await exportTransactions(db.client, BRANCH);

      const call = db.callsFor('sales_transactions')[0];
      assert.equal(FakeSupabase.filterOf(call, 'gte'), undefined);
      assert.equal(FakeSupabase.filterOf(call, 'lte'), undefined);
    });

    it('maps a lookup failure to a 503', async () => {
      const db = createFakeSupabase();
      db.queueTable('sales_transactions', { data: null, error: { message: 'down' } });

      await assertAppError(() => exportTransactions(db.client, BRANCH), 503, 'TRANSACTIONS_LOOKUP_FAILED');
    });
  });
});
