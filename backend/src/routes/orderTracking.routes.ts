import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { SupabaseRateLimitStore } from '../middleware/supabaseRateLimitStore.js';
import { listOrderPayments } from '../modules/orderPayments/orderPayments.service.js';
import { getOrder } from '../modules/orders/orders.service.js';
import { getBranchBranding } from '../modules/settings/settings.service.js';
import { AppError } from '../shared/errors.js';
import { sendSuccess } from '../shared/apiResponse.js';
import { orderIdPrefixBounds } from './orderTrackingUuidRange.js';
import { publicOrderReceipt } from './publicOrderReceipt.js';

export const orderTrackingRouter = Router();

const lookupSchema = z.object({
  orderIdPrefix: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}$/),
}).strict();

const trackingLimiter = rateLimit({
  windowMs: 15 * 60_000,
  max: 8,
  store: new SupabaseRateLimitStore('order_tracking', 8, 15 * 60_000),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many lookup attempts. Please try again later.' } },
});

/**
 * Public order lookup. This deliberately returns a small customer-facing
 * allowlist rather than the staff order/payment DTOs, which carry production
 * notes and internal actor details.
 */
orderTrackingRouter.post('/', trackingLimiter, async (request, response) => {
  const parsed = lookupSchema.safeParse(request.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_TRACKING_REQUEST', 'Enter the first 8 characters, a dash, then 4 more from your order ID.');
  const supabase = getSupabaseAdminClient();
  if (!supabase) throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Order tracking is temporarily unavailable.');

  const prefix = parsed.data.orderIdPrefix.toLowerCase();
  const bounds = orderIdPrefixBounds(prefix);
  const { data: matches, error: matchError } = await supabase
    .from('orders')
    .select('id, branch_id')
    .gte('id', bounds.lower)
    .lte('id', bounds.upper)
    .limit(2);
  if (matchError) throw new AppError(503, 'TRACKING_LOOKUP_FAILED', 'Order tracking is temporarily unavailable.');
  const match = matches?.[0];
  if (matches?.length !== 1 || !match) {
    throw new AppError(404, 'TRACKING_NOT_FOUND', 'We could not find an order starting with those characters. Check them and try again.');
  }

  let order;
  try {
    order = await getOrder(supabase, String(match.id));
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 404) {
      throw new AppError(404, 'TRACKING_NOT_FOUND', 'We could not find an order starting with those characters. Check them and try again.');
    }
    throw error;
  }

  const payments = await listOrderPayments(supabase, order.id, null);
  const netPaid = payments.reduce((total, payment) => total + payment.amount - (payment.refund?.amount ?? 0), 0);
  const branchId = match.branch_id;
  if (!branchId) throw new AppError(503, 'TRACKING_BRANDING_UNAVAILABLE', 'Order receipt details are temporarily unavailable.');
  const branchBranding = await getBranchBranding(supabase, String(branchId));
  sendSuccess(response, {
    orderId: order.id,
    customerName: order.customer,
    status: order.status,
    createdAt: order.date,
    updatedAt: order.updatedAt,
    dueDate: order.dueDate ?? null,
    lines: order.lineItems.map((line) => ({
      name: line.name,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discount: line.lineDiscount ?? 0,
    })),
    total: order.amount,
    totalPaid: Math.max(0, netPaid),
    balanceDue: order.balanceDue,
    payments: payments.map((payment) => ({
      id: payment.id,
      date: payment.createdAt,
      method: payment.method,
      amount: payment.amount,
      change: payment.change,
      refund: payment.refund ? {
        amount: payment.refund.amount,
        date: payment.refund.createdAt,
        method: payment.refund.method,
      } : null,
    })),
    receipt: publicOrderReceipt(order, payments, branchBranding),
  });
});
