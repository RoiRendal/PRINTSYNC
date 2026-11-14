import type { SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '../../shared/errors.js';
import { assertRowBelongsToBranch } from '../../shared/branchContext.js';
import { loadOutstandingBalance } from '../../shared/orderTotals.js';

export type OrderPaymentMethod = 'Cash' | 'Card' | 'Other';

export interface OrderPayment {
  id: string;
  orderId: string;
  /** Applied to the order — see the note on the shared contract. */
  amount: number;
  method: OrderPaymentMethod;
  notes: string;
  /**
   * Who recorded the payment. Optional rather than `string | undefined`: the row
   * may have no `created_by`, and the key is then dropped by `JSON.stringify`
   * before it reaches the client. Declaring it required described this process's
   * object, not the wire.
   */
  createdBy?: string | undefined;
  /** What the customer handed over. Dropped from the wire when it was exact. */
  tendered?: number | undefined;
  /**
   * Cash handed back on this payment. Always present — `0` on an ordinary
   * payment — because the column is `not null default 0` and a consumer must not
   * have to treat a missing key as "no change" when it could mean "unknown".
   */
  change: number;
  createdAt: string;
  refund?: {
    id: string;
    paymentId: string;
    amount: number;
    method: OrderPaymentMethod;
    notes: string;
    createdBy?: string | undefined;
    createdAt: string;
  };
}

export interface OrderPaymentInput {
  orderId: string;
  amount: number;
  method: OrderPaymentMethod;
  notes?: string | undefined;
  /**
   * The cash the customer handed over, when the caller knows it.
   *
   * Optional, and deliberately **not** the same thing as `amount`. When it is
   * present and larger than what is still owed, the excess is change: the
   * recorded `amount` is clamped to the balance and the difference is stored in
   * `change`. See `createOrderPayment`.
   */
  tendered?: number | undefined;
}

function toPayment(row: Record<string, unknown>, refund?: Record<string, unknown>): OrderPayment {
  const change = Number(row.change ?? 0);
  /*
   * `tendered` is reconstructed, not read back, because it is not a column: the
   * tender only ever existed to derive the change, and storing it would be a
   * second copy of a number that `amount + change` already gives exactly. The key
   * is omitted when there was no change, which keeps every ordinary payment off
   * the wire in exactly the shape it had before this feature.
   */
  return {
    id: String(row.id),
    orderId: String(row.order_id),
    amount: Number(row.amount),
    method: String(row.method) as OrderPaymentMethod,
    notes: String(row.notes ?? ''),
    createdBy: row.created_by ? String(row.created_by) : undefined,
    tendered: change > 0 ? Number(row.amount) + change : undefined,
    change,
    createdAt: String(row.created_at),
    ...(refund ? { refund: {
      id: String(refund.id),
      paymentId: String(refund.payment_id),
      amount: Number(refund.amount),
      method: String(refund.method) as OrderPaymentMethod,
      notes: String(refund.notes ?? ''),
      createdBy: refund.created_by ? String(refund.created_by) : undefined,
      createdAt: String(refund.created_at),
    } } : {}),
  };
}

/*
 * `order_payments` has **no branch column** and is not meant to: a payment on an
 * order belongs to whichever branch owns that order, and the parent FK is the
 * single source of truth (migration 20261002000300 adds the column to the eight
 * owned tables and deliberately not to the child tables). So branch scoping here
 * is always "resolve the order first, then act" — never `.eq('branch_id', …)` on
 * this table, which has no such column and would fail at runtime.
 *
 * This file previously had **no branch check at all**, which was a cross-branch
 * read *and* write hole: `GET /order-payments/:orderId` returned any order's
 * payments for any authenticated caller holding `order_payments.read`, and the
 * POST attached a payment to any order id. The checks below close it by routing
 * every entry point through the parent order's ownership.
 */

async function assertOrderOwnedByBranch(
  supabase: SupabaseClient,
  orderId: string,
  branchId: string,
): Promise<void> {
  await assertRowBelongsToBranch(supabase, {
    table: 'orders',
    id: orderId,
    branchId,
    entityLabel: 'order',
    notFoundCode: 'ORDER_NOT_FOUND',
  });
}

export async function listOrderPayments(
  supabase: SupabaseClient,
  orderId: string,
  branchId: string | null,
): Promise<OrderPayment[]> {
  // The parent is resolved first. Without this an id from the other branch
  // returned its payments — and a filtered-empty list would have been worse,
  // because it reads as "this order has no payments" rather than "not yours".
  if (branchId) await assertOrderOwnedByBranch(supabase, orderId, branchId);

  const { data, error } = await supabase
    .from('order_payments')
    .select('*')
    .eq('order_id', orderId)
    .order('created_at', { ascending: false });
  if (error) throw new AppError(503, 'ORDER_PAYMENTS_LOOKUP_FAILED', 'Order payments could not be loaded.');
  const { data: refunds, error: refundsError } = await supabase
    .from('order_payment_refunds')
    .select('*')
    .eq('order_id', orderId);
  if (refundsError) throw new AppError(503, 'ORDER_REFUNDS_LOOKUP_FAILED', 'Order refunds could not be loaded.');
  const refundByPayment = new Map((refunds ?? []).map((refund) => [String(refund.payment_id), refund as Record<string, unknown>]));
  return data.map((row) => toPayment(row as Record<string, unknown>, refundByPayment.get(String(row.id))));
}

/**
 * The order's outstanding balance, from the shared rule.
 *
 * This used to hold its own copy of the arithmetic — and so did `orders.service`'s
 * read path, which is the drift this module was extracted to end. See
 * `shared/orderTotals.ts`. The 404 stays here rather than in the helper: a
 * missing order is a *branch* refusal at this call site, and that wording belongs
 * to the caller that knows why it was looking.
 */
async function outstandingBalance(
  supabase: SupabaseClient,
  orderId: string,
): Promise<number> {
  const balance = await loadOutstandingBalance(supabase, orderId);
  if (balance === null) throw new AppError(404, 'ORDER_NOT_FOUND', 'The order was not found.');
  return balance;
}

export async function createOrderPayment(
  supabase: SupabaseClient,
  input: OrderPaymentInput,
  actorId: string,
  branchId: string,
): Promise<OrderPayment> {
  // The order is the thing that carries the branch, so it is checked before the
  // insert. `order_id` arrives in the request body, so without this a caller
  // could attach a payment to an order in a shop they cannot see — a write
  // against another branch's books, which is the failure this phase exists to
  // prevent.
  await assertOrderOwnedByBranch(supabase, input.orderId, branchId);
  const { data: orderState, error: orderStateError } = await supabase
    .from('orders').select('status').eq('id', input.orderId).eq('branch_id', branchId).maybeSingle();
  if (orderStateError) throw new AppError(503, 'ORDER_LOOKUP_FAILED', 'The order could not be checked.');
  if (orderState?.status === 'Cancelled') throw new AppError(409, 'ORDER_CANCELLED', 'Payments cannot be added to a cancelled order.');

  /*
   * The ceiling, and the reason this function is not a bare insert.
   *
   * `order_payments.amount` means *money applied to the order*. Nothing stopped
   * a caller recording more than the order was worth, and `balanceDue` clamps at
   * zero while `totalPaid` does not — so a ₱900 payment on a ₱500 order left the
   * order reading ₱900 paid against a ₱500 value, with the ₱400 represented
   * nowhere. There is no ceiling in the column, the Zod schema, or the form.
   *
   * So the applied amount is clamped to what is actually still owed and the
   * excess becomes `change`: cash that came in and went straight back out. It is
   * not revenue (it is not in `amount`, so it is not in `totalPaid`) and it is not
   * a credit (nothing is carried forward), which is why it earns its own column
   * rather than being folded into `amount`.
   *
   * A payment against an already-settled order is refused outright rather than
   * recorded as zero applied with the whole tender as change: the surplus would
   * be invisible in `totalPaid`, and a shop that hands back the entire amount is
   * better served by being told the order is paid.
   */
  const balance = await outstandingBalance(supabase, input.orderId);
  if (balance <= 0) {
    throw new AppError(
      409,
      'ORDER_ALREADY_SETTLED',
      'This order has already been paid in full, so there is no balance to record a payment against.',
    );
  }

  // The tender is what the customer handed over; the amount is what it is worth
  // to the order. When no tender was sent the two are the same.
  const tendered = input.tendered ?? input.amount;
  const applied = Math.min(input.amount, balance, tendered);
  const change = Math.max(0, tendered - applied);

  const { data, error } = await supabase
    .from('order_payments')
    .insert({
      order_id: input.orderId,
      amount: applied,
      change,
      method: input.method,
      notes: input.notes?.trim() ?? '',
      created_by: actorId,
    })
    .select('*')
    .single();
  if (error || !data) throw new AppError(400, 'ORDER_PAYMENT_CREATE_FAILED', 'The payment could not be recorded.');
  return toPayment(data);
}

export async function deleteOrderPayment(
  supabase: SupabaseClient,
  id: string,
  branchId: string,
): Promise<void> {
  /*
   * The payment row is found first so its **parent order** can be resolved — a
   * delete arrives with the payment's own id, which says nothing about the
   * branch. The `order_id` on the row is the bridge.
   */
  const { data: payment, error: lookupError } = await supabase
    .from('order_payments')
    .select('id, order_id')
    .eq('id', id)
    .maybeSingle();
  if (lookupError) throw new AppError(503, 'ORDER_PAYMENT_LOOKUP_FAILED', 'The payment could not be checked.');
  if (!payment) throw new AppError(404, 'ORDER_PAYMENT_NOT_FOUND', 'The payment was not found.');

  await assertOrderOwnedByBranch(supabase, String((payment as Record<string, unknown>).order_id), branchId);
  const { data: orderState, error: orderStateError } = await supabase
    .from('orders').select('status').eq('id', String((payment as Record<string, unknown>).order_id)).eq('branch_id', branchId).maybeSingle();
  if (orderStateError) throw new AppError(503, 'ORDER_LOOKUP_FAILED', 'The order could not be checked.');
  if (orderState?.status === 'Cancelled') throw new AppError(409, 'ORDER_CANCELLED', 'Payments on a cancelled order cannot be changed.');

  const { error } = await supabase.from('order_payments').delete().eq('id', id);
  if (error) throw new AppError(400, 'ORDER_PAYMENT_DELETE_FAILED', 'The payment could not be deleted.');
}
