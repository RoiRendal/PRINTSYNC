import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '../shared/logger.js';
import {
  objectPathFromPublicUrl,
  completeStorageImageUpload,
  prepareStorageImageUpload,
  type ImageUploadInput,
  type ImageUploadIntent,
  type UploadedImage,
} from './imageAssetService.js';

/**
 * Profile photo uploads, and the lifecycle housekeeping that goes with them.
 *
 * A photo renders at 28px in the account menu and a little larger in the staff
 * directory, so it is logo-like rather than print artwork: the 2 MB ceiling
 * mirrors `business-assets`, and mirrors the `profile-assets` bucket's own
 * `file_size_limit`. That means an oversized file is refused here with a clear
 * 400 instead of an opaque Storage error.
 */

export const PROFILE_ASSET_BUCKET = 'profile-assets';
export const MAX_PROFILE_PHOTO_BYTES = 2 * 1024 * 1024;

export type UploadProfilePhotoInput = ImageUploadInput;
export type UploadedProfilePhoto = UploadedImage;

function profilePhotoTarget(subjectId: string) {
  return {
    bucket: PROFILE_ASSET_BUCKET,
    maxBytes: MAX_PROFILE_PHOTO_BYTES,
    invalidCode: 'INVALID_PROFILE_PHOTO',
    uploadFailedCode: 'PROFILE_PHOTO_UPLOAD_FAILED',
    requirement: 'Use a PNG, JPG, WebP, or SVG image up to 2 MB.',
    label: 'profile photo',
    purpose: 'profile-photo' as const,
    subjectId,
  };
}

export async function prepareProfilePhotoUpload(
  supabase: SupabaseClient,
  input: UploadProfilePhotoInput,
  actorId: string,
  subjectId: string,
): Promise<ImageUploadIntent> {
  return prepareStorageImageUpload(supabase, input, actorId, profilePhotoTarget(subjectId));
}

export async function completeProfilePhotoUpload(
  supabase: SupabaseClient,
  ticket: string,
  actorId: string,
  subjectId: string,
) {
  return completeStorageImageUpload(supabase, ticket, actorId, profilePhotoTarget(subjectId));
}

// ─── Orphaned object cleanup ────────────────────────────────────────

/**
 * How long an unreferenced photo object is kept before a sweep removes it.
 *
 * The bucket serves `Cache-Control: public, max-age=3600`, so a page that loaded
 * the previous photo can legitimately still request it for up to an hour. 24 hours
 * leaves a wide margin over that window while keeping the bucket from growing
 * without bound. Deleting eagerly on replace would break exactly those stale pages.
 *
 * Same reasoning and same value as the logo sweep — the header avatar is cached in
 * the browser the same way the logo is.
 */
export const ORPHAN_RETENTION_MS = 24 * 60 * 60 * 1000;

const LIST_PAGE_SIZE = 100;
/** Guard against an unbounded listing loop on an unexpectedly large bucket. */
const MAX_LIST_PAGES = 10;

export interface SweepOptions {
  /** Override the retention window; tests use it to exercise the age boundary. */
  retentionMs?: number | undefined;
  /** Override "now"; tests use it to age objects without waiting. */
  now?: Date | undefined;
}

export interface SweepResult {
  /** Object paths that were removed. */
  deleted: string[];
  /** How many objects were deliberately left in place (current photo, or too recent). */
  retained: number;
}

interface StorageListEntry {
  name: string;
  created_at?: string | null;
  /** `null` marks a directory in a Supabase Storage listing. */
  metadata?: Record<string, unknown> | null;
}

interface StoredObject {
  path: string;
  /** `null` when the listing omitted a usable timestamp. */
  createdAt: Date | null;
}

function toStoredObject(entry: StorageListEntry, prefix: string): StoredObject {
  const createdAt = entry.created_at ? new Date(entry.created_at) : null;
  return {
    path: prefix ? `${prefix}/${entry.name}` : entry.name,
    createdAt: createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt : null,
  };
}

/**
 * Lists every object under `prefix`, following the offset pagination.
 *
 * Uploads are namespaced by actor id, so the tree is exactly two levels deep:
 * `''` yields one directory per actor, and each directory yields the objects.
 */
async function listObjects(
  supabase: SupabaseClient,
  bucket: string,
  prefix: string,
): Promise<StoredObject[]> {
  const objects: StoredObject[] = [];

  for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .list(prefix, { limit: LIST_PAGE_SIZE, offset: page * LIST_PAGE_SIZE });
    if (error) {
      throw new Error(`Could not list "${prefix || '/'}" in ${bucket}: ${String(error.message ?? error)}`);
    }

    const entries = (data ?? []) as StorageListEntry[];
    for (const entry of entries) {
      if (entry.metadata == null) {
        const childPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        objects.push(...(await listObjects(supabase, bucket, childPrefix)));
      } else {
        objects.push(toStoredObject(entry, prefix));
      }
    }

    if (entries.length < LIST_PAGE_SIZE) return objects;
  }

  throw new Error(
    `Listing ${bucket} exceeded ${MAX_LIST_PAGES * LIST_PAGE_SIZE} entries; refusing to sweep a truncated view.`,
  );
}

/**
 * Removes photo objects that nothing references any more.
 *
 * Replacing or clearing a photo leaves the previous object behind. There is no job
 * runner in this project, so rather than adding a scheduler the sweep runs lazily
 * on the next photo write — exactly when there is new garbage to consider. Objects
 * younger than the retention window are always kept, which is what makes the lazy
 * timing safe.
 *
 * ### Why this takes a set, where the logo sweep takes one URL
 *
 * ⚠ A logo is singular — there is exactly one business, so the sweep keeps one
 * path and treats every other object as garbage. Photos are not: this bucket holds
 * one live photo **per staff account**, and uploads are namespaced by the *acting
 * admin* rather than the photo's owner (`0b9be90f/…` can hold photos belonging to
 * several different users). Keeping a single path here would delete every other
 * user's live photo — so the caller supplies every referenced URL, and anything in
 * that set is kept.
 *
 * Callers must pass **all** current `profiles.image_url` values, not just the one
 * being changed. Passing a subset is the one way to get this wrong.
 *
 * Throws on a Storage failure. Callers that must not fail the request use
 * `sweepOrphanedProfilePhotosSafely`.
 */
export async function sweepOrphanedProfilePhotos(
  supabase: SupabaseClient,
  referencedUrls: Iterable<string | null>,
  options: SweepOptions = {},
): Promise<SweepResult> {
  const retentionMs = options.retentionMs ?? ORPHAN_RETENTION_MS;
  const now = options.now ?? new Date();
  const cutoff = now.getTime() - retentionMs;

  // Every object the database still points at, in this bucket. A URL for another
  // bucket yields null and is skipped rather than treated as a live path.
  const keepPaths = new Set<string>();
  for (const url of referencedUrls) {
    const path = objectPathFromPublicUrl(PROFILE_ASSET_BUCKET, url);
    if (path) keepPaths.add(path);
  }

  const objects = await listObjects(supabase, PROFILE_ASSET_BUCKET, '');
  const removable = objects.filter((object) => {
    if (keepPaths.has(object.path)) return false;
    // An unknown age is treated as "not yet safe", so a malformed listing can never
    // cause a premature delete.
    if (object.createdAt === null) return false;
    return object.createdAt.getTime() <= cutoff;
  });

  if (removable.length === 0) {
    return { deleted: [], retained: objects.length };
  }

  const paths = removable.map((object) => object.path);
  const { error } = await supabase.storage.from(PROFILE_ASSET_BUCKET).remove(paths);
  if (error) {
    throw new Error(`Could not remove ${paths.length} orphaned photo object(s): ${String(error.message ?? error)}`);
  }

  return { deleted: paths, retained: objects.length - paths.length };
}

/**
 * Sweep for use inside a request handler.
 *
 * Housekeeping is not the write the caller asked for, so a Storage hiccup must
 * never turn a successful photo change into a 5xx. Failures are logged and
 * swallowed; the next photo write retries with a fresh listing.
 */
export async function sweepOrphanedProfilePhotosSafely(
  supabase: SupabaseClient,
  referencedUrls: Iterable<string | null>,
): Promise<void> {
  try {
    const { deleted } = await sweepOrphanedProfilePhotos(supabase, referencedUrls);
    if (deleted.length > 0) {
      logger.info('Removed orphaned profile photo objects', { count: deleted.length, paths: deleted });
    }
  } catch (error) {
    logger.warn('Profile photo orphan sweep failed', {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
