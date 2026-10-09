import { Router } from 'express';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { archiveTransaction, createTransaction, deleteTransaction, findTransactionByIdempotencyKey, getTransaction, listTransactions, restoreTransaction, voidTransaction } from '../modules/payments/payments.service.js';
import { resolveCustomerForSale } from '../modules/customers/customers.service.js';
import { AppError } from '../shared/errors.js';
import { sendSuccess } from '../shared/apiResponse.js';
import { getCallerBranch } from '../shared/branchContext.js';
import { publishDataChange } from '../services/domainEventBus.js';
import { writeAuditLog } from '../services/auditLogService.js';
import { parsePaginationQuery } from '../shared/pagination.js';

export const paymentsRouter = Router();

const paymentMethods = ['Cash', 'Card', 'Custom Order'] as const;
const itemSchema = z.object({
  itemId: z.string().uuid().optional(),
  name: z.string().trim().min(1),
  quantity: z.number().int().positive(),
  unitPrice: z.number().min(0),
  // The RPC enforces the real rule (a line cannot be discounted below zero);
  // this only rejects a nonsensical value before it reaches the database.
  lineDiscount: z.number().min(0).optional(),
});
const transactionSchema = z.object({
  items: z.array(itemSchema).min(1),
  subtotal: z.number().min(0),
  discount: z.number().min(0).default(0),
  tax: z.number().min(0).default(0),
  total: z.number().min(0),
  paymentMethod: z.enum(paymentMethods),
  paymentAmount: z.number().positive(),
  // Money safety: the client generates this once per checkout attempt and reuses
  // it for every retry of that attempt. The RPC replays the existing transaction
  // instead of inserting a second one, so a double-click or a retry after a
  // dropped response can never charge twice. Required on purpose — a client that
  // does not send one is buggy and should fail loudly rather than silently lose
  // its protection.
  idempotencyKey: z.string().uuid(),
  // Optional on purpose: a walk-in sale is anonymous. Unlike a custom order,
  // where the order RPC refuses a blank customer, a retail sale may carry none.
  customer: z.string().trim().max(160).optional(),
  customerId: z.string().uuid().optional(),
});

function getSupabase() {
  const supabase = getSupabaseAdminClient();
  if (!supabase) throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  return supabase;
}

function getTransactionId(request: { params: Record<string, string | string[] | undefined> }): string {
  const id = request.params.id;
  if (!id || Array.isArray(id)) throw new AppError(400, 'INVALID_TRANSACTION_ID', 'The transaction id is invalid.');
  return id;
}

/**
 * The till history, or the archive of it.
 *
 * `?archived=true` reads the archive — the same list with the opposite predicate,
 * not a second endpoint, because a receipt is in exactly one of the two. It is
 * `payments.read` either way: reading what was archived is not a stronger act than
 * reading what is live.
 */
paymentsRouter.get('/transactions', authenticate, requirePermission('payments.read'), async (request, response) => {
  const archived = request.query.archived === 'true';
  sendSuccess(response, await listTransactions(getSupabase(), parsePaginationQuery(request.query), getCallerBranch(request), archived));
});

const idempotencyKeySchema = z.string().uuid();

/**
 * Checkout reconciliation: "did the sale I just attempted actually commit?"
 *
 * Registered before `/transactions/:id` so the literal `by-key` segment can
 * never be mistaken for a transaction id.
 *
 * Answers `200` with `data: null` when nothing carries the key, rather than a
 * `404`. "No sale was written" is the *expected* outcome for most calls here —
 * a checkout failed and nothing landed — so making the client parse an error
 * envelope to learn the ordinary answer would be the wrong shape. A `404` is
 * reserved for a lookup that could not be performed at all.
 */
paymentsRouter.get('/transactions/by-key/:key', authenticate, requirePermission('payments.read'), async (request, response) => {
  const rawKey = request.params.key;
  const parsedKey = idempotencyKeySchema.safeParse(Array.isArray(rawKey) ? rawKey[0] : rawKey);
  if (!parsedKey.success) throw new AppError(400, 'INVALID_IDEMPOTENCY_KEY', 'The checkout reference is invalid.');
  sendSuccess(response, await findTransactionByIdempotencyKey(getSupabase(), parsedKey.data, getCallerBranch(request)));
});

paymentsRouter.get('/transactions/:id', authenticate, requirePermission('payments.read'), async (request, response) => {
  sendSuccess(response, await getTransaction(getSupabase(), getTransactionId(request), getCallerBranch(request)));
});

paymentsRouter.post('/transactions', authenticate, requirePermission('payments.create'), async (request, response) => {
  const parsed = transactionSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) throw new AppError(400, 'INVALID_TRANSACTION_REQUEST', 'The transaction details are invalid.');
  const supabase = getSupabase();
  const branchId = getCallerBranch(request);
  /*
   * A retail sale may carry a name the cashier typed instead of picking from the
   * list, and that person should become a real customer. The cashier cannot
   * create one — staff hold `customers.read` but not `customers.manage` — so the
   * row is resolved here, by the server, and the sale is linked to it. An
   * existing customer of the same name is reused; a walk-in with no name stays
   * anonymous and resolves to nothing.
   */
  const customer = await resolveCustomerForSale(supabase, branchId, parsed.data);
  // `transaction.created` is audited by `create_transaction_with_payment`, inside
  // the same transaction as the sale, its stock deduction and its payment row. A
  // replayed idempotency key writes no second row, because no second sale exists.
  const transaction = await createTransaction(supabase, { ...parsed.data, customerId: customer?.customerId }, request.auth.user.id, branchId);
  // A retail sale writes a payment *and* decrements stock in one RPC.
  publishDataChange(branchId, 'payments', 'inventory');
  /*
   * Audited and announced like a customer created by hand — but best-effort and
   * only after the sale has committed. A failed audit write must never turn a
   * completed sale into an error response; `writeAuditLog` logs its own failure,
   * so the catch only stops it propagating.
   */
  if (customer?.created) {
    await writeAuditLog(supabase, {
      actorId: request.auth.user.id,
      action: 'customer.created',
      entityType: 'customer',
      entityId: customer.customerId,
      metadata: { name: parsed.data.customer, source: 'sale' },
    }).catch(() => {});
    publishDataChange(branchId, 'customers');
  }
  response.status(201).json({ data: transaction });
});

paymentsRouter.post('/transactions/:id/void', authenticate, requirePermission('payments.void'), async (request, response) => {
  if (!request.auth) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
  const transactionId = getTransactionId(request);
  // `transaction.voided` is audited by `void_transaction`, in the same transaction
  // as the reversal of the sale, its stock and its payment.
  const transaction = await voidTransaction(getSupabase(), transactionId, request.auth.user.id, getCallerBranch(request));
  // Voiding restores the deducted stock and voids the payment.
  publishDataChange(getCallerBranch(request), 'payments', 'inventory');
  sendSuccess(response, transaction);
});

/**
 * Permanently removes a sale from the branch's history.
 *
 * Gated on `payments.delete`, not `payments.void`: erasing a receipt is a
 * bookkeeping act rather than a checkout one, and the two have to be grantable
 * separately — the split `order_payments.delete` exists for. Nothing is escalated
 * by the service reversing a live sale on the way out, because every account that
 * holds `payments.delete` also holds `payments.void`.
 *
 * The service voids a sale that is still `completed` before removing it, so the
 * stock it consumed goes back and the reversal is recorded. That is why this
 * route announces **both** domains: deleting a live receipt moves inventory, while
 * deleting one that was already voided does not — and announcing `inventory` for
 * a move that did not happen costs a refetch, whereas missing it leaves the stock
 * ledger stale.
 *
 * This is the one payment action that writes its own audit row. The sale and the
 * void audit from inside their RPCs, but a table delete has no RPC to do that,
 * and the audit log is the only record that a hard delete happened — there is no
 * soft delete anywhere in this schema.
 *
 * Requires `20261007000100_payments_delete_permission.sql` to be applied first:
 * without the grant this 403s for everyone, owner included.
 */
paymentsRouter.delete('/transactions/:id', authenticate, requirePermission('payments.delete'), async (request, response) => {
  if (!request.auth) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
  const transactionId = getTransactionId(request);
  const branchId = getCallerBranch(request);
  await deleteTransaction(getSupabase(), transactionId, request.auth.user.id, branchId);
  await writeAuditLog(getSupabase(), {
    actorId: request.auth.user.id,
    action: 'transaction.deleted',
    entityType: 'sales_transaction',
    entityId: transactionId,
  });
  publishDataChange(branchId, 'payments', 'inventory');
  response.status(204).send();
});

/**
 * Hides a receipt from the till history without touching the books.
 *
 * Gated on `payments.delete` rather than a new `payments.archive`: archiving is
 * the weaker act, so anyone allowed to erase a receipt may certainly hide one, and
 * a second key would only have to be granted to the same two roles. Split it out
 * if archive is ever wanted for a role that must not delete.
 *
 * Nothing about stock or revenue moves, so only `payments` is announced — the list
 * has to drop the row, and that is all. `inventory` is deliberately NOT included:
 * announcing a stock change that did not happen would make every till refetch its
 * catalogue for nothing.
 */
paymentsRouter.post('/transactions/:id/archive', authenticate, requirePermission('payments.delete'), async (request, response) => {
  if (!request.auth) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
  const transactionId = getTransactionId(request);
  const branchId = getCallerBranch(request);
  await archiveTransaction(getSupabase(), transactionId, branchId);
  await writeAuditLog(getSupabase(), {
    actorId: request.auth.user.id,
    action: 'transaction.archived',
    entityType: 'sales_transaction',
    entityId: transactionId,
  });
  publishDataChange(branchId, 'payments');
  response.status(204).send();
});

/**
 * Puts an archived receipt back in the till history.
 *
 * Gated on `payments.delete`, the same key as archive and delete. Restoring is the
 * WEAKEST of the three acts, so anyone who may hide a receipt may certainly
 * unhide one; a separate key would only have to be granted to the same two roles.
 *
 * Nothing about stock or revenue moves — archiving never touched them — so only
 * `payments` is announced: the history has to pick the row back up, and that is all.
 */
paymentsRouter.post('/transactions/:id/restore', authenticate, requirePermission('payments.delete'), async (request, response) => {
  if (!request.auth) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
  const transactionId = getTransactionId(request);
  const branchId = getCallerBranch(request);
  await restoreTransaction(getSupabase(), transactionId, branchId);
  await writeAuditLog(getSupabase(), {
    actorId: request.auth.user.id,
    action: 'transaction.restored',
    entityType: 'sales_transaction',
    entityId: transactionId,
  });
  publishDataChange(branchId, 'payments');
  response.status(204).send();
});
