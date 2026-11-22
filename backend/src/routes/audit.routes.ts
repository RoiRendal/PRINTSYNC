import { Router } from 'express';
import { z } from 'zod';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { deleteAuditLog, listAuditLogs } from '../modules/audit/audit.service.js';
import { AppError } from '../shared/errors.js';
import { sendSuccess } from '../shared/apiResponse.js';
import { scopeFromRequest } from '../shared/branchScope.js';

export const auditRouter = Router();

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  action: z.string().trim().min(1).optional(),
  entityType: z.string().trim().min(1).optional(),
  branch: z.string().optional(),
});

function getSupabase() {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  }
  return supabase;
}

auditRouter.use(authenticate, requirePermission('audit.read'));

auditRouter.get('/', async (request, response) => {
  const parsed = querySchema.safeParse(request.query);
  if (!parsed.success) throw new AppError(400, 'INVALID_AUDIT_LOG_QUERY', 'The audit log filters are invalid.');
  const scope = scopeFromRequest(request, parsed.data.branch);
  sendSuccess(
    response,
    await listAuditLogs(getSupabase(), {
      ...parsed.data,
      branchId: request.auth?.profile.branchId ?? null,
      branchScope: scope.branchId,
      canViewAllBranches: request.auth?.profile.canViewAllBranches === true,
    }),
  );
});

auditRouter.delete('/:id', requirePermission('audit.delete'), async (request, response) => {
  const parsedId = z.string().uuid().safeParse(request.params.id);
  if (!parsedId.success) throw new AppError(400, 'INVALID_AUDIT_LOG_ID', 'The audit log id is invalid.');

  const auth = request.auth;
  if (!auth) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');

  const deleted = await deleteAuditLog(getSupabase(), {
    id: parsedId.data,
    actorId: auth.user.id,
    branchId: auth.profile.branchId,
    canViewAllBranches: auth.profile.canViewAllBranches,
  });
  if (!deleted) throw new AppError(404, 'AUDIT_LOG_NOT_FOUND', 'The audit log event was not found.');

  sendSuccess(response, { deleted: true });
});
