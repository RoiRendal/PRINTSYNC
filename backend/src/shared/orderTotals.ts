import type { SupabaseClient } from '@supabase/supabase-js';
import { AppError } from './errors.js';
import { loadInChunks } from './chunkedQuery.js';

/**
 * What is still owed on an order, and where that rule lives.
 *
 * ### Why this is a module rather than a helper inside one service
 *
 * The rule is one sentence — `balanceDue = max(0, amount - sum(payments))` — but
 * it is **asked from two directions that must agree**:
 *
 *   1. `orders.service.ts` sums the payments of *many* orders to fill each row's
 *      `totalPaid` / `balanceDue` as the API reports them;
 *   2. `orderPayments.service.ts` sums one order's payments to decide how much of
 *      a payment may actually be applied, and calls the rest change.
 *
 * Those two were written separately, and (2) was added later, during the
 * over-payment fix. Two implementations of one money rule is a drift waiting to
 * happen: if the ceiling were ever changed — to a credit balance, to a
 * percentage deposit cap — the screen could report a balance that the ceiling
 * then contradicts, and the failing case would be "a payment the shop thinks it
 * accepted".
 *
 * The **predicate lives here**, but the **queries do not**, and that separation
 * is deliberate. The list path cannot afford a round trip per order, so it has
 * to run one chunked `.in()` query and group the rows in memory; the single-order
 * path has one id and reads that order's row directly for its `amount`. Sharing
 * the *arithmetic* while each caller keeps its own *access pattern* is what makes
 * them provably one rule without forcing either into the other's shape.
 *
 * `EXCLUDED_PAYMENT_STATUSES` is intentionally absent: `order_payments` has no
 * status column — a row is a row. If one is ever added (a reversal, a bounced
 * cheque), the predicate below is the single place that has to learn it.
 */

/**
 * An order's remaining balance from its own amount and the payments already
 * applied to it.
 *
 * Never negative, and **never `NaN`**. The `NaN` guard is not decoration:
 * `Math.max(0, NaN)` is `NaN`, and `NaN <= 0` is `false` — so a `NaN` balance
 * would pass the ceiling's `balance <= 0` check, be inserted as the applied
 * amount, and reach the ledger as `NaN`. A missing or unparseable `amount` is
 * treated as zero, which refuses the payment rather than inventing one.
 *
 * `totalPaid` is allowed to exceed `amount`; a *balance* below zero would read
 * to a cashier as money the shop owes, which nothing in the system tracks.
 */
export function balanceFromTotals(amount: number, totalPaid: number): number {
  const owed = Number(amount);
  const paid = Number(totalPaid);
  if (!Number.isFinite(owed) || !Number.isFinite(paid)) return 0;
  return Math.max(0, owed - paid);
}

/**
 * The payments applied to each of `orderIds`, keyed by order id. Only ids with
 * at least one payment appear: a missing key means "nothing paid", never
 * "unknown".
 *
 * Chunked because the export path hands over every order in the branch and
 * PostgREST rejects a `.in()` list past ~16 KB as an opaque `fetch failed`.
 */
export async function sumPaymentsByOrder(
  supabase: SupabaseClient,
  orderIds: string[],
): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  if (orderIds.length === 0) return totals;

  const [rows, refunds] = await Promise.all([loadInChunks(orderIds, async (chunk) => {
    const { data, error } = await supabase
      .from('order_payments')
      .select('order_id, amount')
      .in('order_id', chunk);
    if (error) {
      throw new AppError(
        503,
        'ORDER_PAYMENTS_LOOKUP_FAILED',
        "We couldn't read the payments on these orders. Please try again. If it keeps happening, contact your administrator.",
      );
    }
    return data;
  }), loadInChunks(orderIds, async (chunk) => {
    const { data, error } = await supabase
      .from('order_payment_refunds')
      .select('order_id, amount')
      .in('order_id', chunk);
    if (error) throw new AppError(503, 'ORDER_REFUNDS_LOOKUP_FAILED', 'Refunds on these orders could not be loaded.');
    return data;
  })]);

  for (const row of rows) {
    const orderId = String((row as Record<string, unknown>).order_id);
    const amount = Number((row as Record<string, unknown>).amount);
    totals.set(orderId, (totals.get(orderId) ?? 0) + amount);
  }
  for (const row of refunds) {
    const orderId = String((row as Record<string, unknown>).order_id);
    const amount = Number((row as Record<string, unknown>).amount);
    totals.set(orderId, Math.max(0, (totals.get(orderId) ?? 0) - amount));
  }
  return totals;
}

/**
 * What one order still owes, read fresh.
 *
 * Used by the payment ceiling, which has a single id and needs the order's own
 * `amount`. Reads the payments with a direct `.eq()` rather than the chunked
 * helper — one id needs no chunking, and skipping the helper keeps the query
 * shape a unit test can assert.
 *
 * Returns `null` when the order does not exist, so the caller decides whether
 * that is a 404 or a refusal. Throwing here would put the branch-ownership
 * refusal's wording in a totals module, which is not its business.
 */
export async function loadOutstandingBalance(
  supabase: SupabaseClient,
  orderId: string,
): Promise<number | null> {
  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select('amount')
    .eq('id', orderId)
    .maybeSingle();
  if (orderError) throw new AppError(503, 'ORDER_LOOKUP_FAILED', 'The order could not be checked.');
  if (!order) return null;

  const { data: payments, error: paymentsError } = await supabase
    .from('order_payments')
    .select('amount')
    .eq('order_id', orderId);
  if (paymentsError) throw new AppError(503, 'ORDER_PAYMENTS_LOOKUP_FAILED', 'Order payments could not be loaded.');

  const paid = (payments ?? []).reduce(
    (total, row) => total + Number((row as Record<string, unknown>).amount),
    0,
  );
  const { data: refunds, error: refundsError } = await supabase
    .from('order_payment_refunds')
    .select('amount')
    .eq('order_id', orderId);
  if (refundsError) throw new AppError(503, 'ORDER_REFUNDS_LOOKUP_FAILED', 'Order refunds could not be loaded.');
  const refunded = (refunds ?? []).reduce(
    (total, row) => total + Number((row as Record<string, unknown>).amount),
    0,
  );
  return balanceFromTotals(Number((order as Record<string, unknown>).amount), Math.max(0, paid - refunded));
}
