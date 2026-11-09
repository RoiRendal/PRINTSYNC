import { Router } from 'express';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import {
  countOrdersForCustomer,
  createCustomer,
  deleteCustomer,
  getCustomer,
  listCustomers,
  updateCustomer,
} from '../modules/customers/customers.service.js';
import { AppError } from '../shared/errors.js';
import { sendSuccess } from '../shared/apiResponse.js';
import { getCallerBranch } from '../shared/branchContext.js';
import { writeAuditLog } from '../services/auditLogService.js';
import { publishDataChange } from '../services/domainEventBus.js';
import { parsePaginationQuery } from '../shared/pagination.js';

export const customersRouter = Router();

const customerSchema = z.object({
  name: z.string().trim().min(1),
  phone: z.string().trim().regex(/^\d{0,11}$/).default(''),
  email: z.string().trim().email().or(z.literal('')).default(''),
  notes: z.string().trim().default(''),
});

function getSupabase() {
  const supabase = getSupabaseAdminClient();
  if (!supabase) throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  return supabase;
}

function getCustomerId(request: { params: Record<string, string | string[] | undefined> }): string {
  const id = request.params.id;
  if (!id || Array.isArray(id)) throw new AppError(400, 'INVALID_CUSTOMER_ID', 'The customer id is invalid.');
  return id;
}

customersRouter.get('/', authenticate, requirePermission('customers.read'), async (request, response) => {
  sendSuccess(response, await listCustomers(getSupabase(), parsePaginationQuery(request.query), getCallerBranch(request)));
});

/*
 * Registered ahead of `/:id`, mirroring the `/transactions/by-key/:key` rule from
 * the checkout reconciliation work: a route with a literal segment is kept clear
 * of its parameterised sibling so a later change to `/:id` cannot swallow it.
 *
 * Gated on `customers.read` rather than `customers.manage` — it reports a count
 * the orders list already exposes, and the delete dialog is the only caller.
 */
customersRouter.get('/:id/order-count', authenticate, requirePermission('customers.read'), async (request, response) => {
  const orderCount = await countOrdersForCustomer(getSupabase(), getCustomerId(request), getCallerBranch(request));
  sendSuccess(response, { orderCount });
});

customersRouter.get('/:id', authenticate, requirePermission('customers.read'), async (request, response) => {
  sendSuccess(response, await getCustomer(getSupabase(), getCustomerId(request), getCallerBranch(request)));
});

customersRouter.post('/', authenticate, requirePermission('customers.manage'), async (request, response) => {
  const parsed = customerSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) throw new AppError(400, 'INVALID_CUSTOMER_REQUEST', 'The customer details are invalid.');
  const customer = await createCustomer(getSupabase(), getCallerBranch(request), parsed.data);
  await writeAuditLog(getSupabase(), { actorId: request.auth.user.id, action: 'customer.created', entityType: 'customer', entityId: customer.id, metadata: { name: customer.name } });
  await publishDataChange(getCallerBranch(request), 'customers');
  response.status(201).json({ data: customer });
});

customersRouter.patch('/:id', authenticate, requirePermission('customers.manage'), async (request, response) => {
  const parsed = customerSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) throw new AppError(400, 'INVALID_CUSTOMER_REQUEST', 'The customer details are invalid.');
  const customer = await updateCustomer(getSupabase(), getCustomerId(request), getCallerBranch(request), parsed.data);
  await writeAuditLog(getSupabase(), { actorId: request.auth.user.id, action: 'customer.updated', entityType: 'customer', entityId: customer.id, metadata: { name: customer.name } });
  await publishDataChange(getCallerBranch(request), 'customers');
  sendSuccess(response, customer);
});

customersRouter.delete('/:id', authenticate, requirePermission('customers.manage'), async (request, response) => {
  if (!request.auth) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
  const customerId = getCustomerId(request);
  await deleteCustomer(getSupabase(), customerId, getCallerBranch(request));
  await writeAuditLog(getSupabase(), { actorId: request.auth.user.id, action: 'customer.deleted', entityType: 'customer', entityId: customerId });
  await publishDataChange(getCallerBranch(request), 'customers');
  response.status(204).send();
});
