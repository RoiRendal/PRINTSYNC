import { Router, type Request } from 'express';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { archiveOrder, assertCalendarWindow, cancelCustomOrder, createOrder, deleteOrder, getOrder, getOrdersSummary, listOrderCalendar, listOrders, restoreOrder, updateOrder } from '../modules/orders/orders.service.js';
import { ORDER_STATUSES } from '../modules/orders/orderStatuses.js';
import { PRINT_TYPES } from '../modules/orders/printTypes.js';
import { AppError } from '../shared/errors.js';
import { sendSuccess } from '../shared/apiResponse.js';
import { scopeFromRequest, writeBranchFromRequest } from '../shared/branchScope.js';
import { writeAuditLog } from '../services/auditLogService.js';
import { publishDataChange } from '../services/domainEventBus.js';
import { paginationQuerySchema } from '../shared/pagination.js';

export const ordersRouter = Router();

const lineItemSchema = z.object({
  itemId: z.string().uuid().optional(),
  customerSupplied: z.boolean().optional(),
  name: z.string().trim().min(1),
  quantity: z.number().int().positive(),
  designId: z.string().uuid().optional(),
  unitPrice: z.number().min(0).default(0),
  // Defaulted so the service type can require it and a caller that predates
  // per-line discounts keeps working unchanged.
  lineDiscount: z.number().min(0).default(0),
  /*
   * Which apparel printing process the line runs on. Optional and NOT defaulted:
   * a line that is not printed has no process, and "none" is the absence of the
   * field rather than a third value. Validated against the same list the order
   * RPC checks, so an unknown process is a 400 here instead of a constraint
   * violation inside the transaction.
   */
  printType: z.enum(PRINT_TYPES).optional(),
  dtfFrontPrintSize: z.enum(['4x4', '6x8', 'a4', 'a3']).optional(),
  dtfBackPrintSize: z.enum(['6x8', 'a4', 'a3', '12x16']).optional(),
  printSides: z.enum(['front-only', 'front-back']).optional(),
  /*
   * The apparel printing charge for THIS line, in currency.
   *
   * Per line, like the print type above: one job can mix a sublimated jersey and
   * a DTF-printed shirt, and each line carries its own cost. The order's own
   * figure is NOT accepted here — 20261018000300 has the RPC derive it as the sum
   * of these, so the header can never disagree with the lines.
   */
  printingCost: z.number().min(0).optional(),
}).superRefine((line, context) => {
  if (line.customerSupplied && (line.itemId || line.unitPrice !== 0 || line.lineDiscount !== 0 || !line.printType || (line.printingCost ?? 0) <= 0)) {
    context.addIssue({ code: 'custom', path: ['customerSupplied'], message: 'Customer-supplied apparel requires printing, a positive print charge, and zero garment price and discount.' });
  }
  const hasDtfSpecifications = line.dtfFrontPrintSize !== undefined || line.dtfBackPrintSize !== undefined || line.printSides !== undefined;
  if (line.printType === 'dtf') {
    if (!line.dtfFrontPrintSize || !line.printSides || (line.printSides === 'front-back' && !line.dtfBackPrintSize)) {
      context.addIssue({ code: 'custom', path: ['dtfFrontPrintSize'], message: 'DTF orders require a front size, print sides, and a back size when printing both sides.' });
    }
    if (line.printSides === 'front-only' && line.dtfBackPrintSize) {
      context.addIssue({ code: 'custom', path: ['dtfBackPrintSize'], message: 'Choose front + back to set a back print size.' });
    }
  } else if (hasDtfSpecifications) {
    context.addIssue({ code: 'custom', path: ['printType'], message: 'DTF specifications require DTF print type.' });
  }
});
/*
 * ⚠ **NO `.default()` on any field here, and that is load-bearing.**
 *
 * `updateSchema` below is `orderSchema.partial()`, and a Zod `.default()` nested
 * inside `.optional()` STILL FIRES for an absent key — `.partial()` does not strip
 * it. So a status-only `PATCH` used to reach the service as
 * `{ status, notes: '', isCustom: false }`, and two things followed from that.
 * **Both were live, and the second was found only by probing the running API:**
 *
 *   1. advancing a work phase WIPED the order's production notes and forced
 *      `is_custom` to false, because the service writes every key it is handed
 *      (`if (input.notes !== undefined) updates.notes = input.notes`) — and a
 *      fabricated `''` is not `undefined`. The board's arrows send `{ status }`
 *      alone, so every phase move did this.
 *   2. the order phase gate read those fabricated keys as a CONTENT edit, so it
 *      refused the very phase arrows it exists to leave alone.
 *
 * `.optional()` instead. The CREATE path is unaffected because the service already
 * applies these three defaults itself — `input.status ?? 'Pending'`,
 * `input.notes ?? ''`, `input.isCustom ?? false` — which is where a default
 * belongs: one place, and the same place the RPC is called from.
 */
export const orderSchema = z.object({
  customer: z.string().trim().min(1),
  lineItems: z.array(lineItemSchema).min(1),
  amount: z.number().min(0),
  status: z.enum(ORDER_STATUSES).optional(),
  notes: z.string().trim().optional(),
  isCustom: z.boolean().optional(),
  customerId: z.string().uuid().optional(),
  customerPhone: z.string().trim().regex(/^\d{0,11}$/).optional(),
  customerEmail: z.string().trim().email().or(z.literal('')).optional(),
  allowDuplicateCustomer: z.boolean().optional(),
  idempotencyKey: z.string().uuid().optional(),
  /*
   * **Required as of 2026-10-23** — the Boss's rule: an order must name the day
   * it is promised for.
   *
   * A due date is what every other surface on this board is built on. The Orders
   * table's Due Date column, its overdue red, and the calendar view that plots
   * jobs by promise date all read it; an order without one is a job the shop
   * cannot see coming. The till was the only place that could produce such a job,
   * and it was optional there, so 3 of the 99 live orders carry no date.
   *
   * Required on CREATE only. `updateSchema` below is `.partial()`, and that is
   * deliberate: an order written before this rule keeps its NULL and can still be
   * patched — a status move has to work on it — rather than being frozen out of
   * the board for a field it could never have had. The till refuses to save one
   * without a date, so the backlog drains as orders are touched.
   */
  dueDate: z.string().date(),
  /*
   * What the till charged on top of the lines: the VAT rate the job was rung up
   * at (a percentage — 8 for 8%) and the whole-cart discount the cashier typed.
   *
   * Both are stored so an edit can restore them; without them the cart reopened
   * at the shop's default rate and saved a different total over the order. No
   * upper bound on the rate here: the cart's own field has none, and a rate the
   * column cannot hold is a 400 from the RPC rather than a silent clamp.
   */
  vatRate: z.number().min(0).optional(),
  cartDiscount: z.number().min(0).optional(),
  /*
   * No order-level printing charge: since 20261018000300 the figure is DERIVED
   * by the RPC as the sum of the lines' `printingCost`, so accepting one here
   * would be a second source for the same number. A caller that still sends the
   * old field has it stripped rather than honoured — Zod's default object
   * behaviour — which is the right outcome: the lines are the authority.
   */
});
/**
 * The `?branch=` fragment, declared ONCE for this file's five read routes.
 *
 * ### This is the security exception, written down
 *
 * Every write in this file takes its branch from `getCallerBranch`. These reads are
 * the documented exception: a head-office account may ask for another shop, or for
 * both, and `resolveBranchScope` refuses anyone without `canViewAllBranches` with a
 * 403. `scripts/check-branch-source.mjs` scans for exactly this shape, so the
 * declaration below is a **line-scoped `ALLOWED` entry** in that gate — widening the
 * exception is a visible edit to a security gate, which is the whole point of
 * listing it there.
 *
 * ### Why one fragment and not five literals
 *
 * Five copies of `branch: z.string().optional()` would be five entries in the gate
 * and five chances for one route to accept a shape the others reject. One named
 * fragment means the wire is described once; the gate pins the one line that
 * describes it.
 *
 * `z.string()` and not a uuid: `all` is a legal value, and an id that is not a uuid
 * is refused by the database anyway. Refusing a malformed id here would be a second
 * opinion about what a branch id looks like.
 */
const branchQuery = { branch: z.string().optional() };

/** The summary takes nothing but the branch. */
const summaryQuerySchema = z.object(branchQuery);

/** The order's own page takes nothing but the branch. */
const orderDetailQuerySchema = z.object(branchQuery);
function selectedWriteBranch(request: Request): string {
  const parsed = orderDetailQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new AppError(400, 'INVALID_BRANCH_SELECTION', 'The branch selection is invalid.');
  return writeBranchFromRequest(request, parsed.data.branch);
}

/**
 * The dashboard's three scheduling filters, declared once for both views.
 *
 * The list and the calendar are two drawings of one board, so a filter set on one
 * has to mean the same thing on the other — a parameter accepted by one and
 * ignored by the other is the defect this whole shape exists to prevent.
 *
 * Same string rule as `archived`: only the literal token means the filter, so a
 * stray `?due=yesterday` is a 400 rather than a silently ignored parameter. And
 * `due` is the token `today`, never a date the client supplies: "today" is the
 * SHOP's today, resolved server-side from `business_settings.time_zone`.
 */
const scheduleQuery = {
  due: z.literal('today').optional(),
  overdue: z.literal('true').optional(),
  open: z.literal('true').optional(),
};

/**
 * The one contradictory combination, refused on both views: a promise date cannot
 * be both today and in the past.
 *
 * Shared as a predicate rather than written twice, so the sentence a caller reads
 * is the same one whichever view they were on.
 */
const datesAreNotContradictory = (value: { due?: string | undefined; overdue?: string | undefined }) =>
  !(value.due && value.overdue);
const CONTRADICTORY_DATES = { message: 'An order cannot be due both today and before today.' };

/*
 * The list's query string: pagination, plus an optional status.
 *
 * A status, or nothing at all — never the literal `All`. The Workspace's cards
 * deep-link with `?status=In Transit`, and the list drops the parameter when
 * the user picks "All" rather than sending `All`. So an unrecognised value is a 400
 * with a message, not a quiet fall back to the unfiltered list: a filter that stops
 * filtering without saying so leaves the page looking like it worked.
 */
export const listOrdersQuerySchema = paginationQuerySchema.extend({
  ...branchQuery,
  status: z.enum(ORDER_STATUSES).optional(),
  /**
   * Reads the archive instead of the board.
   *
   * A string, not a boolean, because it arrives as a query parameter and
   * `z.coerce.boolean()` would read the literal `"false"` as `true` — every
   * non-empty string is truthy. Only `"true"` means the archive; anything else,
   * including its absence, means the live board.
   */
  archived: z.literal('true').optional(),
  /**
   * Narrows the board to orders with money still owed — the Workspace's
   * "Unpaid orders" card deep-links here. Same string rule as `archived`.
   *
   * The archive is a two-way choice (on the board or in it), and unpaid is a
   * board figure, so the combination is refused rather than silently resolved:
   * a filter that stops filtering without saying so leaves the page looking
   * like it worked.
   */
  unpaid: z.literal('true').optional(),
  ...scheduleQuery,
})
  .refine(({ archived, unpaid }) => !(archived && unpaid), {
    message: 'An unpaid list is a board view and cannot be combined with the archive.',
  })
  /*
   * The date and open filters are board views for the same reason unpaid is: the
   * archive holds finished jobs, and "due today" or "still open" is not a property
   * of a finished job. Refused rather than silently dropped — a filter that stops
   * filtering without saying so leaves the page looking like it worked.
   */
  .refine(({ archived, due, overdue, open }) => !(archived && (due || overdue || open)), {
    message: 'A date or open filter is a board view and cannot be combined with the archive.',
  })
  .refine(datesAreNotContradictory, CONTRADICTORY_DATES);

/**
 * The calendar's query string: a window, an anchor, and the board filters.
 *
 * No `archived`: the calendar draws the board. An archived job is off the board
 * by definition, and a calendar that could show it would need the archive switch
 * beside it — a control this screen does not have and should not grow.
 *
 * It DOES take the dashboard's three scheduling filters (`scheduleQuery`), because
 * the calendar and the list are two drawings of one board: a filter set on one and
 * silently ignored by the other is the defect the Workspace was rebuilt to remove.
 */
export const calendarQuerySchema = z.object({
  ...branchQuery,
  from: z.string().date(),
  to: z.string().date(),
  /**
   * Which column places a job on the grid. Defaulted in the route rather than
   * here, so the schema stays a description of the wire and the default stays a
   * product decision in one visible place.
   */
  anchor: z.enum(['due', 'created']).optional(),
  status: z.enum(ORDER_STATUSES).optional(),
  /** Same string rule as the list's: only the literal `"true"` means unpaid. */
  unpaid: z.literal('true').optional(),
  ...scheduleQuery,
})
  /*
   * The same contradiction the list refuses. Shared predicate and message, so the
   * two views cannot end up explaining the same mistake differently.
   */
  .refine(datesAreNotContradictory, CONTRADICTORY_DATES);

export const updateSchema = orderSchema.omit({ idempotencyKey: true }).partial().extend({
  /**
   * The `updatedAt` the editor loaded, echoed back so the server can refuse a save
   * that would silently overwrite someone else's. Required on purpose: a client
   * that does not send one is buggy and should fail loudly rather than quietly
   * lose its protection against lost updates.
   */
  expectedUpdatedAt: z.string().datetime({ offset: true }),
});

function getSupabase() {
  const supabase = getSupabaseAdminClient();
  if (!supabase) throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  return supabase;
}

function getOrderId(request: { params: Record<string, string | string[] | undefined> }): string {
  const id = request.params.id;
  if (!id || Array.isArray(id)) throw new AppError(400, 'INVALID_ORDER_ID', 'The order id is invalid.');
  return id;
}

ordersRouter.get('/', authenticate, requirePermission('orders.read'), async (request, response) => {
  const parsed = listOrdersQuerySchema.safeParse(request.query);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_ORDER_QUERY', 'The order filters are invalid.');
  }
  const { status, archived, unpaid, due, overdue, open, branch, ...pagination } = parsed.data;
  sendSuccess(
    response,
    await listOrders(getSupabase(), pagination, scopeFromRequest(request, branch).branchId, {
      status,
      archived: archived === 'true',
      unpaid: unpaid === 'true',
      dueToday: due === 'today',
      overdue: overdue === 'true',
      openOnly: open === 'true',
    }),
  );
});

/*
 * Declared before `/:id`, and that ordering is load-bearing. Express matches in
 * registration order, so a `/summary` route placed after the parameterised one is
 * never reached: `/orders/summary` matches `/:id` first and the literal string
 * "summary" is passed to `getOrder` as an order id, which fails as an invalid uuid
 * rather than as a missing route.
 *
 * The gate is `orders.read`, not `analytics.read`. These are order counts, not
 * analytics — and `orders.read` is what staff already hold, so the endpoint is
 * reachable by the people the Workspace is being built for. `analytics.read` would
 * have made the page admin-only again through the back door.
 */
ordersRouter.get('/summary', authenticate, requirePermission('orders.read'), async (request, response) => {
  /*
   * The counts are the caller's branch by default, or the branch they asked for —
   * `?branch=all` gives head office both shops in one payload. The permission check
   * is inside `resolveBranchScope`: a staff account that sends the parameter gets a
   * 403 rather than a quietly narrower answer.
   */
  const parsed = summaryQuerySchema.safeParse(request.query);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_ORDER_QUERY', 'The branch filter is invalid.');
  }
  sendSuccess(response, await getOrdersSummary(getSupabase(), scopeFromRequest(request, parsed.data.branch).branchId));
});

/**
 * The window a calendar view is drawing, as a date range rather than a page.
 *
 * A month grid spans 42 days and a week spans 7, so the window is always small —
 * but it is a *window*, not a page of the newest 20. `from`/`to` are the first and
 * last day of the visible grid (inclusive), which is not the calendar month: a
 * month grid starts on the Sunday before the 1st, and a job due in that leading
 * week is on screen and has to be in the answer.
 *
 * Same ordering trap as `/summary` above: this must be registered before `/:id`,
 * or Express reads "calendar" as an order id.
 *
 * The span is refused rather than truncated. A caller asking for ten years would
 * otherwise get a request that never returns; a 400 naming the limit is a better
 * failure than a timeout.
 */
ordersRouter.get('/calendar', authenticate, requirePermission('orders.read'), async (request, response) => {
  const parsed = calendarQuerySchema.safeParse(request.query);
  if (!parsed.success) {
    throw new AppError(
      400,
      'INVALID_ORDER_QUERY',
      'The calendar needs a "from" and a "to" date, each as YYYY-MM-DD.',
    );
  }
  const { from, to, anchor, status, unpaid, due, overdue, open, branch } = parsed.data;

  // Backwards, or wider than the calendar will read. Both are 400s with a
  // sentence — see `assertCalendarWindow`.
  assertCalendarWindow(from, to);

  sendSuccess(
    response,
    await listOrderCalendar(
      getSupabase(),
      {
        from,
        to,
        anchor: anchor ?? 'due',
        status,
        unpaid: unpaid === 'true',
        dueToday: due === 'today',
        overdue: overdue === 'true',
        openOnly: open === 'true',
      },
      scopeFromRequest(request, branch).branchId,
    ),
  );
});

/**
 * One order by id.
 *
 * `?branch=` matters here more than anywhere else: the Workspace's worklist can
 * show a job from the other shop, and its row opens this route. Without the scope,
 * every such row would 404 from a head-office account — a row that cannot be
 * opened is worse than a row that is not shown. `getOrder` already takes an
 * optional branch, so the combined view simply omits the predicate.
 */
ordersRouter.get('/:id', authenticate, requirePermission('orders.read'), async (request, response) => {
  const parsed = orderDetailQuerySchema.safeParse(request.query);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_ORDER_QUERY', 'The branch filter is invalid.');
  }
  const scope = scopeFromRequest(request, parsed.data.branch);
  sendSuccess(response, await getOrder(getSupabase(), getOrderId(request), scope.branchId ?? undefined));
});
ordersRouter.post('/', authenticate, requirePermission('orders.create'), async (request, response) => {
  const parsed = orderSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) throw new AppError(400, 'INVALID_ORDER_REQUEST', 'The order details are invalid.');
  if (parsed.data.status === 'Cancelled') throw new AppError(400, 'INVALID_ORDER_REQUEST', 'New orders cannot start as cancelled.');
  const supabase = getSupabase();
  const branchId = selectedWriteBranch(request);
  // Customer resolution, order, stock reservation and audit share one transaction.
  const order = await createOrder(supabase, parsed.data, request.auth.user.id, branchId);
  // `create_order_with_items` reserves stock, so the inventory pages are stale too.
  await publishDataChange(branchId, 'orders', 'inventory', 'customers');
  response.status(201).json({ data: order });
});

ordersRouter.patch('/:id', authenticate, requirePermission('orders.update'), async (request, response) => {
  const parsed = updateSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) throw new AppError(400, 'INVALID_ORDER_REQUEST', 'The order details are invalid.');
  const orderId = getOrderId(request);
  const supabase = getSupabase();
  const branchId = selectedWriteBranch(request);
  // The version precondition is not part of the order, so it is kept out of the
  // payload the service writes.
  const { expectedUpdatedAt, ...updates } = parsed.data;
  // A name retyped on an edit resolves the same way it does on create, so an edit
  // that changes the customer links the order to a real record too. An untouched
  // customer is passed straight through.
  const customerFieldsChanged = updates.customer !== undefined || updates.customerId !== undefined ||
    updates.customerPhone !== undefined || updates.customerEmail !== undefined || updates.allowDuplicateCustomer !== undefined;
  if (customerFieldsChanged && updates.lineItems === undefined) {
    throw new AppError(400, 'ORDER_CUSTOMER_REQUIRES_ITEMS', 'Change the customer from the order editor.');
  }
  const order = await updateOrder(
    supabase,
    orderId,
    updates,
    request.auth.user.id,
    expectedUpdatedAt,
    branchId,
  );
  /*
   * Only one of the two update paths has an RPC, and only an RPC can audit
   * atomically. A line-item change goes through `replace_order_with_items`, which
   * writes `order.updated` itself; a status/notes-only change is a plain
   * compare-and-swap, so its audit row is still written here, after the fact.
   *
   * Keeping the two apart matters: auditing both would double the row, and
   * auditing neither would lose it.
   */
  if (updates.lineItems === undefined) {
    await writeAuditLog(supabase, { actorId: request.auth.user.id, action: 'order.updated', entityType: 'order', entityId: order.id, metadata: { status: order.status } });
  }
  // Only a line-item change re-reserves stock (`replace_order_with_items`); a
  // status/notes-only update leaves inventory untouched, so we do not wake the
  // inventory pages for it.
  if (updates.lineItems !== undefined) await publishDataChange(branchId, 'orders', 'inventory', 'customers');
  else await publishDataChange(branchId, 'orders');
  sendSuccess(response, order);
});

ordersRouter.post('/:id/cancel', authenticate, requirePermission('orders.cancel'), async (request, response) => {
  if (!request.auth) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
  const branchId = selectedWriteBranch(request);
  const order = await cancelCustomOrder(
    getSupabase(),
    getOrderId(request),
    request.auth.user.id,
    branchId,
  );
  await publishDataChange(branchId, 'orders', 'inventory', 'payments');
  sendSuccess(response, order);
});

ordersRouter.delete('/:id', authenticate, requirePermission('orders.delete'), async (request, response) => {
  if (!request.auth) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
  const orderId = getOrderId(request);
  // Audited by `delete_order_with_items`, in the same transaction as the delete.
  const branchId = selectedWriteBranch(request);
  await deleteOrder(getSupabase(), orderId, request.auth.user.id, branchId);
  // `delete_order_with_items` releases the reserved stock back to inventory.
  await publishDataChange(branchId, 'orders', 'inventory');
  response.status(204).send();
});

/**
 * Hides a finished job from the board without touching the books.
 *
 * Gated on `orders.delete`, not a new `orders.archive`: archiving is the weaker
 * act, so anyone allowed to erase an order may certainly hide one. Split it out
 * if archive is ever wanted for a role that must not delete.
 *
 * Registered AFTER `GET /:id` and `PUT /:id` so the literal `archive` segment is
 * never mistaken for an order id — the same ordering reason `by-key` has on the
 * payments router.
 *
 * No stock moves and the job still counts in reporting, so `inventory` is
 * deliberately NOT announced: `deleteOrder` releases stock and does, but this does
 * not, and announcing a change that did not happen would wake every stock page for
 * nothing.
 */
ordersRouter.post('/:id/archive', authenticate, requirePermission('orders.delete'), async (request, response) => {
  if (!request.auth) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
  const orderId = getOrderId(request);
  const branchId = selectedWriteBranch(request);
  await archiveOrder(getSupabase(), orderId, branchId);
  await writeAuditLog(getSupabase(), {
    actorId: request.auth.user.id,
    action: 'order.archived',
    entityType: 'order',
    entityId: orderId,
  });
  await publishDataChange(branchId, 'orders');
  response.status(204).send();
});

/**
 * Puts an archived job back on the board.
 *
 * Gated on `orders.delete`, the same key as archive and delete. Restoring is the
 * WEAKEST of the three acts, so anyone who may hide a job may certainly unhide
 * one; a separate key would only have to be granted to the same two roles.
 *
 * No stock moves and the job never stopped counting in reporting, so `inventory`
 * is deliberately not announced — the board only has to pick the row back up.
 */
ordersRouter.post('/:id/restore', authenticate, requirePermission('orders.delete'), async (request, response) => {
  if (!request.auth) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
  const orderId = getOrderId(request);
  const branchId = selectedWriteBranch(request);
  await restoreOrder(getSupabase(), orderId, branchId);
  await writeAuditLog(getSupabase(), {
    actorId: request.auth.user.id,
    action: 'order.restored',
    entityType: 'order',
    entityId: orderId,
  });
  await publishDataChange(branchId, 'orders');
  response.status(204).send();
});
