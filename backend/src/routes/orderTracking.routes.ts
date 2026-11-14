import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { SupabaseRateLimitStore } from '../middleware/supabaseRateLimitStore.js';
import { listOrderPayments } from '../modules/orderPayments/orderPayments.service.js';
import { getOrder } from '../modules/orders/orders.service.js';
import { AppError } from '../shared/errors.js';
import { sendSuccess } from '../shared/apiResponse.js';

export const orderTrackingRouter = Router();

const lookupSchema = z.object({
  orderId: z.string().uuid(),
  phoneLastFour: z.string().regex(/^\d{4}$/),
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
  if (!parsed.success) throw new AppError(400, 'INVALID_TRACKING_REQUEST', 'Enter an order ID and the last four phone digits.');
  const supabase = getSupabaseAdminClient();
  if (!supabase) throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Order tracking is temporarily unavailable.');

  let order;
  try {
    order = await getOrder(supabase, parsed.data.orderId);
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 404) {
      throw new AppError(404, 'TRACKING_NOT_FOUND', 'We could not find an order with those details. Check them and try again.');
    }
    throw error;
  }

  if (!order.customerId) {
    throw new AppError(404, 'TRACKING_NOT_FOUND', 'We could not find an order with those details. Check them and try again.');
  }
  const { data: customer, error: customerError } = await supabase
    .from('customers')
    .select('phone')
    .eq('id', order.customerId)
    .maybeSingle();
  if (customerError) throw new AppError(503, 'TRACKING_LOOKUP_FAILED', 'Order tracking is temporarily unavailable.');
  const phone = String(customer?.phone ?? '');
  if (phone.length < 4 || phone.slice(-4) !== parsed.data.phoneLastFour) {
    throw new AppError(404, 'TRACKING_NOT_FOUND', 'We could not find an order with those details. Check them and try again.');
  }

  const payments = await listOrderPayments(supabase, order.id, null);
  const netPaid = payments.reduce((total, payment) => total + payment.amount - (payment.refund?.amount ?? 0), 0);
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
  });
});
