import type { SupabaseClient } from '@supabase/supabase-js';
import type { Customer, PaginationParams, PaginatedResponse } from '@printsync/shared-types';
import { AppError } from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import { calculateRange, createPaginatedResponse } from '../../shared/pagination.js';

export type { Customer };

export interface CustomerInput {
  name: string;
  phone?: string;
  email?: string;
  notes?: string;
}

function toCustomer(row: Record<string, unknown>): Customer {
  return {
    id: String(row.id),
    name: String(row.name),
    phone: String(row.phone ?? ''),
    email: String(row.email ?? ''),
    notes: String(row.notes ?? ''),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function listCustomers(
  supabase: SupabaseClient,
  params: PaginationParams,
  branchId: string,
): Promise<PaginatedResponse<Customer>> {
  const { start, end } = calculateRange(params.page, params.limit);
  const { data, error, count } = await supabase
    .from('customers')
    .select('*', { count: 'exact' })
    // Customers are not shared between branches, so the list is the caller's
    // branch and nothing else. `count: 'exact'` is what keeps the pager honest
    // for that filtered set rather than for the whole table.
    .eq('branch_id', branchId)
    .order('name')
    .range(start, end);
  if (error) throw new AppError(503, 'CUSTOMERS_LOOKUP_FAILED', 'Customers could not be loaded.');
  return createPaginatedResponse(data.map((row) => toCustomer(row)), count ?? 0, params.page, params.limit);
}

/**
 * A customer by id, **within a branch**.
 *
 * The branch is part of the lookup, not a filter applied afterwards: a customer
 * created by Balayan is not addressable from Nasugbu at all, so a guessed uuid
 * returns 404 rather than a row from the other shop. That is the difference
 * between branch separation and branch filtering.
 */
export async function getCustomer(supabase: SupabaseClient, id: string, branchId: string): Promise<Customer> {
  const { data, error } = await supabase
    .from('customers')
    .select('*')
    .eq('id', id)
    .eq('branch_id', branchId)
    .maybeSingle();
  if (error) throw new AppError(503, 'CUSTOMERS_LOOKUP_FAILED', 'The customer could not be loaded.');
  if (!data) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'The customer was not found.');
  return toCustomer(data);
}

export async function createCustomer(supabase: SupabaseClient, branchId: string, input: CustomerInput): Promise<Customer> {
  const { data, error } = await supabase
    .from('customers')
    .insert({
      name: input.name.trim(),
      phone: input.phone?.trim() ?? '',
      email: input.email?.trim() ?? '',
      notes: input.notes?.trim() ?? '',
      // Written from the caller's profile, never from the request body. The
      // column is `not null` with no default, so omitting it is not an option —
      // and it must not be something the client can choose.
      branch_id: branchId,
    })
    .select('*')
    .single();
  /*
   * A write that reached the database and failed is an outage, not a verdict on
   * the details the manager typed. Reporting it as a 400 would send them
   * re-checking a form that was never the problem.
   */
  if (error) throw new AppError(503, 'CUSTOMER_CREATE_FAILED', 'The customer could not be saved because the database is unavailable. Try again in a moment.');
  if (!data) throw new AppError(503, 'CUSTOMER_CREATE_FAILED', 'The customer could not be saved because the database is unavailable. Try again in a moment.');
  return toCustomer(data);
}

export async function updateCustomer(
  supabase: SupabaseClient,
  id: string,
  branchId: string,
  input: CustomerInput,
): Promise<Customer> {
  const { data, error } = await supabase
    .from('customers')
    .update({
      name: input.name.trim(),
      phone: input.phone?.trim() ?? '',
      email: input.email?.trim() ?? '',
      notes: input.notes?.trim() ?? '',
    })
    .eq('id', id)
    // The branch predicate is what stops a Nasugbu staff member editing a
    // Balayan customer by id: the update matches no row and falls through to the
    // 404 below, rather than succeeding against the other shop's record.
    .eq('branch_id', branchId)
    .select('*')
    .single();
  // Same split as create: an outage must not be dressed up as "not found",
  // which would send staff looking for a customer sitting on the screen.
  if (error) throw new AppError(503, 'CUSTOMER_UPDATE_FAILED', 'The customer could not be saved because the database is unavailable. Try again in a moment.');
  if (!data) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'The customer no longer exists.');
  return toCustomer(data);
}

/**
 * How many orders point at this customer.
 *
 * `head: true` makes this an exact count with **no rows transferred**, so it is
 * cheap enough to run while a confirmation dialog opens, and needs no migration.
 *
 * The `orders.customer_id` foreign key is `on delete set null`, so deleting a
 * customer is never blocked by their history — it silently unlinks the orders.
 * The delete flow asks for this number first so the warning can name it.
 */
export async function countOrdersForCustomer(supabase: SupabaseClient, id: string, branchId: string): Promise<number> {
  const { count, error } = await supabase
    .from('orders')
    .select('id', { count: 'exact', head: true })
    .eq('customer_id', id)
    // Scoped for the same reason as the update: the count is shown in a warning
    // about *this* customer, and orders belong to the branch that took them. The
    // customer is already branch-scoped, so this can only ever match its own
    // branch's orders — but stating it keeps the index in use.
    .eq('branch_id', branchId);
  if (error) throw new AppError(503, 'ORDER_COUNT_FAILED', "This customer's order history could not be checked.");
  return count ?? 0;
}

export async function deleteCustomer(supabase: SupabaseClient, id: string, branchId: string): Promise<void> {
  /*
   * `.select('id')` hands back the rows that were actually deleted, which is how
   * "there was nothing to delete" (a verdict — 404) is told apart from "the
   * database refused" (an outage — 503). The previous version reported both as a
   * 400, so a transient fault read as a rejection of the request.
   */
  const { data, error } = await supabase
    .from('customers')
    .delete()
    .eq('id', id)
    .eq('branch_id', branchId)
    .select('id');
  if (error) {
    throw new AppError(503, 'CUSTOMER_DELETE_FAILED', 'The customer could not be deleted because the database is unavailable. Try again in a moment.');
  }
  if (!data || data.length === 0) {
    throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'The customer no longer exists.');
  }
}

/**
 * Escapes the LIKE metacharacters in a name so it is matched literally.
 *
 * `ilike` is a pattern match, so a customer genuinely named `50% Off` would
 * otherwise match every name beginning "50". Postgres uses the backslash as the
 * default escape character, so each metacharacter is prefixed with one.
 */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * The id of the branch customer whose name matches `name`, or `null`.
 *
 * Case- and whitespace-insensitive on purpose. A cashier who types
 * "juan dela cruz" at the till means the "Juan Dela Cruz" the manager added last
 * week, and creating a second row for the same person is exactly the duplicate
 * this lookup exists to prevent. `created_at` orders the match so that, if a
 * branch already carries duplicates, the same one is always chosen.
 */
async function findCustomerIdByName(supabase: SupabaseClient, branchId: string, name: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('customers')
    .select('id')
    .eq('branch_id', branchId)
    .ilike('name', escapeLikePattern(name))
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new AppError(503, 'CUSTOMERS_LOOKUP_FAILED', 'Customers could not be loaded.');
  return data ? String((data as Record<string, unknown>).id) : null;
}

/** The customer a sale should be filed against, and whether this call created it. */
export interface ResolvedCustomer {
  customerId: string;
  /** `true` when the record did not exist and was written by this call. */
  created: boolean;
}

/**
 * Resolves the customer a sale is filed against, creating the record when the
 * till typed a name that is not in the list yet.
 *
 * ### Why the server does this rather than the till
 *
 * The POS lets a cashier type a name instead of picking from the list, and the
 * shop wants that person to become a real customer rather than text on a
 * receipt. The cashier **cannot** create one: the till is operated by `staff`,
 * who hold `customers.read` but not `customers.manage`, so a create from their
 * account is a 403. Resolving here means the sale carries a linked customer
 * without widening what a cashier may do anywhere else in the app.
 *
 * ### An explicit id wins; a blank name resolves to nothing
 *
 * A name the cashier picked from the list arrives as an id and is passed
 * straight through. A retail walk-in with no name is legitimately anonymous, so
 * it resolves to `null` and the sale keeps whatever it was sent — the same
 * "empty means empty" rule the sale RPCs already apply.
 *
 * ### It never fails the sale
 *
 * A lookup or insert that fails is logged and reported as `null`, not thrown.
 * The customer is a convenience: the name is still stored on the sale as text,
 * so nothing is lost by leaving it unlinked, and a sale that has been paid for
 * must never be refused because the customer behind it could not be filed. The
 * caller can still audit a `created: true` result.
 */
export async function resolveCustomerForSale(
  supabase: SupabaseClient,
  branchId: string,
  input: { customerId?: string | undefined; customer?: string | undefined },
): Promise<ResolvedCustomer | null> {
  if (input.customerId) return { customerId: input.customerId, created: false };

  const name = input.customer?.trim() ?? '';
  if (!name) return null;

  try {
    const existingId = await findCustomerIdByName(supabase, branchId, name);
    if (existingId) return { customerId: existingId, created: false };

    const created = await createCustomer(supabase, branchId, { name });
    return { customerId: created.id, created: true };
  } catch (error) {
    logger.warn('Could not link a customer to a sale; the sale keeps the name as text', {
      branchId,
      name,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
