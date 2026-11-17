import { Router } from 'express';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { getBusinessSettings, updateBusinessSettings } from '../modules/settings/settings.service.js';
import { AppError } from '../shared/errors.js';
import { scopeFromRequest, writeBranchFromRequest } from '../shared/branchScope.js';
import { sendSuccess } from '../shared/apiResponse.js';
import { writeAuditLog } from '../services/auditLogService.js';
import { publishDataChange } from '../services/domainEventBus.js';
import { DEFAULT_BUSINESS_DISPLAY_NAME } from '@printsync/shared-types';

export const settingsRouter = Router();
const branchQuerySchema = z.object({ branch: z.string().optional() });
function selectedBranch(request: Parameters<typeof writeBranchFromRequest>[0], write = false): string {
  const parsed = branchQuerySchema.safeParse((request as { query?: unknown }).query);
  if (!parsed.success) throw new AppError(400, 'INVALID_BRANCH_SELECTION', 'The branch selection is invalid.');
  if (write) return writeBranchFromRequest(request, parsed.data.branch);
  const scope = scopeFromRequest(request, parsed.data.branch);
  if (!scope.branchId) throw new AppError(400, 'BRANCH_REQUIRED_FOR_SETTINGS', 'Choose one branch to view business settings.');
  return scope.branchId;
}

/**
 * Only branch settings that remain editable are accepted. Zod strips unknown
 * legacy keys, so old clients cannot change the fixed company name or currency.
 */
const settingsSchema = z.object({
  /**
   * The shop's printed address, shown on receipts.
   *
   * `''` is accepted and means "print no address line" — a branch that has not
   * filled one in yet must be representable, and it is not the same as omitting the
   * field (which leaves the stored value alone). Multiline is allowed because a
   * Philippine street address with a barangay and landmark naturally wraps, and the
   * receipt renders it with `whitespace-pre-line`.
   */
  address: z.string().trim().max(400).optional(),
  vatRate: z.number().min(0).max(100).optional(),
  quantityDiscountTiers: z.array(z.object({
    minQuantity: z.number().int().min(1).max(100000),
    maxQuantity: z.number().int().min(1).max(100000),
    percent: z.number().min(0).max(100),
  })).max(20).refine((tiers) => tiers.every((tier) => tier.maxQuantity >= tier.minQuantity), 'Invalid quantity range.')
    .refine((tiers) => tiers.every((tier, index) => tiers.slice(index + 1).every((other) => tier.maxQuantity < other.minQuantity || other.maxQuantity < tier.minQuantity)), 'Quantity ranges cannot overlap.').optional(),
  buyXGetOneThreshold: z.number().int().min(1).max(100000).optional(),
});

function getSupabase() {
  const supabase = getSupabaseAdminClient();
  if (!supabase) throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  return supabase;
}

/**
 * The branch whose settings this request is about.
 *
 * Always the signed-in user's own branch — read from the auth context, never from
 * the query string or body. Phase 1 has one settings row per branch, so a
 * caller-supplied branch id would let any staff member read or rewrite another
 * branch's address and POS defaults.
 *
 * Moved to `shared/branchContext.ts` when Phase 2 gave the same requirement to
 * every operational route; it is imported at the top of this file. The shared
 * module's doc comment carries the full reasoning, including why an account with
 * no branch is a 403 rather than a default.
 */

settingsRouter.get('/', authenticate, requirePermission('settings.read'), async (request, response) => {
  sendSuccess(response, await getBusinessSettings(getSupabase(), selectedBranch(request)));
});

settingsRouter.patch('/', authenticate, requirePermission('settings.manage'), async (request, response) => {
  const parsed = settingsSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) throw new AppError(400, 'INVALID_SETTINGS_REQUEST', 'The business settings are invalid.');
  const branchId = selectedBranch(request, true);
  const settings = await updateBusinessSettings(getSupabase(), branchId, parsed.data, request.auth.user.id);
  await writeAuditLog(getSupabase(), {
    actorId: request.auth.user.id,
    action: 'settings.business_updated',
    entityType: 'business_settings',
    // The audit row names the branch, not the surrogate id. `entityId` used to be
    // the literal '1' because there was one row; with one row per branch that
    // value is no longer meaningful, and the branch is what a person reading the
    // log is actually looking for.
    entityId: branchId,
    metadata: { businessName: DEFAULT_BUSINESS_DISPLAY_NAME, branchId },
  });
  // Address, VAT, and discount settings affect receipts and POS behavior.
  await publishDataChange(branchId, 'settings');
  sendSuccess(response, settings);
});
