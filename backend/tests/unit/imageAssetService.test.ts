import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { uploadDesignAsset, DESIGN_ASSET_BUCKET } from '../../src/services/designAssetService.js';
import {
  uploadBusinessLogo,
  BUSINESS_ASSET_BUCKET,
  MAX_BUSINESS_LOGO_BYTES,
} from '../../src/services/businessAssetService.js';
import {
  ALLOWED_IMAGE_CONTENT_TYPES,
  objectPathFromPublicUrl,
} from '../../src/services/imageAssetService.js';
import { createFakeSupabase, FakeSupabase } from './helpers/fakeSupabase.js';
import { assertAppError } from './helpers/assertAppError.js';

/** Smallest valid PNG; the services decode whatever bytes they are handed. */
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PNG_BYTES = Buffer.from(PNG_BASE64, 'base64').length;

const pngDataUrl = () => `data:image/png;base64,${PNG_BASE64}`;

/**
 * A syntactically valid PNG data URL whose decoded payload is `bytes` long.
 *
 * ⚠ This is filler, NOT a PNG — the bytes are `0x41` repeated. It is only usable
 * for the cases that must be rejected *before* the format is read (the ceiling
 * checks), where producing a real image of an exact size would be far more
 * machinery than the assertion needs. It is explicitly **not** a valid fixture
 * for any test that expects the upload to succeed: the service reads the true
 * format, and this has none.
 */
function oversizedPngDataUrlOfSize(bytes: number): string {
  return `data:image/png;base64,${Buffer.alloc(bytes, 0x41).toString('base64')}`;
}

const ACTOR = 'actor-1';

// ── Real image fixtures ─────────────────────────────────────────────
//
// Every fixture below is a genuinely decodable image of the format it claims,
// because the service now identifies the true format from the bytes and stores
// under it. A placeholder byte string cannot exercise that path at all: it would
// be refused as "not a readable image", which is correct behaviour and proves
// nothing about relabelling.
//
// The PNG and WebP are real minimal files. The AVIF and HEIC are minimal but
// structurally complete HEIF containers (ftyp + meta/iprp/ipco/ispe), which is
// exactly what `image-size` parses — enough to be identified, which is all this
// service claims to do. `check-image-formats.mjs` makes the same distinction:
// proving the header is a real format header is not proving the pixels are intact.

/** 1×1 baseline JPEG. */
const JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn+iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii//2Q==';

/** 1×1 lossy WebP. */
const WEBP_BASE64 = 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=';

/** 1×1 SVG — must be identified and passed through, never re-labelled. */
const SVG_SOURCE = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>';

/**
 * Builds a structurally valid HEIF container of the given brand.
 *
 * `ftyp` + `meta` → `iprp` → `ipco` → `ispe`, which is the box chain
 * `image-size` walks. Used to produce both an AVIF and a HEIC, so the
 * "format not allowed" rejection can be proven for the format that is actually
 * turning up in the buckets (AVIF) rather than a stand-in.
 */
function heifBytes(brand: string, compatibleBrands: string): Buffer {
  const box = (type: string, payload: Buffer): Buffer => {
    const out = Buffer.alloc(8 + payload.length);
    out.writeUInt32BE(8 + payload.length, 0);
    out.write(type, 4, 'ascii');
    payload.copy(out, 8);
    return out;
  };
  const dimensions = Buffer.alloc(8);
  dimensions.writeUInt32BE(1, 0);
  dimensions.writeUInt32BE(1, 4);

  const ftyp = box('ftyp', Buffer.concat([Buffer.from(brand), Buffer.from([0, 0, 0, 0]), Buffer.from(compatibleBrands)]));
  const ispe = box('ispe', Buffer.concat([Buffer.from([0, 0, 0, 0]), dimensions]));
  const meta = box('meta', Buffer.concat([Buffer.from([0, 0, 0, 0]), box('iprp', box('ipco', ispe))]));

  return Buffer.concat([ftyp, meta]);
}

const AVIF_BYTES = heifBytes('avif', 'avifmif1miaf');
const HEIC_BYTES = heifBytes('heic', 'heicmif1');

/** A data URL for raw bytes under a declared content type. */
function dataUrl(contentType: string, bytes: Buffer): string {
  return `data:${contentType};base64,${bytes.toString('base64')}`;
}

/** 1×1 GIF87a — a real image in a format no bucket allows. */
const GIF_BYTES = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

function dbWithBuckets(): FakeSupabase {
  return createFakeSupabase()
    .onBucket(DESIGN_ASSET_BUCKET)
    .onBucket(BUSINESS_ASSET_BUCKET);
}

describe('image asset uploads', () => {
  describe('uploadDesignAsset', () => {
    it('writes the decoded bytes to the design-assets bucket', async () => {
      const db = dbWithBuckets();

      await uploadDesignAsset(db.client, {
        dataUrl: pngDataUrl(),
        fileName: 'artwork.png',
        contentType: 'image/png',
        sizeBytes: PNG_BYTES,
      }, ACTOR);

      const [upload] = db.storageUploadsFor(DESIGN_ASSET_BUCKET);
      assert.ok(upload, 'expected one upload to design-assets');
      assert.equal(upload.options?.contentType, 'image/png');
      assert.equal(upload.options?.upsert, false);
      assert.equal(upload.bytes.length, PNG_BYTES);
      // Byte-for-byte, so base64 decoding is proven correct rather than assumed.
      // Wrapped in Buffer because the fake records a plain Uint8Array.
      assert.deepEqual(Buffer.from(upload.bytes), Buffer.from(PNG_BASE64, 'base64'));
    });

    it('namespaces the object by actor and gives it a unique id', async () => {
      const db = dbWithBuckets();
      const input = {
        dataUrl: pngDataUrl(),
        fileName: 'artwork.png',
        contentType: 'image/png',
        sizeBytes: PNG_BYTES,
      };

      await uploadDesignAsset(db.client, input, ACTOR);
      await uploadDesignAsset(db.client, input, ACTOR);

      const [first, second] = db.storageUploadsFor(DESIGN_ASSET_BUCKET);
      assert.match(first!.path, new RegExp(`^${ACTOR}/[0-9a-f-]{36}\\.png$`));
      assert.notEqual(first!.path, second!.path);
    });

    it('returns the public URL for the stored object', async () => {
      const db = dbWithBuckets();

      const asset = await uploadDesignAsset(db.client, {
        dataUrl: pngDataUrl(),
        fileName: 'artwork.png',
        contentType: 'image/png',
        sizeBytes: PNG_BYTES,
      }, ACTOR);

      const [upload] = db.storageUploadsFor(DESIGN_ASSET_BUCKET);
      assert.equal(asset.imageUrl, `https://fake.supabase.co/storage/v1/object/public/design-assets/${upload!.path}`);
      assert.equal(asset.assetType, 'image/png');
      assert.equal(asset.assetSizeBytes, PNG_BYTES);
    });

    it('reports the decoded size, not the client-declared one', async () => {
      const db = dbWithBuckets();

      const asset = await uploadDesignAsset(db.client, {
        dataUrl: pngDataUrl(),
        fileName: 'artwork.png',
        contentType: 'image/png',
        // A client is free to under-report; the service must not trust it.
        sizeBytes: 1,
      }, ACTOR);

      assert.equal(asset.assetSizeBytes, PNG_BYTES);
    });

    it('stores a JPEG under a .jpg extension', async () => {
      const db = dbWithBuckets();

      await uploadDesignAsset(db.client, {
        dataUrl: dataUrl('image/jpeg', Buffer.from(JPEG_BASE64, 'base64')),
        fileName: 'photo.jpeg',
        contentType: 'image/jpeg',
        sizeBytes: Buffer.from(JPEG_BASE64, 'base64').length,
      }, ACTOR);

      assert.match(db.storageUploadsFor(DESIGN_ASSET_BUCKET)[0]!.path, /\.jpg$/);
    });

    it('accepts every documented content type', async () => {
      const db = dbWithBuckets();

      // Real bytes per format: the service now identifies the format, so a
      // placeholder cannot stand in for a valid image any more.
      const fixtures: Record<string, Buffer> = {
        'image/png': Buffer.from(PNG_BASE64, 'base64'),
        'image/jpeg': Buffer.from(JPEG_BASE64, 'base64'),
        'image/webp': Buffer.from(WEBP_BASE64, 'base64'),
        'image/svg+xml': Buffer.from(SVG_SOURCE),
      };

      for (const contentType of ALLOWED_IMAGE_CONTENT_TYPES) {
        const bytes = fixtures[contentType]!;
        await uploadDesignAsset(db.client, {
          dataUrl: dataUrl(contentType, bytes),
          fileName: 'asset',
          contentType,
          sizeBytes: bytes.length,
        }, ACTOR);
      }

      assert.equal(db.storageUploadsFor(DESIGN_ASSET_BUCKET).length, ALLOWED_IMAGE_CONTENT_TYPES.length);
    });

    it('rejects a content type the bucket does not allow', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadDesignAsset(db.client, {
          dataUrl: 'data:image/gif;base64,R0lGODlh',
          fileName: 'anim.gif',
          contentType: 'image/gif',
          sizeBytes: 8,
        }, ACTOR),
        400,
        'INVALID_DESIGN_ASSET',
        'PNG, JPG, WebP, or SVG',
      );
      assert.equal(db.storageUploads.length, 0);
    });

    it('rejects a client-declared size above the 5 MB ceiling', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadDesignAsset(db.client, {
          dataUrl: pngDataUrl(),
          fileName: 'huge.png',
          contentType: 'image/png',
          sizeBytes: 5 * 1024 * 1024 + 1,
        }, ACTOR),
        400,
        'INVALID_DESIGN_ASSET',
      );
      assert.equal(db.storageUploads.length, 0);
    });

    it('rejects a payload whose decoded size exceeds the ceiling despite a small declared size', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadDesignAsset(db.client, {
          dataUrl: oversizedPngDataUrlOfSize(5 * 1024 * 1024 + 1),
          fileName: 'sneaky.png',
          contentType: 'image/png',
          sizeBytes: 10,
        }, ACTOR),
        400,
        'INVALID_DESIGN_ASSET',
        'exceeds',
      );
      assert.equal(db.storageUploads.length, 0);
    });

    it('accepts a payload that fits the design ceiling but not the logo ceiling', async () => {
      const db = dbWithBuckets();

      // A real PNG padded past 2 MB with trailing zero bytes. `image-size` reads
      // the header, so the padding does not change the identified format — which
      // is the property being relied on: the ceiling is about size, not format.
      const padded = Buffer.concat([
        Buffer.from(PNG_BASE64, 'base64'),
        Buffer.alloc(3 * 1024 * 1024, 0),
      ]);

      const asset = await uploadDesignAsset(db.client, {
        dataUrl: dataUrl('image/png', padded),
        fileName: 'print.png',
        contentType: 'image/png',
        sizeBytes: padded.length,
      }, ACTOR);

      assert.equal(asset.assetSizeBytes, padded.length);
    });

    it('rejects a data URL that is not base64 image data', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadDesignAsset(db.client, {
          dataUrl: 'https://example.com/logo.png',
          fileName: 'logo.png',
          contentType: 'image/png',
          sizeBytes: 100,
        }, ACTOR),
        400,
        'INVALID_DESIGN_ASSET',
        'invalid',
      );
      assert.equal(db.storageUploads.length, 0);
    });

    it('rejects a payload whose declared type disagrees with the data URL', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadDesignAsset(db.client, {
          dataUrl: pngDataUrl(),
          fileName: 'mismatch.webp',
          contentType: 'image/webp',
          sizeBytes: PNG_BYTES,
        }, ACTOR),
        400,
        'INVALID_DESIGN_ASSET',
      );
      assert.equal(db.storageUploads.length, 0);
    });

    it('rejects a payload that decodes to zero bytes', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadDesignAsset(db.client, {
          // Base64 padding only: matches the data-URL shape but yields no bytes.
          dataUrl: 'data:image/png;base64,==',
          fileName: 'empty.png',
          contentType: 'image/png',
          sizeBytes: 1,
        }, ACTOR),
        400,
        'INVALID_DESIGN_ASSET',
        'empty',
      );
      assert.equal(db.storageUploads.length, 0);
    });

    // ── True-format identification ───────────────────────────────────
    //
    // The browser's `file.type` comes from the file's EXTENSION, so a PNG-named
    // WebP arrives declared as `image/png`. Storing that under `image/png`
    // publishes an object whose served content type contradicts its bytes — the
    // mislabelling found live in `inventory-assets` (four objects). These tests
    // pin the behaviour that removes it.

    it('stores a WebP under its true type when the client declared PNG', async () => {
      const db = dbWithBuckets();
      const bytes = Buffer.from(WEBP_BASE64, 'base64');

      const asset = await uploadDesignAsset(db.client, {
        dataUrl: dataUrl('image/png', bytes),
        fileName: 'photo.png',
        contentType: 'image/png',
        sizeBytes: bytes.length,
      }, ACTOR);

      const [upload] = db.storageUploadsFor(DESIGN_ASSET_BUCKET);
      assert.equal(upload!.options?.contentType, 'image/webp');
      assert.match(upload!.path, /\.webp$/);
      // The caller persists `assetType`, so it must report what was stored.
      assert.equal(asset.assetType, 'image/webp');
    });

    it('stores a PNG under its true type when the client declared WebP', async () => {
      const db = dbWithBuckets();

      const asset = await uploadDesignAsset(db.client, {
        dataUrl: dataUrl('image/webp', Buffer.from(PNG_BASE64, 'base64')),
        fileName: 'art.webp',
        contentType: 'image/webp',
        sizeBytes: PNG_BYTES,
      }, ACTOR);

      const [upload] = db.storageUploadsFor(DESIGN_ASSET_BUCKET);
      assert.equal(upload!.options?.contentType, 'image/png');
      assert.match(upload!.path, /\.png$/);
      assert.equal(asset.assetType, 'image/png');
    });

    it('stores a JPEG declared as PNG under image/jpeg and a .jpg extension', async () => {
      const db = dbWithBuckets();

      await uploadDesignAsset(db.client, {
        dataUrl: dataUrl('image/png', Buffer.from(JPEG_BASE64, 'base64')),
        fileName: 'photo.png',
        contentType: 'image/png',
        sizeBytes: Buffer.from(JPEG_BASE64, 'base64').length,
      }, ACTOR);

      const [upload] = db.storageUploadsFor(DESIGN_ASSET_BUCKET);
      assert.equal(upload!.options?.contentType, 'image/jpeg');
      assert.match(upload!.path, /\.jpg$/);
    });

    it('leaves an SVG declared as PNG as image/svg+xml', async () => {
      const db = dbWithBuckets();
      const bytes = Buffer.from(SVG_SOURCE);

      await uploadDesignAsset(db.client, {
        dataUrl: dataUrl('image/png', bytes),
        fileName: 'logo.png',
        contentType: 'image/png',
        sizeBytes: bytes.length,
      }, ACTOR);

      const [upload] = db.storageUploadsFor(DESIGN_ASSET_BUCKET);
      assert.equal(upload!.options?.contentType, 'image/svg+xml');
      assert.match(upload!.path, /\.svg\+xml$/);
    });

    it('rejects an AVIF whose bytes were declared as PNG', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadDesignAsset(db.client, {
          dataUrl: dataUrl('image/png', AVIF_BYTES),
          fileName: 'photo.png',
          contentType: 'image/png',
          sizeBytes: AVIF_BYTES.length,
        }, ACTOR),
        400,
        'INVALID_DESIGN_ASSET',
        'AVIF',
      );
      assert.equal(db.storageUploads.length, 0);
    });

    it('rejects a HEIC whose bytes were declared as JPEG', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadDesignAsset(db.client, {
          dataUrl: dataUrl('image/jpeg', HEIC_BYTES),
          fileName: 'photo.jpg',
          contentType: 'image/jpeg',
          sizeBytes: HEIC_BYTES.length,
        }, ACTOR),
        400,
        'INVALID_DESIGN_ASSET',
        'HEIC',
      );
      assert.equal(db.storageUploads.length, 0);
    });

    it('rejects a GIF even though the browser would call it image/gif', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadDesignAsset(db.client, {
          dataUrl: dataUrl('image/png', GIF_BYTES),
          fileName: 'anim.png',
          contentType: 'image/png',
          sizeBytes: GIF_BYTES.length,
        }, ACTOR),
        400,
        'INVALID_DESIGN_ASSET',
        'GIF',
      );
      assert.equal(db.storageUploads.length, 0);
    });

    it('rejects a payload that is not a readable image at all', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadDesignAsset(db.client, {
          // Correct MIME shape, correct extension, bytes that are just text.
          dataUrl: dataUrl('image/png', Buffer.from('this is not a picture')),
          fileName: 'fake.png',
          contentType: 'image/png',
          sizeBytes: 20,
        }, ACTOR),
        400,
        'INVALID_DESIGN_ASSET',
        'not a readable image',
      );
      assert.equal(db.storageUploads.length, 0);
    });

    it('maps a Storage failure to a 503 DESIGN_ASSET_UPLOAD_FAILED', async () => {
      const db = createFakeSupabase()
        .onBucket(DESIGN_ASSET_BUCKET, { error: { message: 'The resource already exists' } })
        .onBucket(BUSINESS_ASSET_BUCKET);

      await assertAppError(
        () => uploadDesignAsset(db.client, {
          dataUrl: pngDataUrl(),
          fileName: 'artwork.png',
          contentType: 'image/png',
          sizeBytes: PNG_BYTES,
        }, ACTOR),
        503,
        'DESIGN_ASSET_UPLOAD_FAILED',
      );
    });

    it('fails loudly when the bucket was never configured', async () => {
      const db = createFakeSupabase().onBucket(BUSINESS_ASSET_BUCKET);

      await assert.rejects(
        () => uploadDesignAsset(db.client, {
          dataUrl: pngDataUrl(),
          fileName: 'artwork.png',
          contentType: 'image/png',
          sizeBytes: PNG_BYTES,
        }, ACTOR),
        /no bucket configured with id "design-assets"/,
      );
    });
  });

  describe('uploadBusinessLogo', () => {
    it('writes to the business-assets bucket', async () => {
      const db = dbWithBuckets();

      const asset = await uploadBusinessLogo(db.client, {
        dataUrl: pngDataUrl(),
        fileName: 'logo.png',
        contentType: 'image/png',
        sizeBytes: PNG_BYTES,
      }, ACTOR);

      const [upload] = db.storageUploadsFor(BUSINESS_ASSET_BUCKET);
      assert.ok(upload, 'expected one upload to business-assets');
      assert.match(upload.path, new RegExp(`^${ACTOR}/[0-9a-f-]{36}\\.png$`));
      assert.equal(asset.imageUrl, `https://fake.supabase.co/storage/v1/object/public/business-assets/${upload.path}`);
      // Nothing may leak into the design bucket.
      assert.equal(db.storageUploadsFor(DESIGN_ASSET_BUCKET).length, 0);
    });

    it('rejects an oversized logo with the logo-specific requirement', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadBusinessLogo(db.client, {
          dataUrl: pngDataUrl(),
          fileName: 'logo.png',
          contentType: 'image/png',
          sizeBytes: MAX_BUSINESS_LOGO_BYTES + 1,
        }, ACTOR),
        400,
        'INVALID_BUSINESS_LOGO',
        '2 MB',
      );
      assert.equal(db.storageUploads.length, 0);
    });

    it('maps a Storage failure to a 503 BUSINESS_LOGO_UPLOAD_FAILED', async () => {
      const db = createFakeSupabase()
        .onBucket(DESIGN_ASSET_BUCKET)
        .onBucket(BUSINESS_ASSET_BUCKET, { error: { message: 'Bucket not found' } });

      await assertAppError(
        () => uploadBusinessLogo(db.client, {
          dataUrl: pngDataUrl(),
          fileName: 'logo.png',
          contentType: 'image/png',
          sizeBytes: PNG_BYTES,
        }, ACTOR),
        503,
        'BUSINESS_LOGO_UPLOAD_FAILED',
      );
    });

    it('rejects a non-image content type', async () => {
      const db = dbWithBuckets();

      await assertAppError(
        () => uploadBusinessLogo(db.client, {
          dataUrl: 'data:application/pdf;base64,JVBERi0=',
          fileName: 'logo.pdf',
          contentType: 'application/pdf',
          sizeBytes: 8,
        }, ACTOR),
        400,
        'INVALID_BUSINESS_LOGO',
      );
      assert.equal(db.storageUploads.length, 0);
    });
  });

  describe('bucket wiring', () => {
    it('uses the bucket ids the migrations created', () => {
      assert.equal(DESIGN_ASSET_BUCKET, 'design-assets');
      assert.equal(BUSINESS_ASSET_BUCKET, 'business-assets');
    });

    it('keeps the logo ceiling at or below the bucket file_size_limit', () => {
      // `20260915000000_storage_bucket.sql` sets file_size_limit = 2097152.
      assert.equal(MAX_BUSINESS_LOGO_BYTES, 2097152);
    });
  });

  describe('objectPathFromPublicUrl', () => {
    it('round-trips a URL built by getPublicUrl', () => {
      const db = dbWithBuckets();

      const { data } = db.storage.from(BUSINESS_ASSET_BUCKET).getPublicUrl('actor-1/logo.webp');

      assert.equal(objectPathFromPublicUrl(BUSINESS_ASSET_BUCKET, data.publicUrl), 'actor-1/logo.webp');
    });

    it('returns null for the bundled fallback logo', () => {
      // The same-origin fallback is not a Storage object, so there is nothing to
      // protect — and nothing to delete.
      assert.equal(objectPathFromPublicUrl(BUSINESS_ASSET_BUCKET, '/legacy-logo.png'), null);
    });

    it('returns null for null or empty input', () => {
      assert.equal(objectPathFromPublicUrl(BUSINESS_ASSET_BUCKET, null), null);
      assert.equal(objectPathFromPublicUrl(BUSINESS_ASSET_BUCKET, ''), null);
    });

    it('returns null for a URL belonging to another bucket', () => {
      const url = `https://fake.supabase.co/storage/v1/object/public/${DESIGN_ASSET_BUCKET}/actor-1/art.png`;

      assert.equal(objectPathFromPublicUrl(BUSINESS_ASSET_BUCKET, url), null);
      assert.equal(objectPathFromPublicUrl(DESIGN_ASSET_BUCKET, url), 'actor-1/art.png');
    });

    it('returns null for an externally hosted logo', () => {
      assert.equal(objectPathFromPublicUrl(BUSINESS_ASSET_BUCKET, 'https://cdn.example.com/logo.png'), null);
    });

    it('drops the query string', () => {
      const url = `https://fake.supabase.co/storage/v1/object/public/${BUSINESS_ASSET_BUCKET}/actor-1/abc.png?v=2`;
      assert.equal(objectPathFromPublicUrl(BUSINESS_ASSET_BUCKET, url), 'actor-1/abc.png');
    });

    it('decodes percent-escaped path segments', () => {
      const url = `https://fake.supabase.co/storage/v1/object/public/${BUSINESS_ASSET_BUCKET}/actor%201/my%20logo.png`;
      assert.equal(objectPathFromPublicUrl(BUSINESS_ASSET_BUCKET, url), 'actor 1/my logo.png');
    });

    it('returns null when the URL stops at the bucket', () => {
      const url = `https://fake.supabase.co/storage/v1/object/public/${BUSINESS_ASSET_BUCKET}/`;
      assert.equal(objectPathFromPublicUrl(BUSINESS_ASSET_BUCKET, url), null);
    });
  });
});
