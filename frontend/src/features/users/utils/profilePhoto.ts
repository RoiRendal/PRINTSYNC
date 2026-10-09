/**
 * Client-side rules for a profile photo.
 *
 * These mirror the server's, and exist so the file picker can refuse an
 * unacceptable file without a round trip. The backend
 * (`profileAssetService.ts`) and the `profile-assets` bucket's own
 * `allowed_mime_types` / `file_size_limit` remain the authorities — everything
 * here is duplicated on purpose, exactly as `BUSINESS_LOGO_CONTENT_TYPES` is
 * against the business-logo service, and the same warning applies: if the two
 * ever disagree the server wins and the user meets a 400.
 */

/** Types accepted for a profile photo. Mirrors the bucket's `allowed_mime_types`. */
export const PROFILE_PHOTO_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;

/** Ceiling for a profile photo, in bytes. Mirrors `MAX_PROFILE_PHOTO_BYTES`. */
export const MAX_PROFILE_PHOTO_BYTES = 2 * 1024 * 1024;

/** Shared wording for the file-type rule, so the picker and the alert agree. */
export const PROFILE_PHOTO_TYPE_HINT = 'Choose a PNG, JPG, WebP, or SVG image.';

/**
 * The reason this file cannot be used, or `null` when it is acceptable.
 *
 * Returns the sentence to show rather than a boolean, so the two ways a file can
 * be refused are stated once and cannot drift into two different wordings. The
 * size message is derived from the constant, and deliberately rounds: "under
 * 2 MB" is what the limit is, and `2097152` bytes is not a number to show a
 * shop owner.
 */
export function profilePhotoFileProblem(file: File): string | null {
  if (!PROFILE_PHOTO_CONTENT_TYPES.includes(file.type as (typeof PROFILE_PHOTO_CONTENT_TYPES)[number])) {
    return PROFILE_PHOTO_TYPE_HINT;
  }
  if (file.size > MAX_PROFILE_PHOTO_BYTES) {
    return `Keep the photo under ${Math.round(MAX_PROFILE_PHOTO_BYTES / (1024 * 1024))} MB.`;
  }
  return null;
}
