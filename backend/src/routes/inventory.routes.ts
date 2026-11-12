import { Router, type Request } from 'express';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import {
  adjustInventoryStock,
  createInventoryItem,
  deleteInventoryItem,
  listInventory,
  updateInventoryItem,
} from '../modules/inventory/inventory.service.js';
import { AppError } from '../shared/errors.js';
import { sendSuccess } from '../shared/apiResponse.js';
import { scopeFromRequest, writeBranchFromRequest } from '../shared/branchScope.js';
import { isAllowedStoredImageUrl } from '../shared/imageUrlPolicy.js';
import { env } from '../config/env.js';
import { writeAuditLog } from '../services/auditLogService.js';
import { publishDataChange } from '../services/domainEventBus.js';
import { completeInventoryImageUpload, prepareInventoryImageUpload } from '../services/inventoryAssetService.js';
import { paginationQuerySchema } from '../shared/pagination.js';

export const inventoryRouter = Router();

const uomSchema = z.object({ name: z.string().trim().min(1).max(32) });
const uomUpdateSchema = z.object({ name: z.string().trim().min(1).max(32) }).strict();
const inventoryCategorySchema = z.object({ name: z.string().trim().min(1).max(64) });
const inventoryCategoryUpdateSchema = inventoryCategorySchema.strict();

inventoryRouter.get('/uoms', authenticate, requirePermission('inventory.read'), async (_request, response) => {
  const { data, error } = await getSupabase().from('uoms').select('id, name').order('name');
  if (error || !data) throw new AppError(503, 'UOM_LOOKUP_FAILED', 'Units of measure could not be loaded.');
  sendSuccess(response, data);
});

inventoryRouter.post('/uoms', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const parsed = uomSchema.safeParse(request.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_UOM_REQUEST', 'Enter a unit name up to 32 characters.');
  const { data, error } = await getSupabase().from('uoms').insert({ name: parsed.data.name }).select('id, name').single();
  if (error || !data) {
    if (error?.code === '23505') throw new AppError(409, 'UOM_ALREADY_EXISTS', 'A unit with this name already exists.');
    throw new AppError(400, 'UOM_CREATE_FAILED', 'The unit of measure could not be created.');
  }
  response.status(201).json({ data });
});

inventoryRouter.patch('/uoms/:id', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const parsed = uomUpdateSchema.safeParse(request.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_UOM_REQUEST', 'Enter a UOM name up to 32 characters.');
  const id = request.params.id;
  if (typeof id !== 'string' || !z.string().uuid().safeParse(id).success) {
    throw new AppError(400, 'INVALID_UOM_ID', 'The unit of measure id is invalid.');
  }
  const { data, error } = await getSupabase().from('uoms')
    .update(parsed.data)
    .eq('id', id)
    .select('id, name')
    .maybeSingle();
  if (error) {
    if (error.code === '23505') throw new AppError(409, 'UOM_ALREADY_EXISTS', 'A unit with this name already exists.');
    throw new AppError(400, 'UOM_UPDATE_FAILED', 'The unit of measure could not be updated.');
  }
  if (!data) throw new AppError(404, 'UOM_NOT_FOUND', 'The unit of measure was not found.');
  if (request.auth) {
    await writeAuditLog(getSupabase(), {
      actorId: request.auth.user.id,
      action: 'uom.renamed',
      entityType: 'uom',
      entityId: id,
      metadata: { name: data.name },
    });
  }
  await publishDataChange(null, 'inventory');
  sendSuccess(response, data);
});

inventoryRouter.delete('/uoms/:id', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const id = request.params.id;
  if (typeof id !== 'string' || !z.string().uuid().safeParse(id).success) {
    throw new AppError(400, 'INVALID_UOM_ID', 'The unit of measure id is invalid.');
  }
  const supabase = getSupabase();
  const { data: existing, error: lookupError } = await supabase.from('uoms').select('id, name').eq('id', id).maybeSingle();
  if (lookupError) throw new AppError(503, 'UOM_LOOKUP_FAILED', 'The unit of measure could not be checked before deletion.');
  if (!existing) throw new AppError(404, 'UOM_NOT_FOUND', 'The unit of measure was not found.');

  const { data: deleted, error } = await supabase.from('uoms').delete().eq('id', id).select('id').maybeSingle();
  if (error) {
    if (error.code === '23503') {
      throw new AppError(409, 'UOM_IN_USE', 'This unit is assigned to inventory items and cannot be deleted. Disable it to prevent future use.');
    }
    throw new AppError(400, 'UOM_DELETE_FAILED', 'The unit of measure could not be deleted.');
  }
  if (!deleted) throw new AppError(404, 'UOM_NOT_FOUND', 'The unit of measure was not found.');
  if (request.auth) {
    await writeAuditLog(supabase, {
      actorId: request.auth.user.id,
      action: 'uom.deleted',
      entityType: 'uom',
      entityId: id,
      metadata: { name: existing.name },
    });
  }
  await publishDataChange(null, 'inventory');
  response.status(204).send();
});

inventoryRouter.get('/categories', authenticate, requirePermission('inventory.read'), async (_request, response) => {
  const { data, error } = await getSupabase().from('inventory_categories').select('id, name').order('name');
  if (error || !data) throw new AppError(503, 'INVENTORY_CATEGORY_LOOKUP_FAILED', 'Inventory categories could not be loaded.');
  sendSuccess(response, data);
});

inventoryRouter.post('/categories', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const parsed = inventoryCategorySchema.safeParse(request.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INVENTORY_CATEGORY_REQUEST', 'Enter a category name up to 64 characters.');
  const { data, error } = await getSupabase().from('inventory_categories').insert({ name: parsed.data.name }).select('id, name').single();
  if (error || !data) {
    if (error?.code === '23505') throw new AppError(409, 'INVENTORY_CATEGORY_ALREADY_EXISTS', 'A category with this name already exists.');
    throw new AppError(400, 'INVENTORY_CATEGORY_CREATE_FAILED', 'The category could not be created.');
  }
  if (request.auth) {
    await writeAuditLog(getSupabase(), {
      actorId: request.auth.user.id,
      action: 'inventory_category.created',
      entityType: 'inventory_category',
      entityId: data.id,
      metadata: { name: data.name },
    });
  }
  await publishDataChange(null, 'inventory');
  response.status(201).json({ data });
});

inventoryRouter.patch('/categories/:id', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const parsed = inventoryCategoryUpdateSchema.safeParse(request.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INVENTORY_CATEGORY_REQUEST', 'Enter a category name up to 64 characters.');
  const id = request.params.id;
  if (typeof id !== 'string' || !z.string().uuid().safeParse(id).success) {
    throw new AppError(400, 'INVALID_INVENTORY_CATEGORY_ID', 'The category id is invalid.');
  }
  const { data, error } = await getSupabase().from('inventory_categories')
    .update(parsed.data)
    .eq('id', id)
    .select('id, name')
    .maybeSingle();
  if (error) {
    if (error.code === '23505') throw new AppError(409, 'INVENTORY_CATEGORY_ALREADY_EXISTS', 'A category with this name already exists.');
    throw new AppError(400, 'INVENTORY_CATEGORY_UPDATE_FAILED', 'The category could not be updated.');
  }
  if (!data) throw new AppError(404, 'INVENTORY_CATEGORY_NOT_FOUND', 'The category was not found.');
  if (request.auth) {
    await writeAuditLog(getSupabase(), {
      actorId: request.auth.user.id,
      action: 'inventory_category.renamed',
      entityType: 'inventory_category',
      entityId: id,
      metadata: { name: data.name },
    });
  }
  await publishDataChange(null, 'inventory');
  sendSuccess(response, data);
});

inventoryRouter.delete('/categories/:id', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const id = request.params.id;
  if (typeof id !== 'string' || !z.string().uuid().safeParse(id).success) {
    throw new AppError(400, 'INVALID_INVENTORY_CATEGORY_ID', 'The category id is invalid.');
  }
  const supabase = getSupabase();
  const { data: existing, error: lookupError } = await supabase.from('inventory_categories').select('id, name').eq('id', id).maybeSingle();
  if (lookupError) throw new AppError(503, 'INVENTORY_CATEGORY_LOOKUP_FAILED', 'The category could not be checked before deletion.');
  if (!existing) throw new AppError(404, 'INVENTORY_CATEGORY_NOT_FOUND', 'The category was not found.');

  const { data: deleted, error } = await supabase.from('inventory_categories').delete().eq('id', id).select('id').maybeSingle();
  if (error) {
    if (error.code === '23503') {
      throw new AppError(409, 'INVENTORY_CATEGORY_IN_USE', 'This category is assigned to inventory items and cannot be deleted. Change those items to another category first.');
    }
    throw new AppError(400, 'INVENTORY_CATEGORY_DELETE_FAILED', 'The category could not be deleted.');
  }
  if (!deleted) throw new AppError(404, 'INVENTORY_CATEGORY_NOT_FOUND', 'The category was not found.');
  if (request.auth) {
    await writeAuditLog(supabase, {
      actorId: request.auth.user.id,
      action: 'inventory_category.deleted',
      entityType: 'inventory_category',
      entityId: id,
      metadata: { name: existing.name },
    });
  }
  await publishDataChange(null, 'inventory');
  response.status(204).send();
});

/**
 * A stock photo link, held to the same rule as a design's artwork — see
 * `shared/imageUrlPolicy.ts`. It is `nullable` because a stock item may
 * legitimately have no photo at all, which is the one way inventory differs
 * from a design (`designs.image_url` is `not null`).
 */
const inventoryImageUrl = z
  .string()
  .trim()
  .refine((value) => isAllowedStoredImageUrl(value, env.SUPABASE_URL), {
    message: 'The stock photo must be an uploaded image or a bundled preview.',
  })
  .nullable()
  .optional();

const itemSchema = z.object({
  sku: z.string().trim().min(1),
  name: z.string().trim().min(1),
  description: z.string().trim().max(2000).optional(),
  category: z.string().trim().min(1).max(64),
  stock: z.number().int().min(0).optional(),
  reorderLevel: z.number().int().min(0),
  price: z.number().min(0),
  costPrice: z.number().min(0).optional(),
  // Optional so a client that predates units keeps working — the column
  // defaults to 'pc'. Bounded because it is rendered inline beside a price, and
  // a 200-character unit is a layout bug rather than a unit.
  uom: z.string().trim().min(1).max(16).optional(),
  imageUrl: inventoryImageUrl,
});

const adjustmentSchema = z.object({
  quantity: z.number().int().refine((value) => value !== 0),
  reason: z.string().trim().min(1),
});

function getSupabase() {
  const supabase = getSupabaseAdminClient();
  if (!supabase) throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  return supabase;
}

function getItemId(request: { params: Record<string, string | string[] | undefined> }): string {
  const id = request.params.id;
  if (!id || Array.isArray(id)) throw new AppError(400, 'INVALID_INVENTORY_ID', 'The inventory item id is invalid.');
  return id;
}

/*
 * The list's query string: pagination, plus an optional low-stock flag.
 *
 * A flag that is on, or absent — never a half-applied one. The Workspace's Low
 * stock card links with `?lowStock=1`, and the list drops the parameter when the
 * user clears the filter rather than sending `false`, so an unrecognised value is
 * a 400 with a message, not a quiet fall back to the unfiltered list. Only `1`
 * and `true` turn the filter on; any other value (including an absent parameter)
 * means "show everything", which is the safe default for a flag.
 */
const listInventoryQuerySchema = paginationQuerySchema.extend({
  lowStock: z
    .string()
    .optional()
    .transform((value) => value === '1' || value === 'true'),
  /*
   * The Workspace's stock card can show both shelves at once, and its rows link
   * here — so this list has to be able to answer for the same scope. It is the
   * read-only exception, checked by `resolveBranchScope`: without
   * `canViewAllBranches` a caller who sends it gets a 403, never a wider answer.
   *
   * Declared here rather than shared with the orders routes because the gate in
   * `scripts/check-branch-source.mjs` pins exemptions per FILE and LINE — one
   * visible entry per route file is the point.
   */
  branch: z.string().optional(),
});

function selectedWriteBranch(request: Request): string {
  const parsed = listInventoryQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new AppError(400, 'INVALID_BRANCH_SELECTION', 'The branch selection is invalid.');
  const branchId = writeBranchFromRequest(request, parsed.data.branch);
  if (request.auth?.profile.branchId !== branchId) {
    throw new AppError(403, 'INVENTORY_CROSS_BRANCH_WRITE_FORBIDDEN', 'Inventory changes are limited to your assigned branch.');
  }
  return branchId;
}

inventoryRouter.get('/', authenticate, requirePermission('inventory.read'), async (request, response) => {
  const parsed = listInventoryQuerySchema.safeParse(request.query);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_INVENTORY_QUERY', 'The inventory filters are invalid.');
  }
  const { lowStock, branch, ...pagination } = parsed.data;
  sendSuccess(
    response,
    await listInventory(getSupabase(), pagination, scopeFromRequest(request, branch).branchId, lowStock),
  );
});

inventoryRouter.post('/', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const parsed = itemSchema.safeParse(request.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INVENTORY_REQUEST', 'The inventory details are invalid.');
  const branchId = selectedWriteBranch(request);
  const item = await createInventoryItem(getSupabase(), branchId, parsed.data);
  await writeAuditLog(getSupabase(), { actorId: request.auth?.user.id, action: 'inventory.created', entityType: 'inventory_item', entityId: item.id, branchId, metadata: { sku: item.sku } });
  await publishDataChange(branchId, 'inventory');
  response.status(201).json({ data: item });
});

inventoryRouter.patch('/:id', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const parsed = itemSchema.omit({ stock: true }).safeParse(request.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INVENTORY_REQUEST', 'The inventory details are invalid.');
  const itemId = getItemId(request);
  const branchId = selectedWriteBranch(request);
  const item = await updateInventoryItem(getSupabase(), itemId, branchId, parsed.data);
  await writeAuditLog(getSupabase(), { actorId: request.auth?.user.id, action: 'inventory.updated', entityType: 'inventory_item', entityId: item.id, branchId, metadata: { sku: item.sku } });
  await publishDataChange(branchId, 'inventory');
  sendSuccess(response, item);
});

inventoryRouter.post('/:id/movements', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const parsed = adjustmentSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) throw new AppError(400, 'INVALID_INVENTORY_MOVEMENT', 'The inventory movement is invalid.');
  const itemId = getItemId(request);
  const branchId = selectedWriteBranch(request);
  const item = await adjustInventoryStock(getSupabase(), itemId, branchId, parsed.data.quantity, parsed.data.reason, request.auth.user.id);
  await writeAuditLog(getSupabase(), { actorId: request.auth.user.id, action: 'inventory.adjusted', entityType: 'inventory_item', entityId: item.id, branchId, metadata: { quantity: parsed.data.quantity, reason: parsed.data.reason } });
  await publishDataChange(branchId, 'inventory');
  sendSuccess(response, item);
});

inventoryRouter.delete('/:id', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const itemId = getItemId(request);
  const branchId = selectedWriteBranch(request);
  await deleteInventoryItem(getSupabase(), itemId, branchId);
  await writeAuditLog(getSupabase(), { actorId: request.auth?.user.id, action: 'inventory.deleted', entityType: 'inventory_item', entityId: itemId, branchId });
  await publishDataChange(branchId, 'inventory');
  response.status(204).send();
});

const assetSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']),
  sizeBytes: z.number().int().positive(),
});
const assetTicketSchema = z.object({ uploadTicket: z.string().min(1).max(4096) });

/**
 * Uploads a stock photo to Storage and returns its URL. It deliberately does
 * **not** publish an `inventory` change: no item row is written here — the caller
 * passes the returned URL into `POST /inventory` or `PATCH /inventory/:id`
 * afterwards. Broadcasting on the upload alone would wake every inventory page
 * for a change no row has taken yet.
 */
inventoryRouter.post('/assets', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const parsed = assetSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) throw new AppError(400, 'INVALID_INVENTORY_ASSET', 'The stock photo is invalid.');
  sendSuccess(response, await prepareInventoryImageUpload(getSupabase(), parsed.data, request.auth.user.id), 201);
});

inventoryRouter.post('/assets/complete', authenticate, requirePermission('inventory.manage'), async (request, response) => {
  const parsed = assetTicketSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) throw new AppError(400, 'INVALID_INVENTORY_ASSET', 'The stock photo is invalid.');
  const asset = await completeInventoryImageUpload(getSupabase(), parsed.data.uploadTicket, request.auth.user.id);
  await writeAuditLog(getSupabase(), {
    actorId: request.auth.user.id,
    action: 'inventory.asset_uploaded',
    entityType: 'inventory_asset',
    metadata: { fileName: asset.fileName, assetType: asset.assetType, assetSizeBytes: asset.assetSizeBytes },
  });
  sendSuccess(response, { imageUrl: asset.imageUrl }, 201);
});
