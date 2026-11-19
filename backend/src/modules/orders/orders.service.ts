import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  OrderCalendar,
  OrderCalendarAnchor,
  OrderCalendarEvent,
  OrderConflictDetails,
  OrdersSummary,
  OrderStatusCount,
  PaginationParams,
  PaginatedResponse,
  PrintType,
  DtfFrontPrintSize,
  DtfBackPrintSize,
  PrintSides,
} from '@printsync/shared-types';
import { AppError } from '../../shared/errors.js';
import { databaseFailureMessage } from '../../shared/databaseErrors.js';
import { loadInChunks } from '../../shared/chunkedQuery.js';
import { logger } from '../../shared/logger.js';
import { calculateRange, createPaginatedResponse, fetchAllPages } from '../../shared/pagination.js';
import { getShopTimeZone, shopDayEnd, shopDayStart, shopToday, toShopDateKey, type ShopDayWindow } from '../../shared/shopClock.js';
import { balanceFromTotals, sumPaymentsByOrder } from '../../shared/orderTotals.js';
import { auditRpcArguments } from '../../shared/requestContext.js';
import { ORDER_STATUSES } from './orderStatuses.js';

/**
 * The structured context the RPC attaches when a save loses a race with another
 * editor. Lives in `@printsync/shared-types` so the API that raises it and the UI
 * that explains it share one definition; re-exported to keep this module's own
 * surface unchanged.
 */
export type { OrderConflictDetails };

// `OrderStatus` is the contract's, not this module's: it was declared a second time
// here, and a second declaration is a second copy to drift. It comes from
// `./orderStatuses` — the module that owns the runtime list and proves the list and
// the contract are the same set — so the type the service returns and the values the
// route validates against cannot disagree.
import type { OrderStatus } from './orderStatuses.js';
export type { OrderStatus };

// Re-exported for the same reason: the Workspace summary is a published shape, and
// naming the type on the service's own surface is what keeps the contract and the
// implementation from drifting apart.
export type { OrdersSummary, OrderStatusCount };

export interface OrderLineItem {
  itemId?: string | undefined;
  customerSupplied?: boolean | undefined;
  name: string;
  quantity: number;
  designId?: string | undefined;
  designName?: string | undefined;
  /** The rate charged for this line — not necessarily the catalogue price. */
  unitPrice: number;
  /**
   * Discount applied to this line alone, in currency. Optional to match the
   * contract: the RPC defaults it to 0, and a caller that predates per-line
   * discounts is still correct. The read mapper always emits it, so on a
   * response it is present — the optionality describes the wire, not the row.
   */
  lineDiscount?: number | undefined;
  /**
   * Which apparel printing process this line runs on. Optional to match the
   * contract: a line that is not printed (plain stock, a legacy order) carries
   * none, and the read mapper emits it only when the row names one.
   */
  printType?: PrintType | undefined;
  dtfFrontPrintSize?: DtfFrontPrintSize | undefined;
  dtfBackPrintSize?: DtfBackPrintSize | undefined;
  printSides?: PrintSides | undefined;
  /**
   * The apparel printing charge for this line, in currency. Optional to match the
   * contract: the RPC defaults it to 0, and a caller that predates per-line
   * charges is still correct. The read mapper always emits it, so on a response it
   * is present — the optionality describes the wire, not the row.
   */
  printingCost?: number | undefined;
}

export interface OrderRecord {
  id: string;
  branchId: string;
  customer: string;
  customerId?: string | undefined;
  dueDate?: string | undefined;
  item: string;
  lineItems: OrderLineItem[];
  quantity: number;
  status: OrderStatus;
  date: string;
  /**
   * The row's `updated_at`, handed to the client so its next save can name the
   * version it was working from. Passed back verbatim — it is a version token,
   * not a date to be parsed and re-formatted, and rounding it to milliseconds
   * would make every save look like a conflict.
   */
  updatedAt: string;
  amount: number;
  totalPaid: number;
  balanceDue: number;
  designId?: string | undefined;
  notes: string;
  isCustom: boolean;
  /**
   * The apparel printing charge the order carries, in currency. Optional to
   * match the contract: the column defaults to 0, so an order written before
   * the field existed reads as "no printing charge". The read mapper emits it
   * whenever the row carries one.
   *
   * READ-ONLY from a caller's perspective as of 20261018000300: the figure is
   * derived by the RPC as the sum of the lines' charges, so there is nothing here
   * for a client to send and nothing for the service to forward. An edit that
   * changes a line's charge therefore cannot leave the order's total behind it.
   */
  printingCost?: number | undefined;
  /**
   * The VAT rate this job was rung up at, as a percentage, and the whole-cart
   * discount the cashier typed on top of the lines' own.
   *
   * Both are NULLABLE on the row and absent from the wire when null: an order
   * written before the till recorded them genuinely does not know, and the cart
   * must then keep the shop's default rate rather than be handed a fabricated
   * one. The cart restores them on reopen — without them an edit re-prices the
   * job at the default rate, which is the defect 20261023000100 closes.
   */
  vatRate?: number | undefined;
  cartDiscount?: number | undefined;
}

export interface OrderInput {
  customer: string;
  lineItems: OrderLineItem[];
  amount: number;
  status?: OrderStatus | undefined;
  notes?: string | undefined;
  isCustom?: boolean | undefined;
  customerId?: string | undefined;
  customerPhone?: string | undefined;
  customerEmail?: string | undefined;
  allowDuplicateCustomer?: boolean | undefined;
  idempotencyKey?: string | undefined;
  dueDate?: string | undefined;
  vatRate?: number | undefined;
  cartDiscount?: number | undefined;
}

export interface OrderUpdateInput {
  customer?: string | undefined;
  lineItems?: OrderLineItem[] | undefined;
  amount?: number | undefined;
  status?: OrderStatus | undefined;
  notes?: string | undefined;
  isCustom?: boolean | undefined;
  customerId?: string | undefined;
  customerPhone?: string | undefined;
  customerEmail?: string | undefined;
  allowDuplicateCustomer?: boolean | undefined;
  dueDate?: string | undefined;
  vatRate?: number | undefined;
  cartDiscount?: number | undefined;
}

const orderSelect = 'id, branch_id, customer, customer_id, due_date, status, amount, printing_cost, vat_rate, cart_discount, notes, is_custom, created_at, updated_at';

function toRecord(
  row: Record<string, unknown>,
  items: OrderLineItem[],
  totalPaid: number,
  timeZone: string,
): OrderRecord {
  return {
    id: String(row.id),
    branchId: String(row.branch_id),
    customer: String(row.customer),
    customerId: row.customer_id ? String(row.customer_id) : undefined,
    dueDate: row.due_date ? String(row.due_date) : undefined,
    item: items.map((item) => item.name).join(', '),
    lineItems: items,
    quantity: items.reduce((total, item) => total + item.quantity, 0),
    status: String(row.status) as OrderStatus,
    // The shop's calendar day, not the UTC one. Slicing the UTC ISO string put
    // every order taken before 08:00 local on the previous day.
    date: toShopDateKey(String(row.created_at), timeZone),
    updatedAt: String(row.updated_at),
    amount: Number(row.amount),
    totalPaid,
    // The same rule the payment ceiling applies before writing a row — see
    // `shared/orderTotals.ts`. Deliberately not written out again here: two
    // copies of one money rule is exactly how the screen and the ceiling would
    // come to disagree.
    balanceDue: String(row.status) === 'Cancelled' ? 0 : balanceFromTotals(Number(row.amount), totalPaid),
    designId: items.find((item) => item.designId)?.designId,
    notes: String(row.notes ?? ''),
    isCustom: Boolean(row.is_custom),
    // The column is `not null default 0`, so this is always a figure on a row
    // read back through this mapper; the optional spelling on the interface is
    // the wire's, for a response from an API that predates the column.
    printingCost: Number(row.printing_cost ?? 0),
    // Null means the order was rung up before the till recorded it, and the
    // cart must then fall back to the shop's own rate. Not `?? 0`: a stored 0%
    // is a real rate (VAT switched off), and the two must not read alike.
    vatRate: row.vat_rate === null || row.vat_rate === undefined ? undefined : Number(row.vat_rate),
    cartDiscount: row.cart_discount === null || row.cart_discount === undefined ? undefined : Number(row.cart_discount),
  };
}

async function loadItems(supabase: SupabaseClient, orderBranches: Map<string, string>): Promise<Map<string, OrderLineItem[]>> {
  const result = new Map<string, OrderLineItem[]>();
  const orderIds = [...orderBranches.keys()];
  if (orderIds.length === 0) return result;
  const rows = await loadInChunks(orderIds, async (chunk) => {
    const { data, error } = await supabase
      .from('order_items')
      .select('order_id, inventory_item_id, customer_supplied, design_id, design:designs!order_items_design_id_fkey(name, branch_id), name, quantity, unit_price, line_discount, print_type, printing_cost, dtf_front_print_size, dtf_back_print_size, print_sides')
      .in('order_id', chunk)
      .order('id');
    if (error) {
      throw new AppError(
        503,
        'ORDER_ITEMS_LOOKUP_FAILED',
        "We couldn't read the items on these orders. Please try again. If it keeps happening, contact your administrator.",
      );
    }
    return data;
  });
  for (const row of rows) {
    const orderId = String(row.order_id);
    const items = result.get(orderId) ?? [];
    // This query uses the service client, so scope the related name to its order's branch.
    const design = row.design as unknown as { name: string; branch_id: string } | null;
    items.push({
      itemId: row.inventory_item_id ? String(row.inventory_item_id) : undefined,
      customerSupplied: Boolean(row.customer_supplied),
      designId: row.design_id ? String(row.design_id) : undefined,
      designName: design?.branch_id === orderBranches.get(orderId) ? design?.name : undefined,
      name: String(row.name).replace(/^Customer supplied: /, ''),
      quantity: Number(row.quantity),
      unitPrice: Number(row.unit_price),
      lineDiscount: Number(row.line_discount ?? 0),
      // Absent on a line that is not printed — the column is nullable with no
      // default, and a legacy line predates it entirely.
      printType: row.print_type ? (String(row.print_type) as PrintType) : undefined,
      dtfFrontPrintSize: row.dtf_front_print_size ? (String(row.dtf_front_print_size) as DtfFrontPrintSize) : undefined,
      dtfBackPrintSize: row.dtf_back_print_size ? (String(row.dtf_back_print_size) as DtfBackPrintSize) : undefined,
      printSides: row.print_sides ? (String(row.print_sides) as PrintSides) : undefined,
      // The line's own printing charge. The column is `not null default 0`, so a
      // row read back through this mapper always carries a figure.
      printingCost: Number(row.printing_cost ?? 0),
    });
    result.set(orderId, items);
  }
  return result;
}

/**
 * `totalPaid` is summed by the shared rule in `shared/orderTotals.ts` — the same
 * one the payment ceiling applies before it writes a row. This file used to hold
 * its own copy of the sum, which is why the ceiling and the screen could have
 * disagreed about what an order owes. See that module for why the arithmetic is
 * shared while the queries are not.
 */

/**
 * The one place rows become `OrderRecord`s, so the shop's time zone is resolved
 * once per call rather than threaded through every caller. `getShopTimeZone` is
 * cached per branch, so this is not a settings query per order.
 *
 * `branchId` decides which branch's calendar day an order's date is rendered in.
 * It is optional in Phase 1 — reads are not yet branch-scoped, so passing the
 * caller's branch would label a mixed set of rows with one branch's zone. Phase 3
 * scopes the reads and makes this required. `getOrdersSummary` below is the one
 * caller that must pass it now, because it is reachable from a branch's own
 * Workspace and its `lowStock` count is already branch-specific.
 */
async function mapOrders(
  supabase: SupabaseClient,
  rows: Record<string, unknown>[],
  branchId?: string,
): Promise<OrderRecord[]> {
  const ids = rows.map((row) => String(row.id));
  const [itemMap, paymentMap, timeZone] = await Promise.all([
    loadItems(supabase, new Map(rows.map((row) => [String(row.id), String(row.branch_id)]))),
    sumPaymentsByOrder(supabase, ids),
    getShopTimeZone(supabase, branchId),
  ]);
  return rows.map((row) =>
    toRecord(row, itemMap.get(String(row.id)) ?? [], paymentMap.get(String(row.id)) ?? 0, timeZone),
  );
}

/**
 * The Workspace's counts: how much work is waiting, over the whole table.
 *
 * This replaces a computation the Dashboard used to do in the browser from page 1
 * of a 20-row list, which is why "Active Orders" under-reported and why the
 * headline number disagreed with the table printed directly beneath it.
 *
 * **It fails loudly, and there is deliberately no fallback.** `analytics.service.ts`
 * carries the long version of why: a fallback there re-aggregated the same numbers
 * from four table reads, so a function that had raised on every call for months was
 * indistinguishable from a working one at every vantage point a person has. The two
 * paths also disagreed, so which figure you saw depended on whether an error nobody
 * was told about had happened. For a count an operator uses to decide what to do
 * next, a number quietly produced by a second implementation is worse than no
 * number. So: 503, the RPC's own message in the log, one source of truth.
 *
 * The current in-browser aggregation is not kept as a fallback. It is deleted in
 * the phase that rebuilds the page — that is part of the work, not a cleanup.
 *
 * `get_orders_summary` takes `p_branch_id` as of migration 20261002000500. A
 * concrete id scopes the result to that branch; `null` means the combined view
 * and reaches this service only after `scopeFromRequest` has authorized the
 * caller's `canViewAllBranches` permission. The parameter was accepted-and-ignored
 * while the RPC had no parameters at all; now it is the one the RPC reads.
 *
 * `totalStock` and `totalValue` joined the payload in migration 20261003000100,
 * when the Inventory page's two totals moved to the Workspace. They are summed in
 * the database for the same reason the order counts are: the page used to derive
 * them from page 1 of a 20-row list and under-report.
 *
 * The day-scoped figures and the worklist joined in 20261024000100, when the page
 * was rebuilt around three questions instead of a census. They are computed here
 * rather than in the browser for the reason above — and because "today" has to be
 * the **shop's** today: `business_settings.time_zone` is read inside the RPC, which
 * is the only place that can be trusted to know it. A `new Date()` in the page would
 * make the definition of "due today" depend on whichever tablet happened to be on
 * the counter.
 */
export async function getOrdersSummary(
  supabase: SupabaseClient,
  branchId: string | null,
): Promise<OrdersSummary> {
  const { data, error } = await supabase.rpc('get_orders_summary', { p_branch_id: branchId });

  if (error || !data) {
    logger.error('Orders summary RPC failed', { error: error?.message });
    throw new AppError(503, 'ORDERS_SUMMARY_FAILED', 'Order counts could not be generated.');
  }

  const raw = data as {
    total: number;
    open: number;
    byStatus: Array<{ status: string; count: number }> | null;
    lowStock: number;
    totalStock: number;
    totalValue: number;
    unpaidCount: number;
    totalReceivable: number;
    intake14: Array<{ date: string; count: number }> | null;
    /*
     * Optional on the type, not just nullable: a database older than migration
     * 20261024000100 has none of these keys, and the page must still render —
     * "no worklist yet" rather than a crash. That is the same rule `intake14`
     * follows, and the reason every one of them is defaulted below.
     */
    dueToday?: number;
    overdue?: number;
    collectedToday?: number;
    worklist?: Array<{
      id: string;
      customer: string;
      status: string;
      dueDate: string | null;
      amount: number;
      paid: number;
      isCustom: boolean;
      branchName?: string | null;
    }> | null;
    lowStockItems?: Array<{
      id: string;
      name: string;
      stock: number;
      reorderLevel: number;
      branchName?: string | null;
    }> | null;
    asOf?: string | null;
  };

  // The SQL summary function predates cancellations. Keep cancelled orders in
  // `byStatus` and total history, but remove them from active work and balances.
  let cancelledQuery = supabase.from('orders').select('id, amount, due_date').eq('status', 'Cancelled').is('archived_at', null);
  if (branchId) cancelledQuery = cancelledQuery.eq('branch_id', branchId);
  const cancelledOrders = await fetchAllPages(async (start, end) => {
    const { data: rows, error: cancelledError } = await cancelledQuery.order('id', { ascending: true }).range(start, end);
    if (cancelledError) throw new AppError(503, 'ORDERS_LOOKUP_FAILED', 'Cancelled orders could not be summarized.');
    return rows ?? [];
  });

  const timeZone = await getShopTimeZone(supabase, branchId ?? undefined);
  const today = shopToday(timeZone);
  const cancelled = cancelledOrders;
  const cancelledPayments = await loadInChunks(cancelled.map((row) => String(row.id)), async (chunk) => {
    const { data: rows, error: paymentsError } = await supabase
      .from('order_payments').select('order_id, amount').in('order_id', chunk);
    if (paymentsError) throw new AppError(503, 'ORDER_PAYMENTS_LOOKUP_FAILED', 'Cancelled order payments could not be summarized.');
    return rows ?? [];
  });
  const cancelledPaid = new Map<string, number>();
  for (const payment of cancelledPayments ?? []) {
    const id = String(payment.order_id);
    cancelledPaid.set(id, (cancelledPaid.get(id) ?? 0) + Number(payment.amount));
  }
  const cancelledBalances = cancelled.map((row) => Math.max(0, Number(row.amount) - (cancelledPaid.get(String(row.id)) ?? 0)));
  const cancelledReceivable = cancelledBalances.reduce((total, amount) => total + amount, 0);
  const cancelledUnpaidCount = cancelledBalances.filter((amount) => amount > 0).length;
  const cancelledDueToday = cancelled.filter((row) => row.due_date === today).length;
  const cancelledOverdue = cancelled.filter((row) => row.due_date !== null && String(row.due_date) < today).length;

  const todayRefundQuery = supabase
    .from('order_payment_refunds')
    .select('amount, order:orders!inner(branch_id)')
    .gte('created_at', shopDayStart(today, timeZone).toISOString())
    .lte('created_at', shopDayEnd(today, timeZone).toISOString());
  const scopedTodayRefundQuery = branchId ? todayRefundQuery.eq('order.branch_id', branchId) : todayRefundQuery;
  const todayRefunds = await fetchAllPages(async (start, end) => {
    const { data: rows, error: todayRefundsError } = await scopedTodayRefundQuery.order('id', { ascending: true }).range(start, end);
    if (todayRefundsError) throw new AppError(503, 'ORDER_REFUNDS_LOOKUP_FAILED', 'Today’s order refunds could not be summarized.');
    return rows ?? [];
  });
  const refundTotalToday = todayRefunds.reduce((total, row) => total + Number(row.amount), 0);

  /*
   * Zero-fill against the contract's list rather than trusting the payload's.
   *
   * The database already zero-fills, and `orders.status` is constrained to these
   * four, so this looks redundant. It is the contract boundary: `OrdersSummary`
   * promises every status appears, and a card whose status is missing from the
   * array does not render a zero — it disappears from the page. That is a silent
   * failure the type system cannot catch, because a shorter array is still a valid
   * `OrderStatusCount[]`.
   *
   * Statuses the payload carries that are not in the contract are appended rather
   * than dropped, so `total` keeps equalling the sum of `byStatus` even if that
   * constraint is ever relaxed.
   */
  const counted = new Map((raw.byStatus ?? []).map((row) => [String(row.status), Number(row.count)]));
  const byStatus: OrderStatusCount[] = ORDER_STATUSES.map((status) => ({
    status,
    count: counted.get(status) ?? 0,
  }));
  for (const [status, count] of counted) {
    if (!ORDER_STATUSES.includes(status as OrderStatus)) byStatus.push({ status: status as OrderStatus, count });
  }

  return {
    total: Number(raw.total),
    open: Math.max(0, Number(raw.open) - cancelled.length),
    byStatus,
    lowStock: Number(raw.lowStock),
    /*
     * `Number` on both: PostgREST hands `sum(stock)` back as a bigint and
     * `sum(stock * price)` as a numeric, and the contract types them as `number`.
     * An empty branch coalesces to `0` in the RPC, so a card renders a zero
     * rather than `null`.
     */
    totalStock: Number(raw.totalStock),
    totalValue: Number(raw.totalValue),
    /*
     * The unpaid figures follow the same rule: the RPC coalesces an empty branch
     * to `0`, and the numeric sums arrive as JSON numbers the contract types as
     * `number`. `totalReceivable` is a snapshot — money owed, no date range —
     * which is why it may sit on the Workspace when revenue may not.
     */
    unpaidCount: Math.max(0, Number(raw.unpaidCount ?? 0) - cancelledUnpaidCount),
    totalReceivable: Math.max(0, Number(raw.totalReceivable ?? 0) - cancelledReceivable),
    /*
     * The intake series is shape-checked rather than date-recomputed: the RPC
     * zero-fills all 14 days against the shop's own clock, and the service does
     * not know that clock well enough to rebuild the date keys without a second
     * read of `business_settings` — a second opinion that could disagree with
     * the one the RPC just used. What the boundary guarantees here is the shape:
     * an array, every entry carrying a string date and a numeric count, ordered
     * as the RPC ordered them (oldest first). An absent array from an older
     * database degrades to an empty one, so the chart renders "nothing yet"
     * rather than crashing.
     */
    intake14: (raw.intake14 ?? [])
      .filter((entry) => entry && typeof entry.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.date))
      .map((entry) => ({ date: entry.date, count: Number(entry.count ?? 0) })),
    /*
     * The three day-scoped figures. `Number` on all of them because `collectedToday`
     * is a numeric sum, which PostgREST hands back as a string; the two counts are
     * bigints. A database without the keys reads 0 — and 0 is the honest answer for
     * "this payload did not say", not a fabricated figure: the page's whole contract
     * is that a number it prints came from the database.
     */
    dueToday: Math.max(0, Number(raw.dueToday ?? 0) - cancelledDueToday),
    overdue: Math.max(0, Number(raw.overdue ?? 0) - cancelledOverdue),
    collectedToday: Number(raw.collectedToday ?? 0) - refundTotalToday,
    /*
     * The worklist is a display-ready table, so the boundary does two jobs: it
     * coerces the numerics, and it drops rows it cannot draw. A row carrying a
     * unsupported status would reach `phaseTone`, which indexes a four-entry table by
     * status and has no answer for it — one missing row is a smaller failure than a
     * page that renders a colourless pill or throws. The RPC already caps the array
     * at 8 and orders it; nothing here re-slices or re-sorts it, because a second
     * opinion about urgency is a second thing to keep in step.
     */
    worklist: (raw.worklist ?? [])
      .filter((entry) => entry?.status !== 'Cancelled')
      .filter(
        (entry) =>
          entry &&
          typeof entry.id === 'string' &&
          typeof entry.customer === 'string' &&
          ORDER_STATUSES.includes(entry.status as OrderStatus),
      )
      .map((entry) => ({
        id: entry.id,
        customer: entry.customer,
        status: entry.status as OrderStatus,
        // A malformed date degrades to "no due date" rather than to "undefined" in
        // a cell. The row is still work; it just cannot say when it is promised.
        dueDate:
          typeof entry.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.dueDate)
            ? entry.dueDate
            : null,
        amount: Number(entry.amount ?? 0),
        paid: Number(entry.paid ?? 0),
        isCustom: entry.isCustom === true,
        /*
         * Always present from migration 20261024000200. A database older than it
         * reads `''`, and the page draws the column only in the combined view —
         * where an empty name would be visible, so it is better to be blank than
         * to print a guess.
         */
        branchName: typeof entry.branchName === 'string' ? entry.branchName : '',
      })),
    /* Same rule: coerce, drop what cannot be drawn, never re-order. */
    lowStockItems: (raw.lowStockItems ?? [])
      .filter((entry) => entry && typeof entry.id === 'string' && typeof entry.name === 'string')
      .map((entry) => ({
        id: entry.id,
        name: entry.name,
        stock: Number(entry.stock ?? 0),
        reorderLevel: Number(entry.reorderLevel ?? 0),
        branchName: typeof entry.branchName === 'string' ? entry.branchName : '',
      })),
    /*
     * The shop's wall clock, shape-checked. An empty string is the "the payload did
     * not say" state and the page omits the stamp — printing `Invalid Date` or a
     * plausible-looking 00:00 would both be worse than saying nothing.
     */
    asOf:
      typeof raw.asOf === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(raw.asOf)
        ? raw.asOf
        : '',
  };
}

/**
 * How a board read is narrowed.
 *
 * One object rather than a tail of positional booleans, and the reason is
 * `?overdue=true` — the third filter of this kind. A call site reading
 * `listOrders(db, page, branch, undefined, false, false, true)` is not reviewable:
 * every argument is `false` except one, and nothing on the line says which. The
 * compiler is no help either, because all three have the same type.
 *
 * ### `dueToday` and `overdue` imply "open only"
 *
 * Both are properties of work that is *not finished*. A job promised yesterday and
 * collected yesterday is not overdue — the shop kept its word — so a date filter
 * always carries the `open` predicate with it. The database's summary RPC reads the
 * same rule (`open_work` excludes `Delivered`, and this service also removes
 * `Cancelled`), and the two must
 * agree or a tile's count will not match the list it opens.
 *
 * ### `openOnly` is the same predicate without a date
 *
 * It exists so the "Open jobs" tile has a destination. It is the one filter here
 * that does not need the shop's clock.
 */
export interface OrderListFilters {
  status?: OrderStatus | undefined;
  /** Reads the archive instead of the live board. */
  archived?: boolean | undefined;
  /** Narrows the board to orders with money still owed. */
  unpaid?: boolean | undefined;
  /** The promise date is the shop's today. */
  dueToday?: boolean | undefined;
  /** The promise date has passed. */
  overdue?: boolean | undefined;
  /** Everything not yet delivered. */
  openOnly?: boolean | undefined;
}

export async function listOrders(
  supabase: SupabaseClient,
  params: PaginationParams,
  branchId: string | null,
  filters: OrderListFilters = {},
): Promise<PaginatedResponse<OrderRecord>> {
  const { status, archived = false, unpaid = false } = filters;
  const { start, end } = calculateRange(params.page, params.limit);

  /*
   * The unpaid board is one RPC, not a PostgREST filter, because its predicate
   * — `amount` greater than the sum of the order's payments — compares a column
   * to an aggregate over a child table, which no REST filter can express. The
   * RPC pages in SQL with an exact total and hands back rows in this service's
   * own `orderSelect` shape, so the same `mapOrders` pipeline (items, payment
   * sums, shop clock) consumes them unchanged and the ledger stays read in one
   * place. The archive is excluded by the RPC itself: unpaid is a board figure,
   * and the board/archive choice stays a two-way one — the route refuses the
   * combination rather than silently ignoring one of its two filters.
   */
  if (unpaid) {
    const { data, error } = await supabase.rpc('list_unpaid_orders', {
      p_branch_id: branchId,
      p_limit: params.limit,
      p_offset: start,
      p_status: status ?? null,
    });
    if (error || !data) {
      logger.error('Unpaid orders RPC failed', { error: error?.message });
      throw new AppError(503, 'ORDERS_LOOKUP_FAILED', 'Orders could not be loaded.');
    }
    const payload = data as { total: number; orders: Record<string, unknown>[] | null };
    const orders = await mapOrders(supabase, payload.orders ?? [], branchId ?? undefined);
    return createPaginatedResponse(orders, Number(payload.total ?? 0), params.page, params.limit);
  }

  /*
   * The status filter belongs in the database, not in the browser, and that is the
   * whole reason it exists. The list used to fetch page 1 of 20 and filter those
   * rows in memory, so a link promising "orders awaiting pickup" showed matches
   * among the newest 20 — and `total` counted the unfiltered table, so the pager
   * offered pages that could not exist. A card that opens a list which looks
   * filtered but is not is worse than a card with no link at all.
   *
   * `count: 'exact'` is what makes `total` the *filtered* count: PostgREST applies
   * the filters to the counted query, not merely to the rows it returns. Swapping
   * it for `planned` or dropping it would silently restore the old lie, because the
   * rows would still be filtered while the total went back to counting everything.
   */
  /*
   * Archived jobs are hidden from the board, and shown only in the archive. This
   * is the counterpart of `archiveOrder`: archiving is how a finished job is
   * cleared off the list, and it deliberately does NOT delete it — see the note on
   * `archiveOrder` for why returning the stock (which a real delete does) would be
   * wrong here.
   *
   * The predicate is a two-way choice rather than a flag that can be omitted: a
   * job is either on the board or in the archive. `count: 'exact'` keeps `total`
   * the filtered count, so the pager never offers pages that are not shown.
   */
  let query = supabase.from('orders').select(orderSelect, { count: 'exact' });
  /*
   * `null` is the head-office combined view. The decision to allow it lives in
   * `resolveBranchScope`, not here — this function only has to answer "narrow or
   * don't", and a route cannot hand it a falsy id by accident: `getCallerBranch`
   * throws when there is no branch, and the resolver returns an id or null.
   */
  if (branchId) query = query.eq('branch_id', branchId);
  query = archived ? query.not('archived_at', 'is', null) : query.is('archived_at', null);
  if (status) query = query.eq('status', status);
  /*
   * The dashboard's three narrowing filters.
   *
   * The shop's own date is resolved here rather than by the caller. A route that
   * had to fetch a time zone before it could call a list function would be doing
   * the service's job, and `getShopTimeZone` is cached per branch, so the second
   * read `mapOrders` makes for the rows costs nothing.
   *
   * The `open` predicate rides along with either date filter: overdue is a
   * property of unfinished work. Both flags set is impossible through the route
   * (it refuses the pair), and if a direct caller does it the two predicates
   * intersect to nothing rather than one silently winning.
   */
  if (filters.openOnly === true || filters.dueToday === true || filters.overdue === true) {
    query = query.not('status', 'in', '(Delivered,Cancelled)');
  }
  if (filters.dueToday === true || filters.overdue === true) {
    const today = shopToday(await getShopTimeZone(supabase, branchId ?? undefined));
    if (filters.dueToday === true) query = query.eq('due_date', today);
    if (filters.overdue === true) query = query.lt('due_date', today);
  }
  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(start, end);
  if (error) throw new AppError(503, 'ORDERS_LOOKUP_FAILED', 'Orders could not be loaded.');
  const orders = await mapOrders(supabase, data, branchId ?? undefined);
  return createPaginatedResponse(orders, count ?? 0, params.page, params.limit);
}

/**
 * The widest window the calendar will read in one request.
 *
 * A month grid spans 42 days and a week spans 7, so 62 is "two months of grid"
 * with room to spare. The cap is not about performance — it is about a caller
 * asking for ten years and getting a timeout instead of an answer: a refusal
 * that names the limit is a better failure than a request that never returns.
 */
export const MAX_CALENDAR_SPAN_DAYS = 62;

/** How many undated jobs the calendar carries back for its "Show them" list. */
export const UNDATED_PREVIEW_LIMIT = 100;

/**
 * How many days apart two `YYYY-MM-DD` keys are — negative when `to` precedes
 * `from`.
 *
 * Pure calendar arithmetic on `Date.UTC`, the same trick `shopClock`'s
 * `shiftDateKey` uses: both keys are read as if they were UTC, so the subtraction
 * is exact and no zone can add or remove a day. `new Date('2026-10-06')` would be
 * UTC midnight already, but parsing the parts keeps the intent visible and
 * survives a key with a time suffix.
 */
export function calendarSpanDays(from: string, to: string): number {
  const [fromYear, fromMonth, fromDay] = from.split('-').map(Number);
  const [toYear, toMonth, toDay] = to.split('-').map(Number);
  const start = Date.UTC(fromYear!, fromMonth! - 1, fromDay!);
  const end = Date.UTC(toYear!, toMonth! - 1, toDay!);
  return Math.round((end - start) / 86_400_000);
}

/**
 * Refuses a window the calendar cannot honestly answer.
 *
 * Two refusals, both 400 with a sentence rather than a silent clamp:
 *
 *  - **backwards** — `to` before `from` would match nothing, and an empty month
 *    is indistinguishable from a quiet one;
 *  - **too wide** — a caller asking for ten years gets a request that never
 *    returns. Naming the limit is a better failure than a timeout, and the cap is
 *    generous: a month grid is 42 days and a week is 7.
 */
export function assertCalendarWindow(from: string, to: string): void {
  const span = calendarSpanDays(from, to);
  if (span < 0) {
    throw new AppError(400, 'INVALID_ORDER_QUERY', 'The calendar range ends before it starts.');
  }
  if (span >= MAX_CALENDAR_SPAN_DAYS) {
    throw new AppError(
      400,
      'INVALID_ORDER_QUERY',
      `The calendar can show up to ${MAX_CALENDAR_SPAN_DAYS} days at a time. Narrow the range and try again.`,
    );
  }
}

/**
 * The columns a calendar needs, and no others.
 *
 * This is the whole reason the calendar does not reuse `mapOrders`: that mapper
 * reads every line item and sums every payment to build `item`, `quantity`,
 * `totalPaid` and `balanceDue`, and the grid draws none of them. Paging a month
 * would pay for three reads it never shows.
 */
const calendarSelect = 'id, branch_id, customer, status, due_date, amount, is_custom, created_at, updated_at';

export interface OrderCalendarQuery {
  /** First day of the visible grid, `YYYY-MM-DD`, inclusive. */
  from: string;
  /** Last day of the visible grid, `YYYY-MM-DD`, inclusive. */
  to: string;
  anchor: OrderCalendarAnchor;
  status?: OrderStatus | undefined;
  unpaid?: boolean | undefined;
  /*
   * The same three scheduling filters the list takes (2026-10-24).
   *
   * The calendar is a second drawing of the same board, so a filter set on one
   * view must mean the same thing on the other — otherwise switching views
   * silently changes what you are looking at, which is the defect this whole
   * campaign exists to remove.
   *
   * `dueToday` and `overdue` both imply "open only", exactly as they do on the
   * list: a job promised yesterday and collected yesterday is not late.
   */
  dueToday?: boolean | undefined;
  overdue?: boolean | undefined;
  openOnly?: boolean | undefined;
}

/**
 * The jobs inside a date window, for the calendar view.
 *
 * ### A window, not a page
 *
 * ERPNext's calendar asks its endpoint for the range it is drawing and nothing
 * else (`frappe/desk/calendar.py:get_events`), and so does this. The list
 * endpoint pages the newest 20 rows, which is the wrong question for a calendar:
 * a month view needs every job *in that month*, however old it is.
 *
 * The window is the **visible grid**, not the calendar month. A month grid starts
 * on the Sunday before the 1st, so a job due on 28 September is on October's
 * screen and has to be in the answer.
 *
 * ### Two anchors, one shape
 *
 * `due` filters on `due_date` (a `date` column, so the key compares directly).
 * `created` filters on `created_at` (a `timestamptz`), which must be turned into
 * the shop's own midnight-to-midnight instants — a UTC boundary cuts the morning
 * shift in half, the bug `shared/shopClock.ts` exists to prevent.
 *
 * ### Paging
 *
 * `fetchAllPages` reads until a short page, because PostgREST caps an un-ranged
 * read at 1,000 rows **silently**. A month is a few dozen jobs, but "few dozen"
 * is a fact about today, not a guarantee, and a calendar missing its tail is
 * indistinguishable from a quiet month.
 *
 * The order is `(anchor column, id)`: offset paging over a sort with duplicates
 * can return a row twice and skip another, so the tiebreaker is load-bearing
 * rather than tidy.
 */
export async function listOrderCalendar(
  supabase: SupabaseClient,
  query: OrderCalendarQuery,
  branchId: string | null,
): Promise<OrderCalendar> {
  const timeZone = await getShopTimeZone(supabase, branchId ?? undefined);

  /*
   * The window predicate. Both branches are inclusive: the caller sends the first
   * and last day of the grid, and a job due on the last day is on screen.
   */
  let windowQuery = supabase.from('orders').select(calendarSelect);
  /* `null` is the combined view — see `listOrders`. */
  if (branchId) windowQuery = windowQuery.eq('branch_id', branchId);
  windowQuery = windowQuery.is('archived_at', null);
  if (query.status) windowQuery = windowQuery.eq('status', query.status);
  /*
   * The dashboard's three scheduling filters, on the calendar's copy of the board.
   *
   * The `open` predicate rides along with either date filter — overdue is a
   * property of unfinished work — and the date comes from the shop's clock, never
   * from the grid the browser drew.
   */
  if (query.openOnly === true || query.dueToday === true || query.overdue === true) {
    windowQuery = windowQuery.not('status', 'in', '(Delivered,Cancelled)');
  }
  if (query.dueToday === true || query.overdue === true) {
    const today = shopToday(timeZone);
    if (query.dueToday === true) windowQuery = windowQuery.eq('due_date', today);
    if (query.overdue === true) windowQuery = windowQuery.lt('due_date', today);
  }
  windowQuery =
    query.anchor === 'due'
      ? windowQuery.gte('due_date', query.from).lte('due_date', query.to)
      : windowQuery
          .gte('created_at', shopDayStart(query.from, timeZone).toISOString())
          .lte('created_at', shopDayEnd(query.to, timeZone).toISOString());

  const anchorColumn = query.anchor === 'due' ? 'due_date' : 'created_at';
  const ordered = windowQuery.order(anchorColumn, { ascending: true }).order('id', { ascending: true });

  const windowRows = await readEveryPage(ordered);

  /*
   * The unpaid filter is applied here rather than in SQL for the same reason the
   * list endpoint uses an RPC for it: the predicate compares a column to an
   * aggregate over a child table, which PostgREST cannot express. The difference
   * is that a calendar is a bounded window, so filtering the rows it already read
   * costs one grouped read instead of a second query shape to keep in step.
   */
  const events = await dropSettled(supabase, windowRows, query.unpaid === true);

  if (query.anchor !== 'due') {
    /*
     * Every order has the day it was taken, so a calendar plotted by that day has
     * no invisible tail. Reporting a count here would be inventing a problem.
     */
    return {
      from: query.from,
      to: query.to,
      anchor: query.anchor,
      events: events.map((row) => toCalendarEvent(row, timeZone)),
      undated: { count: 0, events: [] },
    };
  }

  if (query.dueToday === true || query.overdue === true) {
    /*
     * A date filter excludes every job that has no date — by definition — so the
     * preview that exists to surface exactly those jobs has nothing left to show.
     * Running the query anyway would return rows the filter has just excluded, and
     * the calendar would report "12 undated" under a "Due today" heading.
     */
    return {
      from: query.from,
      to: query.to,
      anchor: query.anchor,
      events: events.map((row) => toCalendarEvent(row, timeZone)),
      undated: { count: 0, events: [] },
    };
  }

  /*
   * The honest tail. A job with no due date falls in no window at all, so without
   * this it would be missing from the calendar with nothing said — and the board
   * would look complete.
   *
   * Read whole rather than counted: the set can only shrink (a due date is
   * required on create as of 2026-10-23, and the till refuses to save one without
   * a date), it is small today, and the same rows feed the "Show them" list, so a
   * separate `count: 'exact'` query would be a second read of the same thing.
   */
  let undatedQuery = supabase
    .from('orders')
    .select(calendarSelect)
    .is('archived_at', null)
    .is('due_date', null);
  /*
   * ⚠ The SAME conditional as the window query above, and it is not optional.
   * `.eq('branch_id', null)` does not mean "no filter" — it serialises as
   * `branch_id=eq.null`, and PostgREST answers `invalid input syntax for type
   * uuid`. The combined view would fail the whole calendar on this one line, which
   * is exactly what a live probe caught after the unit test had gone green: the
   * test pinned the window query's filters and never saw this one.
   */
  if (branchId) undatedQuery = undatedQuery.eq('branch_id', branchId);
  if (query.status) undatedQuery = undatedQuery.eq('status', query.status);

  const undatedRows = await readEveryPage(
    undatedQuery.order('created_at', { ascending: false }).order('id', { ascending: true }),
  );
  const undatedEvents = await dropSettled(supabase, undatedRows, query.unpaid === true);

  return {
    from: query.from,
    to: query.to,
    anchor: query.anchor,
    events: events.map((row) => toCalendarEvent(row, timeZone)),
    undated: {
      count: undatedEvents.length,
      events: undatedEvents.slice(0, UNDATED_PREVIEW_LIMIT).map((row) => toCalendarEvent(row, timeZone)),
    },
  };
}

/** The builder shape `readEveryPage` needs: a range applied to an ordered query. */
interface PagedOrdersQuery {
  range: (start: number, end: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

/**
 * Every row the query matches, page by page.
 *
 * The one place the calendar turns a failed read into a sentence a person can
 * read. `fetchAllPages` owns the paging and the "a short page is the end" rule;
 * this owns what a failure looks like.
 */
async function readEveryPage(builder: PagedOrdersQuery): Promise<Record<string, unknown>[]> {
  return fetchAllPages(async (start, end) => {
    const { data, error } = await builder.range(start, end);
    if (error) {
      logger.error('Order calendar read failed', { error: error.message });
      throw new AppError(
        503,
        'ORDERS_LOOKUP_FAILED',
        "We couldn't read the calendar. Please try again. If it keeps happening, contact your administrator.",
      );
    }
    return (data ?? []) as Record<string, unknown>[];
  });
}

/**
 * Drops jobs whose payments already cover their value, when `unpaid` is on.
 *
 * Only then: an unasked-for read of every payment in the window would be the
 * exact cost this projection exists to avoid.
 */
async function dropSettled(
  supabase: SupabaseClient,
  rows: Record<string, unknown>[],
  unpaid: boolean,
): Promise<Record<string, unknown>[]> {
  if (!unpaid || rows.length === 0) return rows;
  const paidByOrder = await sumPaymentsByOrder(
    supabase,
    rows.map((row) => String(row.id)),
  );
  return rows.filter((row) => (paidByOrder.get(String(row.id)) ?? 0) < Number(row.amount));
}

/**
 * One row, as the calendar draws it.
 *
 * `date` goes through `toShopDateKey` for the same reason `toRecord` does: a
 * `timestamptz` sliced at the tenth character answers "what day is it in UTC",
 * which puts every order taken before 08:00 local on the previous day. The chip
 * and the table row must not disagree about which day a job belongs to.
 */
function toCalendarEvent(row: Record<string, unknown>, timeZone: string): OrderCalendarEvent {
  return {
    id: String(row.id),
    branchId: String(row.branch_id),
    customer: String(row.customer),
    status: String(row.status) as OrderStatus,
    // Absent, never `''`: the column is nullable, and `undefined` is what the
    // contract means by "this job predates the field".
    ...(row.due_date ? { dueDate: String(row.due_date) } : {}),
    date: toShopDateKey(String(row.created_at), timeZone),
    amount: Number(row.amount),
    isCustom: Boolean(row.is_custom),
    updatedAt: String(row.updated_at),
  };
}

export async function getOrder(supabase: SupabaseClient, id: string, branchId?: string): Promise<OrderRecord> {
  // `branchId` is optional here and required on the entry points above: this is
  // the internal read the RPC wrappers call *after* they have already acted, and
  // it is also called by `mapOrders`-based paths that pass their own. When given,
  // it is applied so a by-id fetch cannot reach across branches; when omitted,
  // the caller is an RPC result whose branch was just written by that RPC.
  let query = supabase.from('orders').select(orderSelect).eq('id', id);
  if (branchId) query = query.eq('branch_id', branchId);
  const { data, error } = await query.maybeSingle();
  if (error || !data) throw new AppError(404, 'ORDER_NOT_FOUND', 'The order was not found.');
  const [order] = await mapOrders(supabase, [data], branchId);
  return order as OrderRecord;
}

export async function createOrder(supabase: SupabaseClient, input: OrderInput, actorId: string, branchId: string): Promise<OrderRecord> {
  if (input.status === 'Cancelled') {
    throw new AppError(400, 'INVALID_ORDER_STATUS', 'New orders cannot start as cancelled.');
  }
  const { data, error } = await supabase.rpc('pos_create_order', { p_args: {
    p_customer: input.customer,
    p_status: input.status ?? 'Pending',
    p_amount: input.amount,
    p_notes: input.notes ?? '',
    p_is_custom: input.isCustom ?? false,
    p_created_by: actorId,
    p_items: input.lineItems,
    p_customer_id: input.customerId ?? null,
    p_due_date: input.dueDate ?? null,
    // What the till charged on top of the lines. Null is "not recorded", which
    // is the honest value for a caller that does not know them; the cart then
    // keeps the shop's default rate instead of being handed a made-up one.
    p_vat_rate: input.vatRate ?? null,
    p_cart_discount: input.cartDiscount ?? null,
    // The RPC writes the `order.created` audit row itself, inside its own
    // transaction, so the row cannot be lost while the order survives. The branch
    // rides along in the helper's result: it is both the branch the order is filed
    // under and the branch whose stock it reserves, and it is written on the audit
    // row too. Required by the RPC as of 20261002000400.
    ...auditRpcArguments(branchId),
  }, p_phone: input.customerPhone ?? null, p_email: input.customerEmail ?? null, p_allow_duplicate: input.allowDuplicateCustomer ?? false, p_idempotency_key: input.idempotencyKey ?? null });
  if (error || !data) {
    /*
     * The RPC's own refusals ("Not enough stock for …") reach the caller; a
     * Postgres fault is logged and answered with a sentence. See
     * `shared/databaseErrors.ts` for why those two must not be treated alike —
     * this used to pass `error.message` straight through, which put column and
     * constraint names on the till's screen.
     */
    throw new AppError(
      error?.code === 'P0001' ? 400 : 503,
      'ORDER_CREATE_FAILED',
      databaseFailureMessage(error, 'The order could not be created. Please try again.', 'create_order_with_items'),
    );
  }
  try {
    return await getOrder(supabase, String((data as Record<string, unknown>).id), branchId);
  } catch {
    throw new AppError(503, 'ORDER_READ_AFTER_COMMIT_FAILED', 'The order was saved, but its details could not be loaded. Retry the same request to retrieve it.');
  }
}

function isOrderConflictDetails(value: unknown): value is OrderConflictDetails {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.orderId === 'string' &&
    typeof candidate.expectedUpdatedAt === 'string' &&
    typeof candidate.currentUpdatedAt === 'string'
  );
}

/**
 * Turns an RPC failure into the right HTTP outcome.
 *
 * A lost race is not a bad request — the payload was well formed and would have
 * succeeded a moment earlier — so it is a 409, and it carries the version the
 * caller was working from so the UI can say what happened.
 */
function mapUpdateFailure(error: { code?: string | null; message?: string | null; details?: string | null } | null): AppError {
  const message = databaseFailureMessage(
    error,
    'The order could not be updated. Please try again.',
    'replace_order_with_items',
  );

  if (typeof error?.details === 'string' && error.details.length > 0) {
    try {
      const parsed: unknown = JSON.parse(error.details);
      if (isOrderConflictDetails(parsed)) {
        return new AppError(409, 'ORDER_CONFLICT', message, parsed);
      }
    } catch {
      // `details` is not always ours — Postgres also puts constraint names there.
      // A parse failure simply means "no structured context".
    }
  }

  return new AppError(error?.code === 'P0001' ? 400 : 503, 'ORDER_UPDATE_FAILED', message);
}

/**
 * The ONE work phase an order's details can still be edited in.
 *
 * ⚠ **Changing this constant changes BOTH update paths**, which is the reason it
 * exists at all: the line-item path compares against it directly, and the plain
 * path encodes it as a `status = …` predicate on its compare-and-swap. The two
 * have to agree, and this is the only place to edit.
 *
 * The rule is about CONTENT, not about the request. Advancing a work phase is
 * itself an update to this row, so a blanket "no updates once in production"
 * would break the very arrows that move the job along. What is refused is a
 * change to order contents outside the dedicated phase, scheduling and notes updates.
 */
const EDITABLE_STATUS: OrderStatus = 'Pending';

/**
 * The **columns** a job's schedule is made of, and they are not content.
 *
 * Named as the database spells them, because the set is compared against the keys
 * of the `updates` map below — which is built in column names, not the API's.
 *
 * A promise date says WHEN the customer comes back, not what the job is. It is
 * movable at every phase — see the gate in `updateOrder` for why that matters,
 * and for the one rule that keeps it honest: a request that carries any other
 * field is still a content request, and still frozen past `Pending`.
 *
 * This list is deliberately short. A column earns its place here only when
 * moving it cannot change what the floor builds or what the customer pays.
 */
const SCHEDULING_FIELDS: readonly string[] = ['due_date'];

/**
 * Refused because the job has left the only editable phase.
 *
 * A 409 rather than a 403: nothing is forbidden about the caller — the request
 * conflicts with the row's current state, the same shape as the lost race this
 * API already reports as a conflict. The message names the phase, so the person
 * reading it knows which one the job is in rather than being told "no".
 */
function phaseLockedError(status: string): AppError {
  return new AppError(
    409,
    'ORDER_PHASE_LOCKED',
    `This order is already ${status}, so its details can no longer be edited. Only a Pending order can be changed — its work phase can still be advanced.`,
  );
}

function productionNotesLockedError(status: string): AppError {
  return new AppError(409, 'ORDER_PHASE_LOCKED', `Production notes cannot be edited on a ${status} order.`);
}

/**
 * @param expectedUpdatedAt the `updatedAt` the editor loaded. The write is refused
 *   if the order has moved on since, so two staff editing the same order cannot
 *   silently overwrite each other — the second save fails loudly instead.
 */
export async function updateOrder(
  supabase: SupabaseClient,
  id: string,
  input: OrderUpdateInput,
  actorId: string,
  expectedUpdatedAt: string,
  branchId: string,
): Promise<OrderRecord> {
  if (input.status === 'Cancelled') {
    throw new AppError(409, 'ORDER_CANCELLATION_REQUIRED', 'Use the Cancel Order action to cancel a custom order.');
  }
  // Enforce settlement at the API boundary as well as in the page's
  // confirmation dialog so other callers cannot bypass the payment requirement.
  if (input.status === 'Delivered') {
    const current = await getOrder(supabase, id, branchId);
    if (current.status !== 'Delivered' && current.balanceDue > 0) {
      throw new AppError(
        409,
        'ORDER_PAYMENT_REQUIRED',
        'Pay the remaining balance before moving this order to Delivered.',
      );
    }
  }

  /*
   * An order's branch is fixed at creation and never moved — there is no
   * inter-branch transfer, so no update path writes `branch_id`. The branch is
   * used only to scope the read that loads the current values and the stock the
   * line-item path reserves.
   */
  /*
   * The priced cart travels together.
   *
   * ### What this closes
   *
   * `amount`, `vatRate` and `cartDiscount` describe what the CART was charged.
   * They are not properties of an order that can be set on their own — they are
   * the arithmetic of its lines plus whatever the cashier typed on top. Two
   * defects lived in the gap between that and the two update paths:
   *
   *   1. **`vatRate` and `cartDiscount` were silently dropped.** `updateSchema` is
   *      `orderSchema.partial()`, so it accepts them; the route forwards them; but
   *      the plain path below builds its `updates` from a fixed list that never
   *      included `vat_rate` or `cart_discount`. A `PATCH { vatRate }` answered
   *      **200 with the field unchanged** — the worst kind of failure, because the
   *      caller is told it worked.
   *   2. **`amount` could be set independently of the lines**, leaving the
   *      authoritative total disagreeing with the items it was supposed to be the
   *      total OF. `printing_cost` is already derived by the RPC and cannot drift
   *      this way; `amount` could.
   *
   * The fix is one rule rather than two patches, because they are one mistake:
   * a price is not editable without the thing being priced. A caller that sends
   * any of the three must send `lineItems`, which routes the whole write through
   * `replace_order_with_items` — where the figures and the lines are written in
   * one transaction.
   *
   * ### What it deliberately does not do
   *
   * It does not start storing `vat_rate` on the plain path. Storing a rate while
   * leaving the lines untouched would make defect 1 quieter rather than fixing it:
   * the order would then carry a rate its total was never computed at. Refusing is
   * the honest answer, and it is a 400 with a sentence instead of a silent 200.
   */
  const touchesPricedCart =
    input.amount !== undefined || input.vatRate !== undefined || input.cartDiscount !== undefined;
  if (input.lineItems === undefined && touchesPricedCart) {
    throw new AppError(
      400,
      'ORDER_PRICE_REQUIRES_ITEMS',
      "An order's total, VAT rate and cart discount are set by the items it is priced from. Send the line items with them.",
    );
  }

  if (input.lineItems !== undefined) {
    const existing = await getOrder(supabase, id, branchId);
    /*
     * A line-item change IS a content edit — it re-prices the order and re-reserves
     * its stock — so the phase gate is applied before the RPC.
     *
     * ⚠ This is NOT an extra query: the RPC call below already needed `existing` to
     * fill in the fields the caller left out. The window a read-then-write would
     * normally leave open is closed by the RPC's own `p_expected_updated_at`, which
     * refuses if the row moved in between.
     */
    if (existing.status !== EDITABLE_STATUS) throw phaseLockedError(existing.status);
    const { data, error } = await supabase.rpc('pos_replace_order', { p_args: {
      p_order_id: id,
      p_customer: input.customer ?? existing.customer,
      p_status: input.status ?? existing.status,
      p_amount: input.amount ?? existing.amount,
      p_notes: input.notes ?? existing.notes,
      p_is_custom: input.isCustom ?? existing.isCustom,
      p_items: input.lineItems,
      p_actor_id: actorId,
      p_customer_id: input.customer !== undefined ? input.customerId ?? null : existing.customerId ?? null,
      p_due_date: input.dueDate ?? existing.dueDate ?? null,
      // The rate and the cart discount travel with the line items they priced.
      // The RPC coalesces them into the row, so a caller that leaves them out
      // keeps what the order already carries.
      p_vat_rate: input.vatRate ?? null,
      p_cart_discount: input.cartDiscount ?? null,
      // The printing charge is no longer a parameter: the RPC derives it from
      // the lines it is about to write, so there is nothing to merge or forward.
      p_expected_updated_at: expectedUpdatedAt,
      // `order.updated` is audited here, inside the transaction. The status-only
      // path below has no RPC, so it still audits from the route — see
      // `orders.routes.ts`, which has to tell the two apart. `p_branch_id` is in
      // the helper's result (it is the order's branch and the audit row's branch).
      ...auditRpcArguments(branchId),
    }, p_phone: input.customerPhone ?? null, p_email: input.customerEmail ?? null, p_allow_duplicate: input.allowDuplicateCustomer ?? false });
    if (error || !data) throw mapUpdateFailure(error);
    return getOrder(supabase, id, branchId);
  }

  const currentOrder = await supabase.from('orders').select('status').eq('id', id).eq('branch_id', branchId).maybeSingle();
  if (currentOrder.error) throw new AppError(503, 'ORDER_LOOKUP_FAILED', 'The order could not be checked.');
  if (!currentOrder.data) throw new AppError(404, 'ORDER_NOT_FOUND', 'The order was not found.');
  const updates: Record<string, unknown> = {};
  if (input.customer !== undefined) updates.customer = input.customer;
  if (input.status !== undefined) updates.status = input.status;
  if (input.amount !== undefined) updates.amount = input.amount;
  if (input.notes !== undefined) updates.notes = input.notes;
  if (input.isCustom !== undefined) updates.is_custom = input.isCustom;
  if (input.customerId !== undefined) updates.customer_id = input.customerId ?? null;
  if (input.dueDate !== undefined) updates.due_date = input.dueDate ?? null;
  // No printing_cost here: the figure is derived from the order's lines by the
  // RPC, so the only way to change it is the line-item path, which rewrites them.
  //
  // No vat_rate / cart_discount either, and not because they are forgotten — a
  // request carrying either one without `lineItems` is refused above. Writing a
  // rate here would attach a rate the total was never computed at.

  /*
   * A **SCHEDULING** edit, and it is deliberately not a content edit.
   *
   * Approved by the Boss on 2026-10-23, for the calendar view: a job's promise
   * date has to be movable after the floor has started on it, because the jobs a
   * shop needs to push back are exactly the ones already in production. Locking
   * it behind `Pending` would have made the calendar's headline interaction dead
   * on the whole of the board that matters.
   *
   * The distinction is about what the edit MEANS, not what it touches. Moving a
   * promise date does not re-price the job, does not re-reserve stock and does not
   * change what the floor prints — it changes when the customer is told to come
   * back. That is a schedule. `customer`, `amount`, `notes`, `is_custom` and the
   * line items are content: they describe what the job IS, and the floor is
   * already working to them.
   *
   * A notes-only edit lets the shop record production instructions while the
   * job is open. Mixed requests still follow the normal content edit rules.
   *
   * ⚠ The line-item path (`replace_order_with_items`, above) keeps its own gate
   * unchanged. That path re-prices the order and re-reserves stock, so it is
   * content by any reading, even when the caller's only change is a date.
   */
  const notesOnly = input.notes !== undefined && Object.keys(updates).length === 1;
  const editsContent = !notesOnly && Object.keys(updates).some(
    (key) => key !== 'status' && !SCHEDULING_FIELDS.includes(key),
  );
  if (notesOnly && (currentOrder.data.status === 'Delivered' || currentOrder.data.status === 'Cancelled')) {
    throw productionNotesLockedError(currentOrder.data.status);
  }
  if (currentOrder.data.status === 'Cancelled') throw phaseLockedError('Cancelled');

  /*
   * A compare-and-swap rather than a plain update: carrying the loaded version in
   * the filter means the statement matches no row at all if someone else got
   * there first. This path has no RPC to lock inside, so the WHERE clause is what
   * makes it atomic. The branch predicate is a third condition for the same
   * reason it is everywhere else — an id from another branch must not match.
   */
  let swap = supabase
    .from('orders')
    .update(updates)
    .eq('id', id)
    .eq('branch_id', branchId)
    .eq('updated_at', expectedUpdatedAt);
  if (editsContent) swap = swap.eq('status', EDITABLE_STATUS);
  if (notesOnly) swap = swap.not('status', 'in', '(Delivered,Cancelled)');
  const { data, error } = await swap.select(orderSelect).maybeSingle();
  if (error) {
    // A plain PostgREST update, so there is no plpgsql refusal to surface here —
    // anything that arrives is a fault on this side, and its message names a
    // column or a constraint.
    throw new AppError(
      400,
      'ORDER_UPDATE_FAILED',
      databaseFailureMessage(error, 'The order could not be updated. Please try again.', 'update orders'),
    );
  }

  if (!data) {
    /*
     * Nothing matched. Ask why, so a lost race reads as a conflict rather than a
     * bare "not found" that would send the user hunting for a deleted order — and
     * so a job that has left `Pending` reads as the phase rule rather than as a
     * version clash, which would invite a pointless retry.
     */
    const current = await supabase
      .from('orders')
      .select('id, status, updated_at')
      .eq('id', id)
      .eq('branch_id', branchId)
      .maybeSingle();
    if (!current.data) throw new AppError(404, 'ORDER_NOT_FOUND', 'The order was not found.');
    if (notesOnly && (current.data.status === 'Delivered' || current.data.status === 'Cancelled')) {
      throw productionNotesLockedError(current.data.status);
    }
    /*
     * Checked BEFORE the version, because the phase lock is permanent: retrying
     * with a fresh version can never succeed, so reporting a conflict would send
     * the user round the loop again for nothing.
     */
    if (editsContent && String(current.data.status) !== EDITABLE_STATUS) {
      throw phaseLockedError(String(current.data.status));
    }
    throw new AppError(
      409,
      'ORDER_CONFLICT',
      'This order was changed by someone else while you were editing it.',
      {
        orderId: id,
        expectedUpdatedAt,
        currentUpdatedAt: String(current.data.updated_at),
      } satisfies OrderConflictDetails,
    );
  }

  return getOrder(supabase, String(data.id), branchId);
}

export async function deleteOrder(supabase: SupabaseClient, id: string, actorId: string, branchId: string): Promise<void> {
  /*
   * The branch is enforced inside the RPC as of `20261011000200`: the `for update`
   * select carries `and branch_id = p_branch_id`, so another branch's order is
   * never locked and falls through to the same 'Order not found' refusal a missing
   * id gets. That replaced a pre-check here, which was check-then-act across two
   * round trips.
   */
  const { error } = await supabase.rpc('delete_order_with_items', {
    p_order_id: id,
    p_actor_id: actorId,
    /*
     * `p_branch_id` comes from the helper below: `auditRpcArguments(branchId)`
     * returns it alongside the three `p_audit_*` values, because the RPC's audit
     * row carries the branch. Writing it again here would be a duplicate key —
     * TypeScript rejects it (TS2783), and at runtime the later value would silently
     * win. One source, one line.
     */
    // This is the one that matters most. After it returns the order row is gone,
    // and the audit row is the only remaining evidence that it existed.
    ...auditRpcArguments(branchId),
  });
  if (error) {
    /*
     * Still a 404: the RPC's own refusal for an unknown or another branch's id is
     * `Order not found`, and that is the ordinary case this path handles. An
     * internal fault is indistinguishable to the caller by design — it is logged
     * with the request id instead.
     */
    throw new AppError(
      404,
      'ORDER_DELETE_FAILED',
      databaseFailureMessage(error, 'The order could not be deleted. Please try again.', 'delete_order_with_items'),
    );
  }
}

/** Atomically releases reserved materials, records full payment refunds and locks the order. */
export async function cancelCustomOrder(
  supabase: SupabaseClient,
  id: string,
  actorId: string,
  branchId: string,
): Promise<OrderRecord> {
  const { data, error } = await supabase.rpc('cancel_custom_order', {
    p_order_id: id,
    p_actor_id: actorId,
    ...auditRpcArguments(branchId),
  });
  if (error || !data) {
    const message = String(error?.message ?? '').toLowerCase();
    if (message.includes('not found')) throw new AppError(404, 'ORDER_NOT_FOUND', 'The order was not found.');
    if (message.includes('only pending')) throw new AppError(409, 'ORDER_PHASE_LOCKED', 'Only Pending custom orders can be cancelled.');
    if (message.includes('only custom')) throw new AppError(409, 'ORDER_NOT_CUSTOM', 'Only custom orders can be cancelled.');
    throw new AppError(503, 'ORDER_CANCELLATION_FAILED', 'The order could not be cancelled. Please try again.');
  }
  return getOrder(supabase, id, branchId);
}

/**
 * Takes a job off the board without destroying it.
 *
 * ### Why this is not `deleteOrder`
 *
 * `delete_order_with_items` returns the order's stock to inventory and writes an
 * 'Order stock release for deletion' movement. That is right when the job was a
 * mistake and the material never went out — but wrong when the job simply finished
 * and the shop is tidying its board. The goods were used and are gone; putting
 * them back inflates inventory above what is physically on the shelf, and it does
 * so silently.
 *
 * A real delete has a second cost as well: the order stops existing, so it stops
 * counting in reporting. Clearing a board should not change a shop's numbers.
 *
 * So this sets a flag instead. The row and its stock stay exactly as they are, it
 * is excluded from `listOrders`, and it can be brought back.
 *
 * Branch-scoped first, because the id arrives alone — the same shape as
 * `deleteOrder`.
 */
export async function archiveOrder(
  supabase: SupabaseClient,
  id: string,
  branchId: string,
): Promise<void> {
  const { data: owned, error: lookupError } = await supabase
    .from('orders')
    .select('id')
    .eq('id', id)
    .eq('branch_id', branchId)
    .maybeSingle();
  if (lookupError) throw new AppError(503, 'ORDERS_LOOKUP_FAILED', 'The order could not be checked.');
  if (!owned) throw new AppError(404, 'ORDER_NOT_FOUND', 'The order was not found.');

  // An archived job stays archived; re-archiving just refreshes the timestamp
  // rather than failing, so a double click is harmless.
  const { error } = await supabase
    .from('orders')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id)
    .eq('branch_id', branchId);
  if (error) throw new AppError(400, 'ORDER_ARCHIVE_FAILED', "We couldn't archive this job. Please try again. If it keeps happening, contact your administrator.");
}

/**
 * Puts an archived job back on the board.
 *
 * The counterpart of `archiveOrder`, and the reason archiving is not just a delete
 * with extra steps: nothing was destroyed, so the flag can simply be cleared. Only
 * the flag is written — the job's stock was never released, so there is nothing to
 * take back.
 *
 * Idempotent: restoring a job that is not archived clears a null rather than
 * failing, so a double click is harmless.
 *
 * Branch-scoped first, because the id arrives alone.
 */
export async function restoreOrder(
  supabase: SupabaseClient,
  id: string,
  branchId: string,
): Promise<void> {
  const { data: owned, error: lookupError } = await supabase
    .from('orders')
    .select('id')
    .eq('id', id)
    .eq('branch_id', branchId)
    .maybeSingle();
  if (lookupError) throw new AppError(503, 'ORDERS_LOOKUP_FAILED', 'The order could not be checked.');
  if (!owned) throw new AppError(404, 'ORDER_NOT_FOUND', 'The order was not found.');

  const { error } = await supabase
    .from('orders')
    .update({ archived_at: null })
    .eq('id', id)
    .eq('branch_id', branchId);
  if (error) throw new AppError(400, 'ORDER_RESTORE_FAILED', "We couldn't put this job back. Please try again. If it keeps happening, contact your administrator.");
}

export async function exportOrders(
  supabase: SupabaseClient,
  branchId: string,
  /**
   * A window to narrow the export to, or omitted for the whole history.
   *
   * Optional rather than required so "everything" stays the default a caller
   * gets by saying nothing — the safe direction for a backup.
   */
  window?: ShopDayWindow,
): Promise<OrderRecord[]> {
  // Read ASCENDING, then reverse below, so the export still presents newest
  // first. The direction is deliberate: paging an ascending read is stable
  // while the shop is trading, because a newly created order lands at the END,
  // past the pages already read — so nothing shifts and no row is duplicated or
  // skipped. Paging a descending read would let one new order push every later
  // row down by one and quietly corrupt the export.
  //
  // `id` breaks ties: two orders can share a `created_at`, and offset paging
  // needs a total order to be correct.
  const rows = await fetchAllPages(async (start, end) => {
    let query = supabase
      .from('orders')
      .select(orderSelect)
      .eq('branch_id', branchId);
    if (window) query = query.gte('created_at', window.from).lte('created_at', window.to);
    const { data, error } = await query
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(start, end);
    if (error) {
      throw new AppError(
        503,
        'ORDERS_LOOKUP_FAILED',
        "We couldn't read the orders for this export. Please try again. If it keeps happening, contact your administrator.",
      );
    }
    return data;
  });
  return mapOrders(supabase, [...rows].reverse(), branchId);
}

/**
 * Just the money column, for the totals shown on the Settings page.
 *
 * A projection rather than `exportOrders`, because the summary needs one number
 * and not several hundred fully-mapped records with their line items. The rule
 * that turns these rows into a total lives in exactly one place
 * (`totalOrderValue` in the export service), so this cannot drift from the
 * figure written into the spreadsheet.
 *
 * Ordering by `id` alone is enough: this only sums, and a total order is what
 * offset paging needs.
 */
export async function listOrderAmounts(
  supabase: SupabaseClient,
  branchId: string,
  window?: ShopDayWindow,
): Promise<Array<{ amount: number }>> {
  return fetchAllPages(async (start, end) => {
    let query = supabase.from('orders').select('amount').eq('branch_id', branchId);
    if (window) query = query.gte('created_at', window.from).lte('created_at', window.to);
    const { data, error } = await query.order('id', { ascending: true }).range(start, end);
    if (error) {
      throw new AppError(
        503,
        'ORDERS_LOOKUP_FAILED',
        "We couldn't read the order totals. Please try again. If it keeps happening, contact your administrator.",
      );
    }
    return data.map((row) => ({ amount: Number(row.amount) }));
  });
}
