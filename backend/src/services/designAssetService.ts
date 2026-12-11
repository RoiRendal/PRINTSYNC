import type { SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '../shared/errors.js';
import { completeStorageImageUpload, objectPathFromPublicUrl, prepareStorageImageUpload, type ImageUploadInput, type ImageUploadIntent, type UploadedImage } from './imageAssetService.js';

/**
 * Design artwork uploads. The bucket, ceiling and error codes are the only
 * design-specific parts; the validation and Storage write live in
 * `imageAssetService`.
 */

/** Design artwork may be print-resolution, so it keeps a larger ceiling than a logo. */
const MAX_ASSET_BYTES = 5 * 1024 * 1024;

export const DESIGN_ASSET_BUCKET = 'design-assets';

export type UploadAssetInput = ImageUploadInput;
export type UploadedAsset = UploadedImage;

const TARGET = {
  bucket: DESIGN_ASSET_BUCKET,
  maxBytes: MAX_ASSET_BYTES,
  invalidCode: 'INVALID_DESIGN_ASSET',
  uploadFailedCode: 'DESIGN_ASSET_UPLOAD_FAILED',
  requirement: 'Use a PNG, JPG, WebP, or SVG image up to 5 MB.',
  label: 'design image',
  purpose: 'design' as const,
};

export async function prepareDesignAssetUpload(
  supabase: SupabaseClient,
  input: UploadAssetInput,
  actorId: string,
): Promise<ImageUploadIntent> {
  return prepareStorageImageUpload(supabase, input, actorId, TARGET);
}

export async function completeDesignAssetUpload(supabase: SupabaseClient, ticket: string, actorId: string) {
  return completeStorageImageUpload(supabase, ticket, actorId, TARGET);
}

/** Signed URL lifetime for private artwork. A page reload gets a fresh token. */
const READ_URL_TTL_SECONDS = 60 * 60;

/**
 * Turn a stored public-object URL into a short-lived signed read URL.
 *
 * The stored value stays canonical and is never sent to the browser by the
 * design API. Legacy rooted paths are returned unchanged.
 */
export async function signDesignAssetUrl(supabase: SupabaseClient, url: string): Promise<string> {
  const path = objectPathFromPublicUrl(DESIGN_ASSET_BUCKET, url);
  if (!path) return url;

  const { data, error } = await supabase.storage
    .from(DESIGN_ASSET_BUCKET)
    .createSignedUrl(path, READ_URL_TTL_SECONDS);
  if (error || !data) {
    throw new AppError(503, 'DESIGN_ASSET_READ_FAILED', 'The design artwork could not be opened.');
  }
  return data.signedUrl;
}
