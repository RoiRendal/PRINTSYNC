import { Router } from 'express';
import { z } from 'zod';
import { USER_DELETION_POLICY } from '@printsync/shared-types';
import { getSupabaseAdminClient } from '../integrations/supabase/adminClient.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { AppError } from '../shared/errors.js';
import {
  clearProfilePhotoUrl,
  createUser,
  deleteUser,
  getUserBranch,
  listProfilePhotoUrls,
  listUsers,
  setProfilePhotoUrl,
  updateUser,
} from '../modules/users/users.service.js';
import { passwordRuleViolation } from '../modules/users/passwordPolicy.js';
import { writeAuditLog } from '../services/auditLogService.js';
import { publishDataChange } from '../services/domainEventBus.js';
import {
  completeProfilePhotoUpload,
  prepareProfilePhotoUpload,
  sweepOrphanedProfilePhotosSafely,
} from '../services/profileAssetService.js';
import { parsePaginationQuery } from '../shared/pagination.js';

export const usersRouter = Router();

/*
 * Every field that can be rejected carries its own sentence.
 *
 * They used to share one: `INVALID_USER_REQUEST` with "The user details are
 * invalid." That names neither the field nor the problem, so an eight-character
 * password one character short and an email with no `@` produced the same
 * message, and a manager re-read the whole form looking for the fault. The
 * messages below are what the dialog shows, so each one has to stand on its own.
 *
 * `password` is deliberately only `string | undefined` here: its rule lives in
 * `passwordPolicy.ts`, which answers with a sentence of its own. Length in the
 * schema as well would mean two places to change the floor, and the second one
 * would be the one that gets forgotten.
 */
const userSchema = z.object({
  name: z.string().trim().min(1, { message: "Enter the staff member's name." }),
  email: z.string().trim().email({ message: 'Enter a valid email address.' }),
  phone: z.string().trim().default(''),
  // Two roles, and `admin` is the wider one: it carries the cross-branch read the
  // retired `owner` role used to hold, so choosing it is what grants the
  // head-office analytics exception. The choice is still an explicit one on the
  // form rather than a hidden boolean.
  //
  // Carries its own sentence for the same reason the others do. Zod's default
  // for a failed enum is `Invalid option: expected one of "admin"|"staff"`,
  // which is the schema's vocabulary rather than the form's — and the header
  // above promises a sentence for every field that can be rejected.
  role: z.enum(['admin', 'staff'], { message: 'Choose a role for this account.' }),
  // Required: every account belongs to exactly one branch (the owner's rule).
  // There is no sensible default — silently filing a new hire under Balayan is how
  // a Nasugbu staff member ends up seeing the wrong stock.
  branchId: z.string().uuid({ message: 'Choose a branch for this account.' }),
  createdAt: z.string().trim().optional(),
  password: z.string().optional(),
});

/**
 * Refuses a request the schema rejected, saying which field is wrong.
 *
 * Zod lists every field it dislikes. Only the first is used: a dialog that opens
 * with six complaints reads as a wall, and fixing the name does not also require
 * hearing that the email is malformed.
 */
function rejectInvalidUser(error: z.ZodError): never {
  throw new AppError(400, 'INVALID_USER_REQUEST', error.issues[0]?.message ?? 'The user details are invalid.');
}

/**
 * Applies the password rule to a submitted password.
 *
 * Absent means "leave it alone" — the store drops an empty password before it
 * reaches the API, so `undefined` is how an edit that changes a name but not the
 * password arrives, and it is not a violation. A create that arrives without one
 * is caught later by `createUser`, which has the better sentence for it
 * ("A password is required when creating a user.").
 */
function assertPasswordAllowed(password: string | undefined): void {
  if (password === undefined) return;
  const violation = passwordRuleViolation(password);
  if (violation) throw new AppError(400, 'INVALID_USER_REQUEST', violation);
}

function getSupabase() {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  }
  return supabase;
}

/**
 * Narrows `:id` to a string, mirroring `getOrderId` in `orders.routes.ts`.
 *
 * Two reasons this exists rather than reading `request.params.id` inline. Express
 * types a parameter as `string | string[] | undefined` once a route carries inline
 * middleware — the router-wide `usersRouter.use(...)` this replaced hid that, and
 * the loose type only surfaced when the guard moved onto the routes. And a param
 * that can be an array should never reach a query unchecked.
 */
function getUserId(request: { params: Record<string, string | string[] | undefined> }): string {
  const id = request.params.id;
  if (!id || Array.isArray(id)) throw new AppError(400, 'INVALID_USER_ID', 'The user id is invalid.');
  return id;
}

/**
 * The directory is gated on `users.read`; changing a user still needs
 * `users.manage`.
 *
 * A single `usersRouter.use(authenticate, requirePermission('users.manage'))`
 * used to guard every route in this file, which made `users.read` dead in the API
 * layer — it was seeded, and used by the realtime domain filter and the page map,
 * but nothing here ever checked it. Reading the staff directory and editing it are
 * different powers, and only one of them should be needed to look at a name and
 * phone number.
 *
 * No visibility changes today: both keys are granted to `admin` alone, so staff
 * still cannot reach either. The difference appears the moment a read-only role is
 * introduced — which is exactly what `users.read` already exists for.
 */
usersRouter.get('/', authenticate, requirePermission('users.read'), async (request, response) => {
  response.json({ data: await listUsers(getSupabase(), parsePaginationQuery(request.query)) });
});

usersRouter.post('/', authenticate, requirePermission('users.manage'), async (request, response) => {
  const parsed = userSchema.safeParse(request.body);
  if (!parsed.success) rejectInvalidUser(parsed.error);
  assertPasswordAllowed(parsed.data.password);
  const createdUser = await createUser(getSupabase(), parsed.data);
  await writeAuditLog(getSupabase(), {
    actorId: request.auth?.user.id,
    action: 'user.created',
    entityType: 'user',
    entityId: createdUser.id,
    metadata: { role: createdUser.role },
    ipAddress: request.ip,
    userAgent: request.get('user-agent'),
  });
  // The affected user's branch, not the caller's. User administration is
  // performed from head office, but the account that changed belongs to a branch
  // — and that is the branch whose staff screens show the directory. Publishing
  // the *caller's* branch would tell the wrong shop to refetch, and tell the
  // right one nothing.
  await publishDataChange(createdUser.branchId, 'users');
  response.status(201).json({ data: createdUser });
});

usersRouter.patch('/:id', authenticate, requirePermission('users.manage'), async (request, response) => {
  const parsed = userSchema.safeParse(request.body);
  if (!parsed.success) rejectInvalidUser(parsed.error);
  assertPasswordAllowed(parsed.data.password);
  const updatedUser = await updateUser(getSupabase(), getUserId(request), parsed.data);
  /*
   * A password change gets its own action rather than hiding inside
   * `user.updated`.
   *
   * It used to be recorded as `user.updated` with `metadata: { role }`, which is
   * the same row an edit to somebody's job title writes. So the one thing an
   * admin can do here that lets them *into* somebody else's account was
   * indistinguishable, in the only record the system keeps, from correcting a
   * typo — and there is no other place to look, because a staff member cannot
   * change their own password and there is no reset flow. Naming it separately
   * is what makes "who reset whose password, and when" a question the audit log
   * can answer.
   */
  const passwordChanged = parsed.data.password !== undefined;
  await writeAuditLog(getSupabase(), {
    actorId: request.auth?.user.id,
    action: passwordChanged ? 'user.password_reset' : 'user.updated',
    entityType: 'user',
    entityId: updatedUser.id,
    metadata: passwordChanged ? { role: updatedUser.role, passwordChanged: true } : { role: updatedUser.role },
    ipAddress: request.ip,
    userAgent: request.get('user-agent'),
  });
  await publishDataChange(updatedUser.branchId, 'users');
  response.json({ data: updatedUser });
});

usersRouter.delete('/:id', authenticate, requirePermission('users.manage'), async (request, response) => {
  const userId = getUserId(request);
  if (USER_DELETION_POLICY.protectedUserIds.some((id) => id === userId)) {
    throw new AppError(403, 'USER_DELETE_PROTECTED', 'This user account is protected from deletion.');
  }
  if (
    request.auth?.profile.id === userId &&
    !USER_DELETION_POLICY.allowSelfDeleteUserIds.some((id) => id === userId)
  ) {
    throw new AppError(400, 'SELF_DELETE_NOT_ALLOWED', 'You cannot delete your own user account.');
  }
  /*
   * The branch is read **before** the delete, because after it there is nothing
   * left to ask. The deletion is audited, and the audit row is the only remaining
   * evidence of which shop the account belonged to — the same ordering reason the
   * order-delete RPC captures its context before removing the row.
   */
  const targetBranchId = await getUserBranch(getSupabase(), userId);
  await deleteUser(getSupabase(), userId);
  await writeAuditLog(getSupabase(), {
    // The permitted Roi self-delete removes the actor before the audit insert;
    // leave actor_id null in that case while retaining the deleted entity id.
    actorId: request.auth?.user.id === userId ? undefined : request.auth?.user.id,
    action: 'user.deleted',
    entityType: 'user',
    entityId: userId,
    ipAddress: request.ip,
    userAgent: request.get('user-agent'),
  });
  await publishDataChange(targetBranchId, 'users');
  response.status(204).send();
});

/*
 * ─── Profile photo ──────────────────────────────────────────────────
 *
 * These are separate from `PATCH /:id` on purpose, not for convenience.
 *
 * `PATCH /:id` validates `userSchema`, whose `name`, `email`, `role` and `branchId`
 * are all required. Clearing a photo through it would mean resubmitting the whole
 * form to change one field — and a manager editing a name would have no way to
 * leave an existing photo alone without also having to send it. The upload carries
 * a base64 data URL with its own size ceiling and its own error sentences, which
 * is validator work the create/edit schema has no business doing.
 *
 * Both are gated on `users.manage`, the same key that edits a user: setting
 * somebody's photo is an act of user administration here, not self-service.
 */

const photoUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']),
  sizeBytes: z.number().int().positive(),
});
const photoTicketSchema = z.object({ uploadTicket: z.string().min(1).max(4096) });

usersRouter.post('/:id/photo', authenticate, requirePermission('users.manage'), async (request, response) => {
  const parsed = photoUploadSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) {
    throw new AppError(400, 'INVALID_PROFILE_PHOTO', 'The profile photo is invalid.');
  }

  const userId = getUserId(request);
  response.status(201).json({ data: await prepareProfilePhotoUpload(getSupabase(), parsed.data, request.auth.user.id, userId) });
});

usersRouter.post('/:id/photo/complete', authenticate, requirePermission('users.manage'), async (request, response) => {
  const parsed = photoTicketSchema.safeParse(request.body);
  if (!parsed.success || !request.auth) {
    throw new AppError(400, 'INVALID_PROFILE_PHOTO', 'The profile photo is invalid.');
  }

  const userId = getUserId(request);
  const asset = await completeProfilePhotoUpload(getSupabase(), parsed.data.uploadTicket, request.auth.user.id, userId);
  const { previousUrl, imageUrl, branchId } = await setProfilePhotoUrl(getSupabase(), userId, asset.imageUrl);

  await writeAuditLog(getSupabase(), {
    actorId: request.auth.user.id,
    action: 'user.photo_updated',
    entityType: 'user',
    entityId: userId,
    metadata: {
      fileName: asset.fileName,
      assetType: asset.assetType,
      assetSizeBytes: asset.assetSizeBytes,
      replacedPrevious: previousUrl !== null,
    },
    ipAddress: request.ip,
    userAgent: request.get('user-agent'),
  });

  /*
   * Housekeeping runs after the write and never throws: the photo is already
   * persisted, so a Storage hiccup here must not turn a successful change into a
   * 5xx. The sweep is given **every** referenced URL, not just this one — see
   * `listProfilePhotoUrls` for why a single URL would delete other users' photos.
   */
  await sweepOrphanedProfilePhotosSafely(getSupabase(), await listProfilePhotoUrls(getSupabase()));

  await publishDataChange(branchId, 'users');
  response.json({ data: { id: userId, imageUrl } });
});

usersRouter.delete('/:id/photo', authenticate, requirePermission('users.manage'), async (request, response) => {
  const userId = getUserId(request);
  const { previousUrl, branchId } = await clearProfilePhotoUrl(getSupabase(), userId);

  await writeAuditLog(getSupabase(), {
    actorId: request.auth?.user.id,
    action: 'user.photo_removed',
    entityType: 'user',
    entityId: userId,
    // Whether there was anything to remove, so a no-op clear is distinguishable
    // from one that actually took a photo away.
    metadata: { hadPhoto: previousUrl !== null },
    ipAddress: request.ip,
    userAgent: request.get('user-agent'),
  });

  // The object that was just unreferenced is not deleted here. It falls to the
  // next sweep, which keeps it for the retention window — a page that loaded the
  // old photo can legitimately still request it for up to an hour.
  await sweepOrphanedProfilePhotosSafely(getSupabase(), await listProfilePhotoUrls(getSupabase()));

  await publishDataChange(branchId, 'users');
  response.json({ data: { id: userId, imageUrl: null } });
});
