import type { SupabaseClient } from '@supabase/supabase-js';
import type { InsufficientStockDetails, PaginationParams, PaginatedResponse } from '@printsync/shared-types';
import { AppError } from '../../shared/errors.js';
import { databaseFailureMessage } from '../../shared/databaseErrors.js';
import { loadInChunks } from '../../shared/chunkedQuery.js';
import { calculateRange, createPaginatedResponse, fetchAllPages } from '../../shared/pagination.js';
import { getShopTimeZone, toShopDateKey, type ShopDayWindow } from '../../shared/shopClock.js';
import { auditRpcArguments } from '../../shared/requestContext.js';

export type PaymentMethod = 'Cash' | 'Card' | 'Custom Order';
export type TransactionStatus = 'completed' | 'voided';

export interface TransactionItem {
  itemId?: string | undefined;
  name: string;
  quantity: number;
  /**
   * The rate actually charged for this line — NOT necessarily the catalogue
   * price. The till can override a line's rate, and the sale RPC stores what it
   * is given rather than re-pricing from the catalogue.
   */
  unitPrice: number;
  /**
   * Discount applied to this line alone, in currency. Optional to match the
   * contract: the RPC defaults it to 0, and a caller that predates per-line
   * discounts is still correct. The read mapper always emits it, so on a
   * response it is present — the optionality describes the wire, not the row.
   */
  lineDiscount?: number | undefined;
}

export interface TransactionRecord {
  id: string;
  branchId: string;
  status: TransactionStatus;
  items: TransactionItem[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paymentMethod: PaymentMethod;
  paymentAmount: number;
  /** Empty string for an anonymous walk-in sale. */
  customer: string;
  customerId?: string | undefined;
  date: string;
}

export interface TransactionInput {
  items: TransactionItem[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paymentMethod: PaymentMethod;
  paymentAmount: number;
  /**
   * Identifies this one checkout attempt. Replaying the same value returns the
   * original transaction instead of creating a second sale, which is what stops a
   * double-click or a retry after a dropped response from charging twice.
   */
  idempotencyKey: string;
  /** Optional: a retail sale is legitimately anonymous. */
  customer?: string | undefined;
  customerId?: string | undefined;
  customerPhone?: string | undefined;
  customerEmail?: string | undefined;
  allowDuplicateCustomer?: boolean | undefined;
}

const transactionSelect =
  'id, branch_id, status, subtotal, discount, tax, total, payment_method, customer, customer_id, created_at';

async function loadItems(supabase: SupabaseClient, transactionIds: string[]): Promise<Map<string, TransactionItem[]>> {
  const result = new Map<string, TransactionItem[]>();
  if (transactionIds.length === 0) return result;
  const rows = await loadInChunks(transactionIds, async (chunk) => {
    const { data, error } = await supabase
      .from('sales_transaction_items')
      .select('transaction_id, inventory_item_id, name, quantity, unit_price, line_discount')
      .in('transaction_id', chunk)
      .order('id');
    if (error) {
      throw new AppError(
        503,
        'TRANSACTION_ITEMS_LOOKUP_FAILED',
        "We couldn't read the items on these sales. Please try again. If it keeps happening, contact your administrator.",
      );
    }
    return data;
  });
  for (const row of rows) {
    const items = result.get(String(row.transaction_id)) ?? [];
    items.push({
      itemId: row.inventory_item_id ? String(row.inventory_item_id) : undefined,
      name: String(row.name),
      quantity: Number(row.quantity),
      unitPrice: Number(row.unit_price),
      // The column is `not null default 0`; the fallback covers a row read
      // through a path that did not select it.
      lineDiscount: Number(row.line_discount ?? 0),
    });
    result.set(String(row.transaction_id), items);
  }
  return result;
}

async function loadPaymentAmounts(supabase: SupabaseClient, transactionIds: string[]): Promise<Map<string, number>> {
  const amounts = new Map<string, number>();
  if (transactionIds.length === 0) return amounts;
  const rows = await loadInChunks(transactionIds, async (chunk) => {
    const { data, error } = await supabase
      .from('payments')
      .select('transaction_id, amount')
      .in('transaction_id', chunk)
      .eq('status', 'captured');
    if (error) {
      throw new AppError(
        503,
        'PAYMENTS_LOOKUP_FAILED',
        "We couldn't read the payments for these sales. Please try again. If it keeps happening, contact your administrator.",
      );
    }
    return data;
  });
  for (const row of rows) amounts.set(String(row.transaction_id), Number(row.amount));
  return amounts;
}

async function mapTransactions(
  supabase: SupabaseClient,
  rows: Record<string, unknown>[],
  // Rendering only in Phase 1; the read is not branch-scoped until Phase 3.
  branchId?: string,
): Promise<TransactionRecord[]> {
  const ids = rows.map((row) => String(row.id));
  const [items, payments, timeZone] = await Promise.all([
    loadItems(supabase, ids),
    loadPaymentAmounts(supabase, ids),
    getShopTimeZone(supabase, branchId),
  ]);
  return rows.map((row) => ({
    id: String(row.id),
    branchId: String(row.branch_id),
    status: String(row.status) as TransactionStatus,
    items: items.get(String(row.id)) ?? [],
    subtotal: Number(row.subtotal),
    discount: Number(row.discount),
    tax: Number(row.tax),
    total: Number(row.total),
    paymentMethod: String(row.payment_method) as PaymentMethod,
    paymentAmount: payments.get(String(row.id)) ?? 0,
    // Empty string, never null: the column is `not null default ''` so an
    // anonymous sale reads as "no customer" rather than as a missing field.
    customer: String(row.customer ?? ''),
    customerId: row.customer_id ? String(row.customer_id) : undefined,
    // The shop's calendar day. A sale rung up at 07:00 local is stored as the
    // previous day in UTC and used to read back as one.
    date: toShopDateKey(String(row.created_at), timeZone),
  }));
}

export async function listTransactions(
  supabase: SupabaseClient,
  params: PaginationParams,
  branchId: string | null,
  /** `true` reads the archive instead of the live history. */
  archived = false,
): Promise<PaginatedResponse<TransactionRecord>> {
  const { start, end } = calculateRange(params.page, params.limit);
  /*
   * A branch's till history is its own. `count: 'exact'` keeps `total` the
   * filtered count, so the pager is honest for this branch's rows.
   *
   * The archived predicate is not optional and has no third state: a receipt is
   * either in the history or in the archive, never both and never neither. That
   * is what makes `archived: true` a view of the same list rather than a second
   * endpoint, and it is why the two branches are written as one ternary — a query
   * that forgot both would show archived rows as if they were live.
   *
   * Archived rows are still counted by analytics and exports, which read this
   * table directly rather than through the list — see `archiveTransaction`.
   */
  let base = supabase
    .from('sales_transactions')
    .select(transactionSelect, { count: 'exact' });
  if (branchId) base = base.eq('branch_id', branchId);
  const { data, error, count } = await (archived
    ? base.not('archived_at', 'is', null)
    : base.is('archived_at', null))
    .order('created_at', { ascending: false })
    .range(start, end);
  if (error) throw new AppError(503, 'TRANSACTIONS_LOOKUP_FAILED', 'Transactions could not be loaded.');
  const transactions = await mapTransactions(supabase, data, branchId ?? undefined);
  return createPaginatedResponse(transactions, count ?? 0, params.page, params.limit);
}

export async function getTransaction(supabase: SupabaseClient, id: string, branchId?: string): Promise<TransactionRecord> {
  let query = supabase.from('sales_transactions').select(transactionSelect).eq('id', id);
  if (branchId) query = query.eq('branch_id', branchId);
  const { data, error } = await query.maybeSingle();
  if (error || !data) throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'The transaction was not found.');
  const [transaction] = await mapTransactions(supabase, [data], branchId ?? undefined);
  return transaction as TransactionRecord;
}

/**
 * Finds the sale a checkout attempt committed under `key`, if it committed at all.
 *
 * This exists to answer one question the cashier cannot otherwise answer: **did
 * my sale actually go through?** When a checkout fails without a verdict — the
 * connection dropped, the request timed out, the API answered 5xx after the
 * write landed — the till genuinely cannot tell whether the customer was
 * charged, and the natural response is to ring the sale up again. The
 * idempotency key makes that retry safe; this lookup makes it *unnecessary*,
 * because it can say what actually happened.
 *
 * Returns `null` when no sale carries the key, which is a normal answer rather
 * than an error — the caller renders it as "nothing was written, safe to retry".
 * A genuine lookup failure is different, and throws: reporting a database outage
 * as "no sale" is the one wrong answer, because it would invite a second charge.
 */
export async function findTransactionByIdempotencyKey(
  supabase: SupabaseClient,
  key: string,
  branchId: string | null,
): Promise<TransactionRecord | null> {
  let query = supabase
    .from('sales_transactions')
    .select(transactionSelect)
    .eq('idempotency_key', key);
  if (branchId) query = query
    // Scoped, so a guessed key from one branch cannot reveal another branch's
    // sale. The key is a uuid and unguessable, but a lookup that returns another
    // shop's receipt is still the wrong answer to give.
    .eq('branch_id', branchId);
  const { data, error } = await query.maybeSingle();
  if (error) throw new AppError(503, 'TRANSACTION_LOOKUP_FAILED', 'The checkout could not be verified.');
  if (!data) return null;
  const [transaction] = await mapTransactions(supabase, [data], branchId ?? undefined);
  return transaction as TransactionRecord;
}

/**
 * The structured context the RPC attaches when stock runs short.
 *
 * The shape itself lives in `@printsync/shared-types` so the API that raises it
 * and the POS that renders it share one definition; this re-export keeps the
 * service's own surface unchanged.
 */
export type { InsufficientStockDetails };

function isInsufficientStockDetails(value: unknown): value is InsufficientStockDetails {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.itemId === 'string' &&
    typeof candidate.itemName === 'string' &&
    typeof candidate.available === 'number' &&
    typeof candidate.requested === 'number'
  );
}

/**
 * Turns an RPC failure into the right HTTP outcome.
 *
 * A stock shortfall is not a bad request — it was well formed and would have
 * succeeded a minute earlier — so it is a 409, and it carries the numbers the POS
 * needs to point at the offending cart line rather than showing a bare banner.
 */
function mapCreateFailure(error: { code?: string | null; message?: string; details?: string | null } | null): AppError {
  const message = databaseFailureMessage(error, 'The transaction could not be created. Please try again.', 'pos_create_sale');

  if (typeof error?.details === 'string' && error.details.length > 0) {
    try {
      const parsed: unknown = JSON.parse(error.details);
      if (isInsufficientStockDetails(parsed)) {
        return new AppError(409, 'INSUFFICIENT_STOCK', message, parsed);
      }
    } catch {
      // `details` is not always ours — Postgres also puts constraint names there.
      // A parse failure simply means "no structured context".
    }
  }

  return new AppError(error?.code === 'P0001' ? 400 : 503, 'TRANSACTION_CREATE_FAILED', message);
}

export async function createTransaction(
  supabase: SupabaseClient,
  input: TransactionInput,
  actorId: string,
  branchId: string,
): Promise<TransactionRecord> {
  const { data, error } = await supabase.rpc('pos_create_sale', { p_args: {
    p_subtotal: input.subtotal,
    p_discount: input.discount,
    p_tax: input.tax,
    p_total: input.total,
    p_payment_method: input.paymentMethod,
    p_received_amount: input.paymentAmount,
    p_created_by: actorId,
    p_items: input.items,
    p_idempotency_key: input.idempotencyKey,
    // Optional on the way in — a walk-in sale has no customer, and the RPC
    // defaults both parameters to null.
    p_customer: input.customer ?? null,
    p_customer_id: input.customerId ?? null,
    // The RPC writes the `transaction.created` audit row inside the same
    // transaction, so a sale can no longer commit with its audit row lost. A
    // replayed key writes none: nothing moved, and the original attempt has one.
    // The branch rides along in the helper's result: it is the branch that rings up
    // the sale, the branch whose stock is deducted, and the branch on the audit row.
    // Required by the RPC as of 20261002000400.
    ...auditRpcArguments(branchId),
  }, p_phone: input.customerPhone ?? null, p_email: input.customerEmail ?? null, p_allow_duplicate: input.allowDuplicateCustomer ?? false });
  if (error || !data) throw mapCreateFailure(error);
  try {
    return await getTransaction(supabase, String((data as Record<string, unknown>).id), branchId);
  } catch {
    // The RPC may already have committed. A 5xx makes the till reconcile the
    // idempotency key instead of treating this read failure as a declined sale.
    throw new AppError(503, 'TRANSACTION_READ_AFTER_COMMIT_FAILED', 'The sale was recorded, but its details could not be loaded. Checking the sale status.');
  }
}

export async function voidTransaction(supabase: SupabaseClient, id: string, actorId: string, branchId: string): Promise<TransactionRecord> {
  /*
   * The branch is enforced inside the RPC as of `20261011000200`: the `for update`
   * select carries `and branch_id = p_branch_id`, so a sale belonging to another
   * branch is never locked and falls through to the same refusal a missing id
   * gets. That replaced a pre-check here, which was check-then-act across two
   * round trips and had to be repeated at every call site.
   */
  const { data, error } = await supabase.rpc('void_transaction', {
    p_transaction_id: id,
    p_voided_by: actorId,
    // `p_branch_id` arrives with the audit arguments below — see the note in
    // `deleteOrder`. It scopes the `for update` lock AND is written on the audit
    // row, so one value serves both and is supplied once.
    ...auditRpcArguments(branchId),
  });
  if (error || !data) {
    // Same split as the order writes: the RPC's own refusal is shown, a Postgres
    // fault is logged and answered with a sentence. See `shared/databaseErrors.ts`.
    throw new AppError(
      400,
      'TRANSACTION_VOID_FAILED',
      databaseFailureMessage(error, 'The transaction could not be voided. Please try again.', 'void_transaction'),
    );
  }
  return getTransaction(supabase, String((data as Record<string, unknown>).id), branchId);
}

/**
 * Permanently removes a sale from the branch's history.
 *
 * Voiding is a *reversal*: the record stays and is marked `voided`, which is what
 * lets the counter reprint the slip proving which sale was undone. This is the
 * other thing a shop needs — taking a receipt out of the list altogether, so a
 * history does not accumulate every mistake ever rung up.
 *
 * ### A sale that is still live is reversed on the way out
 *
 * A `completed` sale has money behind it and has already taken stock off the
 * shelf. Erasing the row on its own would delete the only record of both and
 * leave the stock deducted forever, so the sale is **voided first** — the same
 * `void_transaction` the till's own reversal uses, which puts the stock back,
 * voids the payment and writes a `transaction.voided` audit row.
 *
 * The user sees one action ("delete this receipt"), and that is the point: the
 * reversal is not something they should have to remember to do first. But it is
 * not skipped either, because a shop whose inventory silently loses units every
 * time a mistake is deleted has a worse problem than a two-step dialog.
 *
 * The two writes are deliberately **not** wrapped in a new RPC. If the delete
 * fails after the void succeeded, the sale is left `voided` — stock already
 * correct, the record still present and still deletable — so the retry is simply
 * "delete it again". That is a safe resting place, and it is worth the second
 * call rather than adding an RPC for one caller. Note that the `transaction.voided`
 * audit row survives the delete: `audit_logs` is not foreign-keyed to the sale, so
 * the trail of what was reversed outlives the record itself.
 *
 * ### Why the delete itself is a plain statement and not an RPC
 *
 * `sales_transaction_items` and `payments` both reference the parent with
 * `on delete cascade` (20260910001100), so one statement removes the sale and its
 * children together. There is no multi-step write left for an RPC to make atomic
 * once the reversal has happened.
 *
 * The branch is checked first because the delete arrives with an id alone and
 * `.delete()` on the id would otherwise reach any branch's row — the same shape
 * as `voidTransaction` and `deleteOrder`.
 */
export async function deleteTransaction(
  supabase: SupabaseClient,
  id: string,
  actorId: string,
  branchId: string,
): Promise<void> {
  const { data: owned, error: lookupError } = await supabase
    .from('sales_transactions')
    .select('id, status')
    .eq('id', id)
    .eq('branch_id', branchId)
    .maybeSingle();
  if (lookupError) {
    throw new AppError(
      503,
      'TRANSACTIONS_LOOKUP_FAILED',
      "We couldn't read this sale. Please try again. If it keeps happening, contact your administrator.",
    );
  }
  if (!owned) throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'The transaction was not found.');

  /*
   * Reverse it first if it is still live. `void_transaction` refuses anything not
   * `completed`, so this is skipped for a sale that has already been voided —
   * which is also the state a half-finished delete leaves behind.
   */
  if (String((owned as Record<string, unknown>).status) === 'completed') {
    const { data: voided, error: voidError } = await supabase.rpc('void_transaction', {
      p_transaction_id: id,
      p_voided_by: actorId,
      // `p_branch_id` arrives with the audit arguments below — see the note in
      // `deleteOrder`.
      ...auditRpcArguments(branchId),
    });
    if (voidError || !voided) {
      // The sale is NOT deleted. Deleting it now would erase a live sale's only
      // record and leave its stock deducted — the one outcome this whole path
      // exists to prevent — so the failure is surfaced instead.
      throw new AppError(
        400,
        'TRANSACTION_DELETE_FAILED',
        "We couldn't reverse this sale, so it was not deleted. Please try again. If it keeps happening, contact your administrator.",
      );
    }
  }

  const { error } = await supabase.from('sales_transactions').delete().eq('id', id).eq('branch_id', branchId);
  if (error) {
    throw new AppError(
      400,
      'TRANSACTION_DELETE_FAILED',
      "We couldn't delete this sale. It has been reversed and is still in the history — please try again. If it keeps happening, contact your administrator.",
    );
  }
}

/**
 * Takes a receipt off the history without destroying it.
 *
 * ### Why this is not `deleteTransaction`
 *
 * Deleting a sale reverses it first, which returns the stock it consumed. That is
 * right when the sale was a mistake — but the shop asked to clear out *piled-up
 * receipts*, which are real sales whose goods went out months ago. Returning that
 * stock would put goods back on a shelf they are not on, silently, and the only
 * clue would be an inventory count that nobody can reconcile.
 *
 * A real delete also drops the sale out of revenue, because `totalCompletedSales`
 * counts rows that exist. Tidying a list should not change a shop's sales figures.
 *
 * So this sets a flag instead. The sale keeps its stock exactly as it is, is
 * excluded from `listTransactions`, and still counts in analytics, reporting and
 * exports — because those read `sales_transactions` directly rather than through
 * this list. Nothing is destroyed, so it can be brought back.
 *
 * Branch-scoped first, because the id arrives alone — the same shape as the delete
 * and the void.
 */
export async function archiveTransaction(
  supabase: SupabaseClient,
  id: string,
  branchId: string,
): Promise<void> {
  const { data: owned, error: lookupError } = await supabase
    .from('sales_transactions')
    .select('id')
    .eq('id', id)
    .eq('branch_id', branchId)
    .maybeSingle();
  if (lookupError) {
    throw new AppError(
      503,
      'TRANSACTIONS_LOOKUP_FAILED',
      "We couldn't read this sale. Please try again. If it keeps happening, contact your administrator.",
    );
  }
  if (!owned) throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'The transaction was not found.');

  // Re-archiving just refreshes the timestamp rather than failing, so a double
  // click is harmless.
  const { error } = await supabase
    .from('sales_transactions')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id)
    .eq('branch_id', branchId);
  if (error) {
    throw new AppError(
      400,
      'TRANSACTION_ARCHIVE_FAILED',
      "We couldn't archive this receipt. Please try again. If it keeps happening, contact your administrator.",
    );
  }
}

/**
 * Puts an archived receipt back in the history.
 *
 * The counterpart of `archiveTransaction`, and the reason archiving is not just a
 * delete with extra steps: nothing was destroyed, so the flag can simply be
 * cleared. Only the flag is written — stock and revenue were never touched, so
 * there is nothing to put back.
 *
 * Idempotent: restoring a receipt that is not archived clears a null, which is a
 * no-op rather than an error, so a double click is harmless.
 *
 * Branch-scoped first, because the id arrives alone.
 */
export async function restoreTransaction(
  supabase: SupabaseClient,
  id: string,
  branchId: string,
): Promise<void> {
  const { data: owned, error: lookupError } = await supabase
    .from('sales_transactions')
    .select('id')
    .eq('id', id)
    .eq('branch_id', branchId)
    .maybeSingle();
  if (lookupError) {
    throw new AppError(
      503,
      'TRANSACTIONS_LOOKUP_FAILED',
      "We couldn't read this sale. Please try again. If it keeps happening, contact your administrator.",
    );
  }
  if (!owned) throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'The transaction was not found.');

  const { error } = await supabase
    .from('sales_transactions')
    .update({ archived_at: null })
    .eq('id', id)
    .eq('branch_id', branchId);
  if (error) {
    throw new AppError(
      400,
      'TRANSACTION_RESTORE_FAILED',
      "We couldn't put this receipt back. Please try again. If it keeps happening, contact your administrator.",
    );
  }
}

export async function exportTransactions(
  supabase: SupabaseClient,
  branchId: string,
  /** A window to narrow the export to, or omitted for the whole history. */
  window?: ShopDayWindow,
): Promise<TransactionRecord[]> {
  // Ascending then reversed — newest first, as before, but stable while the
  // till is running. See the matching comment in `exportOrders`.
  const rows = await fetchAllPages(async (start, end) => {
    let query = supabase
      .from('sales_transactions')
      .select(transactionSelect)
      .eq('branch_id', branchId);
    if (window) query = query.gte('created_at', window.from).lte('created_at', window.to);
    const { data, error } = await query
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(start, end);
    if (error) {
      throw new AppError(
        503,
        'TRANSACTIONS_LOOKUP_FAILED',
        "We couldn't read the sales for this export. Please try again. If it keeps happening, contact your administrator.",
      );
    }
    return data;
  });
  return mapTransactions(supabase, [...rows].reverse(), branchId);
}

/**
 * Status and total only, for the totals shown on the Settings page.
 *
 * ⚠ Deliberately **not** filtered to `completed` here. The rule that decides
 * which sales count as revenue lives in one place (`totalCompletedSales`), and
 * pushing it into the query as well would be the second implementation this
 * design exists to avoid — the kind that lets a total quietly disagree with the
 * dashboard.
 */
export async function listSaleTotals(
  supabase: SupabaseClient,
  branchId: string,
  window?: ShopDayWindow,
): Promise<Array<{ status: string; total: number }>> {
  return fetchAllPages(async (start, end) => {
    let query = supabase.from('sales_transactions').select('status, total').eq('branch_id', branchId);
    if (window) query = query.gte('created_at', window.from).lte('created_at', window.to);
    const { data, error } = await query.order('id', { ascending: true }).range(start, end);
    if (error) {
      throw new AppError(
        503,
        'TRANSACTIONS_LOOKUP_FAILED',
        "We couldn't read the sales totals. Please try again. If it keeps happening, contact your administrator.",
      );
    }
    return data.map((row) => ({ status: String(row.status), total: Number(row.total) }));
  });
}
