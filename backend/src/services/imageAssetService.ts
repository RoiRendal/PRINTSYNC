import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { imageSize } from 'image-size';
import { env } from '../config/env.js';
import { AppError } from '../shared/errors.js';

/**
 * Shared Supabase Storage upload path for browser-supplied images.
 *
 * Design artwork and the business logo need identical treatment: take a base64
 * data URL from the browser, validate the content type and the *decoded* byte
 * length, write the bytes into a public bucket, and return the public URL. The
 * only real differences are the bucket, the size ceiling and the error codes, so
 * those arrive as a `StorageImageTarget` and everything else lives here.
 *
 * Callers keep their own thin wrappers (`designAssetService`,
 * `businessAssetService`) so their error codes stay domain-specific and the
 * buckets stay named in one obvious place.
 */

/** Content types Storage will accept for an uploaded image. */
export const ALLOWED_IMAGE_CONTENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
] as const;

const allowedContentTypes = new Set<string>(ALLOWED_IMAGE_CONTENT_TYPES);

/**
 * The format `image-size` reports -> the content type a bucket actually allows.
 *
 * `image-size` names formats by their short family (`jpg`, `png`, `webp`,
 * `avif`), while Storage and the allow-list speak in MIME types. This is the
 * translation, and it is the *only* place the two vocabularies meet.
 */
const FORMAT_CONTENT_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  // Recognised, so it can be rejected with a specific message rather than
  // "not a known image". Not on any allow-list.
  avif: 'image/avif',
  heic: 'image/heic',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
};

/**
 * The true format of the bytes, in the vocabulary `FORMAT_CONTENT_TYPES` uses.
 *
 * Returns `null` when the bytes are not a readable image at all. `image-size`
 * only needs a header, so a truncated file still identifies — which is the point:
 * this is a *format* check, and proving the pixels are intact is a different job
 * (`backend/scripts/check-image-formats.mjs` says the same).
 */
function detectImageFormat(buffer: Buffer): string | null {
  try {
    return imageSize(buffer).type ?? null;
  } catch {
    return null;
  }
}

export interface ImageUploadInput {
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

export interface ImageUploadIntent {
  uploadUrl: string;
  uploadTicket: string;
}

export interface UploadedImage {
  /** Public URL the browser can render directly. */
  imageUrl: string;
  assetType: string;
  /** Real decoded size, which is authoritative over the client-declared value. */
  assetSizeBytes: number;
}

export interface StorageImageTarget {
  bucket: string;
  maxBytes: number;
  invalidCode: string;
  uploadFailedCode: string;
  requirement: string;
  label: string;
  purpose: 'design' | 'inventory' | 'business-logo' | 'profile-photo';
  subjectId?: string;
}

interface ImageUploadTicketPayload {
  version: 1;
  actorId: string;
  purpose: StorageImageTarget['purpose'];
  subjectId: string | null;
  bucket: string;
  pendingPath: string;
  assetId: string;
  input: ImageUploadInput;
  expiresAt: number;
}

const TICKET_TTL_MS = 2 * 60 * 60 * 1000;

/** `2 MB` / `1.5 MB` — keeps size messages readable for non-round ceilings. */
function formatMegabytes(bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(1)} MB`;
}

function signTicket(encodedPayload: string): string {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new AppError(503, 'SUPABASE_NOT_CONFIGURED', 'Supabase has not been configured for this environment.');
  }
  return createHmac('sha256', env.SUPABASE_SERVICE_ROLE_KEY).update(encodedPayload).digest('base64url');
}

function makeTicket(payload: ImageUploadTicketPayload): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encodedPayload}.${signTicket(encodedPayload)}`;
}

function readTicket(ticket: string): ImageUploadTicketPayload | null {
  const [encodedPayload, signature, extra] = ticket.split('.');
  if (!encodedPayload || !signature || extra !== undefined) return null;

  let expected: Buffer;
  let received: Buffer;
  try {
    expected = Buffer.from(signTicket(encodedPayload));
    received = Buffer.from(signature);
  } catch {
    return null;
  }
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as ImageUploadTicketPayload;
    if (
      payload.version !== 1
      || typeof payload.actorId !== 'string'
      || typeof payload.bucket !== 'string'
      || typeof payload.pendingPath !== 'string'
      || typeof payload.assetId !== 'string'
      || !Number.isFinite(payload.expiresAt)
      || payload.expiresAt <= Date.now()
      || !payload.input
      || typeof payload.input.fileName !== 'string'
      || typeof payload.input.contentType !== 'string'
      || typeof payload.input.sizeBytes !== 'number'
    ) return null;
    return payload;
  } catch {
    return null;
  }
}

function inspectImage(buffer: Buffer, target: StorageImageTarget): { contentType: string; extension: string } {
  if (buffer.length === 0 || buffer.length > target.maxBytes) {
    throw new AppError(400, target.invalidCode, `The uploaded image is empty or exceeds ${formatMegabytes(target.maxBytes)}.`);
  }

  const detectedFormat = detectImageFormat(buffer);
  const contentType = detectedFormat ? FORMAT_CONTENT_TYPES[detectedFormat] : undefined;
  if (!contentType) throw new AppError(400, target.invalidCode, 'The uploaded file is not a readable image.');
  if (!allowedContentTypes.has(contentType)) {
    throw new AppError(400, target.invalidCode, `That image is a ${detectedFormat!.toUpperCase()} file — ${target.requirement}`);
  }

  const extension = contentType === 'image/jpeg' ? 'jpg' : contentType.split('/')[1];
  if (!extension) throw new AppError(400, target.invalidCode, 'The uploaded image format is not supported.');
  return { contentType, extension };
}

/** Creates a one-object Supabase Storage upload capability after API authorization. */
export async function prepareStorageImageUpload(
  supabase: SupabaseClient,
  input: ImageUploadInput,
  actorId: string,
  target: StorageImageTarget,
): Promise<ImageUploadIntent> {
  if (!allowedContentTypes.has(input.contentType) || input.sizeBytes > target.maxBytes) {
    throw new AppError(400, target.invalidCode, target.requirement);
  }
  if (input.fileName.length > 255 || input.sizeBytes <= 0) {
    throw new AppError(400, target.invalidCode, 'The uploaded image details are invalid.');
  }

  const assetId = randomUUID();
  const pendingPath = `${actorId}/.pending/${assetId}.upload`;
  const { data, error } = await supabase.storage.from(target.bucket).createSignedUploadUrl(pendingPath);
  if (error || !data) {
    throw new AppError(503, target.uploadFailedCode, `The ${target.label} upload could not be prepared.`);
  }

  const uploadTicket = makeTicket({
    version: 1,
    actorId,
    purpose: target.purpose,
    subjectId: target.subjectId ?? null,
    bucket: target.bucket,
    pendingPath,
    assetId,
    input,
    expiresAt: Date.now() + TICKET_TTL_MS,
  });
  return { uploadUrl: data.signedUrl, uploadTicket };
}

/** Validates uploaded bytes, rewrites the object with its actual MIME type, and returns a public URL. */
export async function completeStorageImageUpload(
  supabase: SupabaseClient,
  uploadTicket: string,
  actorId: string,
  target: StorageImageTarget,
): Promise<UploadedImage & { fileName: string }> {
  const ticket = readTicket(uploadTicket);
  if (
    !ticket
    || ticket.actorId !== actorId
    || ticket.purpose !== target.purpose
    || ticket.subjectId !== (target.subjectId ?? null)
    || ticket.bucket !== target.bucket
    || ticket.pendingPath !== `${actorId}/.pending/${ticket.assetId}.upload`
    || !allowedContentTypes.has(ticket.input.contentType)
    || ticket.input.sizeBytes > target.maxBytes
  ) {
    throw new AppError(400, target.invalidCode, 'The image upload ticket is invalid or expired.');
  }

  const { data, error } = await supabase.storage.from(target.bucket).download(ticket.pendingPath);
  if (error || !data) {
    throw new AppError(400, target.invalidCode, 'Upload the image before completing the request.');
  }

  const buffer = Buffer.from(await data.arrayBuffer());
  let inspected: ReturnType<typeof inspectImage>;
  try {
    inspected = inspectImage(buffer, target);
  } catch (error) {
    await supabase.storage.from(target.bucket).remove([ticket.pendingPath]);
    throw error;
  }

  const path = `${actorId}/${ticket.assetId}.${inspected.extension}`;
  const { error: storeError } = await supabase.storage.from(target.bucket).upload(path, buffer, {
    contentType: inspected.contentType,
    upsert: true,
  });
  if (storeError) {
    throw new AppError(503, target.uploadFailedCode, `The ${target.label} could not be finalized.`);
  }

  await supabase.storage.from(target.bucket).remove([ticket.pendingPath]);
  const { data: publicUrl } = supabase.storage.from(target.bucket).getPublicUrl(path);
  return {
    imageUrl: publicUrl.publicUrl,
    assetType: inspected.contentType,
    assetSizeBytes: buffer.length,
    fileName: ticket.input.fileName,
  };
}
/** Marks the object path inside a Supabase public object URL. */
const PUBLIC_URL_MARKER = '/object/public/';

/**
 * Inverse of `getPublicUrl`: recover the object path a public URL points at.
 *
 * Returns `null` when the value is not a public URL for `bucket` — a legacy
 * externally-hosted URL, or any non-hosted value left over from the removed
 * bundled-logo fallback. Callers use that to decide whether a stored URL refers
 * to an object they may manage.
 *
 * Lives next to `getPublicUrl` so the two halves of the URL contract cannot drift.
 */
export function objectPathFromPublicUrl(bucket: string, url: string | null): string | null {
  if (!url) return null;

  const marker = `${PUBLIC_URL_MARKER}${bucket}/`;
  const markerIndex = url.indexOf(marker);
  if (markerIndex === -1) return null;

  const withoutQuery = url.slice(markerIndex + marker.length).split('?')[0];
  if (!withoutQuery) return null;

  try {
    return decodeURIComponent(withoutQuery);
  } catch {
    // A malformed escape sequence is not worth failing over; the raw path is still
    // a better answer than null.
    return withoutQuery;
  }
}
