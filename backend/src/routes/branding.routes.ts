import { Router } from 'express';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { getBranchBranding, getPublicBranding } from '../modules/settings/settings.service.js';
import { AppError } from '../shared/errors.js';
import { getCallerBranch } from '../shared/branchContext.js';
import { sendSuccess } from '../shared/apiResponse.js';

/**
 * Brand identity — two questions, two routes in one file.
 *
 * ### `GET /branding` (unauthenticated)
 *
 * The login screen renders the fixed company name before anyone has a session.
 * The public route does not read `business_settings`; the logo is bundled with
 * the frontend.
 *
 * No `authenticate` middleware by design. Do not add one without updating the
 * login screen, which depends on this being reachable while signed out.
 *
 * ### `GET /branding/current` (authenticated)
 *
 * The caller's **own branch** address and POS settings, alongside the shared fixed
 * company identity used on receipts.
 *
 * The authenticated route never falls back to another shop's settings.
 */
export const brandingRouter = Router();

brandingRouter.get('/', async (_request, response) => {
  sendSuccess(response, getPublicBranding());
});

/**
 * The signed-in caller's branch identity, including the address a receipt prints.
 *
 * The branch comes from the auth context via `getCallerBranch`, never from the
 * query string: this is the value that decides what a customer's receipt says, and
 * it must not be selectable by the client.
 */
brandingRouter.get('/current', authenticate, async (request, response) => {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  }

  sendSuccess(response, await getBranchBranding(supabase, getCallerBranch(request)));
});
