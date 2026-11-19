import type { SupabaseClient } from '@supabase/supabase-js';
import type { InventoryItem, PaginationParams, PaginatedResponse } from '@printsync/shared-types';
import { AppError } from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import { calculateRange, createPaginatedResponse, fetchAllPages } from '../../shared/pagination.js';
import { loadInChunks } from '../../shared/chunkedQuery.js';

/**
 * Re-exported so existing importers keep their path, but the shape itself now
 * comes from the contract.
 *
 * This file used to declare its own `InventoryItem`. Nothing imported it — every
 * consumer took the shared type — so it was a silent second copy of a contract
 * that is supposed to exist once, and it had already drifted: adding `uom` to
 * `packages/shared-types` changed the contract and left this copy behind, which
 * is what made `tsc` reject the mapper below. A duplicate definition that nobody
 * imports is still a duplicate that can disagree.
 */
export type { InventoryItem };

export interface InventoryInput {
  sku: string;
  name: string;
  description?: string | undefined;
  category: string;
  stock?: number | undefined;
  reorderLevel: number;
  price: number;
  costPrice?: number | undefined;
  /** Defaults to 'pc' on create; on update, omitted means "leave it alone". */
  uom?: string | undefined;
  imageUrl?: string | null | undefined;
}

type InventoryWriteError = {
  code?: string;
  constraint?: string;
  table?: string;
};

/** Convert common database rejections to accurate, safe form feedback. */
function inventoryWriteFailure(operation: 'create' | 'update', error: InventoryWriteError): AppError {
  if (error.code === '23505') {
    return new AppError(409, 'INVENTORY_SKU_ALREADY_EXISTS', 'An inventory item with this SKU already exists in this branch.');
  }
  if (error.code === '23503') {
    return new AppError(400, 'INVALID_INVENTORY_REFERENCE', 'The selected category or unit is no longer available. Reload the form and try again.');
  }
  if (error.code === '23514' || error.code === '22P02') {
    return new AppError(400, 'INVALID_INVENTORY_DETAILS', 'Some inventory details are invalid. Check the values and try again.');
  }

  // Keep database messages and submitted values out of both logs and responses.
  // The safe identifiers are enough to distinguish schema/constraint failures.
  logger.error('Inventory database write failed', {
    operation,
    code: error.code,
    constraint: error.constraint,
    table: error.table,
  });
  return new AppError(
    503,
    operation === 'create' ? 'INVENTORY_CREATE_UNAVAILABLE' : 'INVENTORY_UPDATE_UNAVAILABLE',
    'The inventory service could not save this item. Try again, and contact an administrator if it continues.',
  );
}

function toItem(row: Record<string, unknown>): InventoryItem {
  return {
    id: String(row.id),
    sku: String(row.sku),
    name: String(row.name),
    description: String(row.description ?? ''),
    category: String(row.category),
    stock: Number(row.stock),
    reorderLevel: Number(row.reorder_level),
    price: Number(row.price),
    costPrice: Number(row.cost_price ?? 0),
    // The column is `not null default 'pc'`, so this only guards a row read
    // through a path that did not select it. Falling back to the same default
    // keeps the contract's non-null promise rather than leaking an undefined.
    uom: row.uom ? String(row.uom) : 'pc',
    imageUrl: row.image_url ? String(row.image_url) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    branchId: String(row.branch_id),
    branchName: String((row.branches as Record<string, unknown> | null)?.name ?? ''),
  };
}

export async function listInventory(
  supabase: SupabaseClient,
  params: PaginationParams,
  branchId: string | null,
  lowStock = false,
): Promise<PaginatedResponse<InventoryItem>> {
  const { start, end } = calculateRange(params.page, params.limit);
  /*
   * `count: 'exact'` makes `total` the *filtered* count: PostgREST applies the
   * filter to the counted query, not merely to the rows it returns. That is the
   * same rule Phase 4 put on `GET /orders`, and it is what keeps the pager honest
   * when the Low stock card opens this list — a total that counted the whole table
   * would offer pages that cannot exist.
   *
   * The low-stock predicate is `stock <= reorder_level`. PostgREST cannot compare
   * two columns through its filter DSL, so the expression is materialised as the
   * generated column `is_low_stock` (migration
   * 20260924000300_inventory_low_stock_flag.sql), which is exactly what
   * `get_orders_summary` counts. That is why this list's low-stock total and the
   * summary's `lowStock` field must always agree — and the live cross-check
   * asserts they do.
   *
   * Both filters are applied because a branch's Low stock list must count its own
   * shelf: the same `is_low_stock` flag exists per branch, and the summary is now
   * branch-scoped too.
   */
  let query = supabase
    .from('inventory_items')
    .select('id, sku, name, description, category, stock, reorder_level, price, cost_price, uom, image_url, created_at, updated_at, branch_id, branches(name)', { count: 'exact' })
    .order('name')
    .order('id');
  /*
   * `null` is the head-office combined view, allowed only through
   * `resolveBranchScope`. Writes do not call this list function; inventory routes
   * resolve one explicit target through `writeBranchFromRequest`, which lets
   * admins select a branch and keeps staff on their assigned branch.
   */
  if (branchId) query = query.eq('branch_id', branchId);
  if (lowStock) query = query.eq('is_low_stock', true);
  const { data, error, count } = await query.range(start, end);
  if (error) throw new AppError(503, 'INVENTORY_LOOKUP_FAILED', 'Inventory could not be loaded.');
  return createPaginatedResponse(data.map((row) => toItem(row)), count ?? 0, params.page, params.limit);
}

export async function createInventoryItem(
  supabase: SupabaseClient,
  branchId: string,
  input: InventoryInput,
): Promise<InventoryItem> {
  const { data, error } = await supabase
    .from('inventory_items')
    .insert({
      sku: input.sku,
      name: input.name,
      description: input.description ?? '',
      category: input.category,
      stock: input.stock ?? 0,
      reorder_level: input.reorderLevel,
      price: input.price,
      cost_price: input.costPrice ?? 0,
      uom: input.uom ?? 'pc',
      image_url: input.imageUrl ?? null,
      // Stock is entirely separate per branch, so the item is born into the
      // caller's shelf. A stock item cannot exist without a shop that holds it.
      branch_id: branchId,
    })
    .select('id, sku, name, description, category, stock, reorder_level, price, cost_price, uom, image_url, created_at, updated_at, branch_id')
    .single();
  if (error) throw inventoryWriteFailure('create', error);
  if (!data) {
    logger.error('Inventory insert returned no row', { operation: 'create' });
    throw new AppError(503, 'INVENTORY_CREATE_UNAVAILABLE', 'The inventory service could not confirm that the item was saved. Refresh the list before trying again.');
  }
  return toItem(data);
}

export async function updateInventoryItem(
  supabase: SupabaseClient,
  id: string,
  branchId: string,
  input: Omit<InventoryInput, 'stock'>,
): Promise<InventoryItem> {
  const { data, error } = await supabase
    .from('inventory_items')
    .update({
      sku: input.sku,
      name: input.name,
      ...(input.description !== undefined ? { description: input.description } : {}),
      category: input.category,
      reorder_level: input.reorderLevel,
      price: input.price,
      cost_price: input.costPrice ?? 0,
      // Omitted means "leave the unit alone", matching how `sku` is handled
      // above. Every other field here is written unconditionally, but a unit is
      // not something a caller that has never heard of units should silently
      // reset to the default.
      ...(input.uom !== undefined ? { uom: input.uom } : {}),
      /*
       * The photo follows the same rule: an update that does not mention it
       * leaves it alone. It used to be written as `input.imageUrl ?? null`, so
       * a PATCH that only corrected a price silently wiped the item's photo —
       * one HTTP request with no `imageUrl` key and the picture was gone.
       * Removing it is still possible and still obvious; it is an explicit
       * `imageUrl: null`, which is exactly what the form's Remove Image sends.
       */
      ...(input.imageUrl !== undefined ? { image_url: input.imageUrl } : {}),
    })
    .eq('id', id)
    .eq('branch_id', branchId)
    .select('id, sku, name, description, category, stock, reorder_level, price, cost_price, uom, image_url, created_at, updated_at, branch_id')
    .maybeSingle();
  if (error) throw inventoryWriteFailure('update', error);
  if (!data) throw new AppError(404, 'INVENTORY_NOT_FOUND', 'The inventory item was not found in your branch. Refresh the list and try again.');
  return toItem(data);
}

export async function deleteInventoryItem(supabase: SupabaseClient, id: string, branchId: string): Promise<void> {
  const { error } = await supabase.from('inventory_items').delete().eq('id', id).eq('branch_id', branchId);
  if (error) throw new AppError(404, 'INVENTORY_DELETE_FAILED', 'The inventory item could not be deleted.');
}

export async function adjustInventoryStock(
  supabase: SupabaseClient,
  id: string,
  branchId: string,
  quantity: number,
  reason: string,
  actorId: string,
): Promise<InventoryItem> {
  /*
   * The branch is enforced inside the RPC as of `20261011000200`: the UPDATE
   * carries `and branch_id = p_branch_id`, so an item belonging to another branch
   * matches nothing and falls through to the same refusal a missing id gets.
   *
   * That replaced a pre-check here — a separate `select` before the call — which
   * was check-then-act across two round trips: the item could change branch (or
   * be deleted and re-created) between the check and the adjustment, and every
   * other caller of this RPC had to remember to repeat the check. Passing the
   * branch instead means the refusal cannot be forgotten at a call site.
   */
  const { data, error } = await supabase.rpc('adjust_inventory_stock', {
    p_item_id: id,
    p_quantity: quantity,
    p_reason: reason,
    p_actor_id: actorId,
    p_branch_id: branchId,
  });
  if (error || !data) throw new AppError(400, 'INVENTORY_ADJUSTMENT_FAILED', 'The inventory stock could not be adjusted.');
  return toItem(data as Record<string, unknown>);
}

/**
 * One line of the stock ledger.
 *
 * `quantity` is **signed**: negative is stock leaving. The table's own constraint
 * is `quantity <> 0`, so a movement always means something happened.
 */
export interface StockMovementRecord {
  id: string;
  itemName: string;
  sku: string;
  quantity: number;
  /**
   * The item's level **now** — the owner asked to see how many are on hand.
   *
   * ⚠ Not a running balance: every movement of the same item carries the same
   * number. A true balance would need the quantity before the window opened,
   * which an export of one day does not contain.
   */
  stockOnHand: number;
  reason: string;
  actorName: string | null;
  createdAt: string;
}

/** PostgREST returns a to-one embed as an object; read it defensively. */
function readEmbeddedItem(value: unknown): { name: string; sku: string; stock: number } {
  const row = (value ?? {}) as Record<string, unknown>;
  return {
    name: String(row.name ?? ''),
    sku: String(row.sku ?? ''),
    stock: Number(row.stock ?? 0),
  };
}

/**
 * Who did it, by name.
 *
 * Best-effort on purpose, exactly like the audit log's actor lookup: a failed
 * name read must not hide the ledger. An unresolved id renders as a blank cell
 * rather than failing the download.
 */
async function loadActorNames(supabase: SupabaseClient, actorIds: unknown[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const ids = [...new Set(actorIds.filter((id): id is string => typeof id === 'string' && id !== ''))];
  if (ids.length === 0) return names;
  const rows = await loadInChunks(ids, async (chunk) => {
    const { data, error } = await supabase.from('profiles').select('id, name').in('id', chunk);
    return error ? [] : data;
  });
  for (const row of rows) names.set(String(row.id), String(row.name));
  return names;
}

/**
 * The stock ledger for a window — what went in and out, why, and who did it.
 *
 * This is what "today" means for inventory. The item list is a snapshot and has
 * no history to trim, so a period filter on it would be meaningless; a day's
 * activity is a row in `inventory_movements`.
 *
 * ⚠ `inventory_movements` has **no `branch_id`** — the branch lives on the item.
 * So the branch filter goes through an inner join on `inventory_items`, the same
 * `!inner` embed `analytics.service.ts` uses. Without it, one branch's stock
 * adjustments would appear in another branch's export.
 */
export async function exportStockMovements(
  supabase: SupabaseClient,
  branchId: string,
  from: string,
  to: string,
): Promise<StockMovementRecord[]> {
  const rows = await fetchAllPages(async (start, end) => {
    const { data, error } = await supabase
      .from('inventory_movements')
      .select('id, quantity, reason, actor_id, created_at, inventory_items!inner(name, sku, stock, branch_id)')
      .eq('inventory_items.branch_id', branchId)
      .gte('created_at', from)
      .lte('created_at', to)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(start, end);
    if (error) {
      throw new AppError(
        503,
        'INVENTORY_MOVEMENTS_LOOKUP_FAILED',
        "We couldn't read the stock changes for this export. Please try again. If it keeps happening, contact your administrator.",
      );
    }
    return data;
  });

  const actorNames = await loadActorNames(supabase, rows.map((row) => row.actor_id));
  return rows.map((row) => {
    const item = readEmbeddedItem(row.inventory_items);
    const actorId = row.actor_id ? String(row.actor_id) : '';
    return {
      id: String(row.id),
      itemName: item.name,
      sku: item.sku,
      quantity: Number(row.quantity),
      stockOnHand: item.stock,
      reason: String(row.reason),
      actorName: actorId ? actorNames.get(actorId) ?? null : null,
      createdAt: String(row.created_at),
    };
  });
}

export async function exportInventory(supabase: SupabaseClient, branchId: string): Promise<InventoryItem[]> {
  // `id` breaks ties so the offset paging has a total order — two items are
  // allowed to share a name, and duplicates in the sort key are what make an
  // offset skip a row. Ordering stays alphabetical, as it was.
  const rows = await fetchAllPages(async (start, end) => {
    const { data, error } = await supabase
      .from('inventory_items')
      .select('id, sku, name, description, category, stock, reorder_level, price, cost_price, uom, image_url, created_at, updated_at, branch_id')
      .eq('branch_id', branchId)
      .order('name', { ascending: true })
      .order('id', { ascending: true })
      .range(start, end);
    if (error) {
      throw new AppError(
        503,
        'INVENTORY_LOOKUP_FAILED',
        "We couldn't read the inventory for this export. Please try again. If it keeps happening, contact your administrator.",
      );
    }
    return data;
  });
  return rows.map((row) => toItem(row));
}
