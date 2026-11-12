import { Router, type Request } from 'express';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { createOrderPayment, deleteOrderPayment, listOrderPayments } from '../modules/orderPayments/orderPayments.service.js';
import { scopeFromRequest, writeBranchFromRequest } from '../shared/branchScope.js';
import { AppError } from '../shared/errors.js';
import { sendSuccess } from '../shared/apiResponse.js';
import { writeAuditLog } from '../services/auditLogService.js';
import { publishDataChange } from '../services/domainEventBus.js';

export const orderPaymentsRouter = Router();
const branchQuerySchema = z.object({ branch: z.string().optional() });
function selectedBranch(request: Request, write = false): string | null {
  const parsed = branchQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new AppError(400, 'INVALID_BRANCH_SELECTION', 'The branch selection is invalid.');
  return write ? writeBranchFromRequest(request, parsed.data.branch) : scopeFromRequest(request, parsed.data.branch).branchId;
}

const paymentSchema = z.object({
  orderId: z.string().uuid(),
  amount: z.number().positive(),
  method: z.enum(['Cash', 'Card', 'Other']),
  notes: z.string().trim().default(''),
  /*
   * The cash handed over, when the client knows it. Not a second ceiling here:
   * the service clamps the applied amount against the order's real outstanding
   * balance, which this schema cannot see. What this does do is reject a tender
   * below the amount, which would describe a payment larger than the money that
   * produced it.
   */
  tendered: z.number().positive().optional(),
});

function getSupabase() {
  const supabase = getSupabaseAdminClient();
  if (!supabase) throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  return supabase;
}

orderPaymentsRouter.get('/:orderId', authenticate, requirePermission('order_payments.read'), async (request, response) => {
  const orderId = request.params.orderId;
  if (!orderId || Array.isArray(orderId)) throw new AppError(400, 'INVALID_ORDER_ID', 'The order id is invalid.');
  // Branch-scoped through the parent order: an id from the other branch is
  // refused rather than answered with an empty list.
  sendSuccess(response, await listOrderPayments(getSupabase(), orderId, selectedBranch(request)));
});

orderPaymentsRouter.post('/', authenticate, requirePermission('order_payments.create'), async (request, response) => {
  const parsed = paymentSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) throw new AppError(400, 'INVALID_PAYMENT_REQUEST', 'The payment details are invalid.');
  const branchId = selectedBranch(request, true)!;
  const payment = await createOrderPayment(getSupabase(), parsed.data, request.auth.user.id, branchId);
  await writeAuditLog(getSupabase(), {
    actorId: request.auth.user.id,
    action: 'order_payment.created',
    entityType: 'order_payment',
    entityId: payment.id,
    // The change rides along because it is the one figure the row no longer
    // carries: `payment.amount` is the applied total, so without this the audit
    // trail could not tell a ₱2,300 payment from a ₱2,500 tender with ₱200 back.
    metadata: { orderId: payment.orderId, amount: payment.amount, change: payment.change },
  });
  // Recording a payment changes the order's balance due, so both domains move —
  // and the announcement carries the branch, so only the branch that owns the
  // order is told to refetch.
  await publishDataChange(branchId, 'orders', 'payments');
  response.status(201).json({ data: payment });
});

/**
 * Gated on `order_payments.delete`, not `order_payments.create`.
 *
 * Deleting a payment moves the order's balance due, so it is a bookkeeping
 * correction rather than a checkout action. While this checked `.create`, every
 * staff member who could take a payment could also erase one — there was no way
 * to grant one without the other. `payments.void` has always worked this way.
 *
 * Requires `20260921000300_order_payments_delete_permission.sql` to be applied
 * first: without the grant, this 403s for everyone including admins.
 */
orderPaymentsRouter.delete('/:id', authenticate, requirePermission('order_payments.delete'), async (request, response) => {
  if (!request.auth) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
  const id = request.params.id;
  if (!id || Array.isArray(id)) throw new AppError(400, 'INVALID_PAYMENT_ID', 'The payment id is invalid.');
  const branchId = selectedBranch(request, true)!;
  await deleteOrderPayment(getSupabase(), id, branchId);
  await writeAuditLog(getSupabase(), { actorId: request.auth.user.id, action: 'order_payment.deleted', entityType: 'order_payment', entityId: id });
  // Removing a payment also moves the order's balance due.
  await publishDataChange(branchId, 'orders', 'payments');
  response.status(204).send();
});
