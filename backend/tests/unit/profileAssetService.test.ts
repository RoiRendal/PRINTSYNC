import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  PROFILE_ASSET_BUCKET,
  MAX_PROFILE_PHOTO_BYTES,
  ORPHAN_RETENTION_MS,
  sweepOrphanedProfilePhotos,
  sweepOrphanedProfilePhotosSafely,
} from '../../src/services/profileAssetService.js';
import { DESIGN_ASSET_BUCKET } from '../../src/services/designAssetService.js';
import { createFakeSupabase, FakeSupabase, type FakeBucketObject } from './helpers/fakeSupabase.js';

/**
 * The photo sweep, like the logo one, is a place that *deletes* user data. It
 * differs in one way that matters: the bucket holds one live photo per account
 * rather than one per business, so the sweep is handed a **set** of URLs to
 * protect. These tests lean on that difference — the single most likely bug is a
 * sweep that keeps only one URL and deletes every other user's photo.
 */

const BUCKET_URL = `https://fake.supabase.co/storage/v1/object/public/${PROFILE_ASSET_BUCKET}`;
const publicUrlFor = (path: string): string => `${BUCKET_URL}/${path}`;

/** A fixed clock, so the age boundary is exact instead of wall-clock flaky. */
const NOW = new Date('2026-09-15T12:00:00.000Z');

const isoDaysAgo = (days: number): string => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const isoHoursAgo = (hours: number): string => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

interface SeededObject {
  /** Full object path, e.g. `actor-1/photo.png`. */
  path: string;
  /** ISO timestamp; `null` models a listing with no usable age. Defaults to two days old. */
  createdAt?: string | null;
}

/**
 * A bucket whose listing mirrors Storage's shape: `list('')` returns one
 * directory entry per actor, and each directory returns its own objects.
 *
 * Note the directories are named for the *uploading admin*, not the photo's
 * owner — the same namespacing the upload service uses — which is exactly why a
 * sweep cannot reason about ownership from the path alone.
 */
function bucketWith(objects: SeededObject[]): FakeSupabase {
  const db = createFakeSupabase().onBucket(PROFILE_ASSET_BUCKET);

  const byDirectory = new Map<string, FakeBucketObject[]>();
  for (const object of objects) {
    const slash = object.path.indexOf('/');
    assert.notEqual(slash, -1, `seed paths must be "<actor>/<file>", received "${object.path}"`);
    const directory = object.path.slice(0, slash);
    const name = object.path.slice(slash + 1);

    const entries = byDirectory.get(directory) ?? [];
    entries.push({
      name,
      created_at: object.createdAt === undefined ? isoDaysAgo(2) : object.createdAt,
      metadata: { size: 1024 },
    });
    byDirectory.set(directory, entries);
  }

  db.onBucketContents(
    PROFILE_ASSET_BUCKET,
    '',
    [...byDirectory.keys()].map((name) => ({ name, metadata: null })),
  );
  for (const [directory, entries] of byDirectory) {
    db.onBucketContents(PROFILE_ASSET_BUCKET, directory, entries);
  }
  return db;
}

const sweep = (db: FakeSupabase, referenced: Array<string | null>) =>
  sweepOrphanedProfilePhotos(db.client, referenced, { now: NOW });

describe('profileAssetService', () => {
  describe('sweepOrphanedProfilePhotos', () => {
    it('keeps every referenced photo and removes the aged unreferenced one', async () => {
      const db = bucketWith([
        { path: 'actor-1/one.png' },
        { path: 'actor-1/two.png' },
        { path: 'actor-1/old.png' },
      ]);

      const result = await sweep(db, [publicUrlFor('actor-1/one.png'), publicUrlFor('actor-1/two.png')]);

      // The failure this guards against: protecting only the first URL and
      // deleting the second user's live photo.
      assert.deepEqual(result.deleted, ['actor-1/old.png']);
      assert.equal(result.retained, 2);
      assert.deepEqual(db.removedPathsFor(PROFILE_ASSET_BUCKET), ['actor-1/old.png']);
    });

    it('keeps a referenced photo however old it is', async () => {
      const db = bucketWith([{ path: 'actor-1/current.png', createdAt: isoDaysAgo(365) }]);

      const result = await sweep(db, [publicUrlFor('actor-1/current.png')]);

      assert.deepEqual(result.deleted, []);
      assert.equal(result.retained, 1);
      assert.equal(db.storageRemovals.length, 0);
    });

    it('keeps an object inside the retention window', async () => {
      const db = bucketWith([{ path: 'actor-1/recent.png', createdAt: isoHoursAgo(1) }]);

      const result = await sweep(db, []);

      // The bucket serves a one-hour CDN cache, so a photo replaced seconds ago
      // can still be requested by a page that loaded the old URL.
      assert.deepEqual(result.deleted, []);
      assert.equal(result.retained, 1);
      assert.equal(db.storageRemovals.length, 0);
    });

    it('deletes an object sitting exactly on the retention boundary', async () => {
      const db = bucketWith([
        { path: 'actor-1/edge.png', createdAt: new Date(NOW.getTime() - ORPHAN_RETENTION_MS).toISOString() },
      ]);

      const result = await sweep(db, []);

      assert.deepEqual(result.deleted, ['actor-1/edge.png']);
    });

    it('never deletes an object whose age is unknown', async () => {
      const db = bucketWith([{ path: 'actor-1/undated.png', createdAt: null }]);

      const result = await sweep(db, []);

      assert.deepEqual(result.deleted, []);
      assert.equal(result.retained, 1);
      assert.equal(db.storageRemovals.length, 0);
    });

    it('walks every uploader directory, not just the first', async () => {
      const db = bucketWith([
        { path: 'actor-1/old.png' },
        { path: 'actor-2/old.png' },
        { path: 'actor-2/current.png' },
      ]);

      const result = await sweep(db, [publicUrlFor('actor-2/current.png')]);

      assert.deepEqual([...result.deleted].sort(), ['actor-1/old.png', 'actor-2/old.png']);
      assert.equal(result.retained, 1);
    });

    it('ignores null entries in the referenced set', async () => {
      const db = bucketWith([{ path: 'actor-1/old.png' }]);

      // A user with no photo contributes a `null`, which must not be mistaken
      // for a path.
      const result = await sweep(db, [null, publicUrlFor('actor-1/current.png')]);

      assert.deepEqual(result.deleted, ['actor-1/old.png']);
    });

    it('leaves the bucket alone when every object is still referenced or too young', async () => {
      const db = bucketWith([
        { path: 'actor-1/current.png' },
        { path: 'actor-1/recent.png', createdAt: isoHoursAgo(2) },
      ]);

      const result = await sweep(db, [publicUrlFor('actor-1/current.png')]);

      assert.deepEqual(result.deleted, []);
      assert.equal(result.retained, 2);
      assert.equal(db.storageRemovals.length, 0);
    });

    it('handles an empty bucket', async () => {
      const db = bucketWith([]);

      const result = await sweep(db, []);

      assert.deepEqual(result, { deleted: [], retained: 0 });
      assert.equal(db.storageRemovals.length, 0);
    });

    it('follows the listing pagination past the first page', async () => {
      const objects = Array.from({ length: 150 }, (_unused, index) => ({
        path: `actor-1/photo-${String(index).padStart(3, '0')}.png`,
      }));
      const db = bucketWith(objects);

      const result = await sweep(db, []);

      assert.equal(result.deleted.length, 150);
      const offsets = db.storageListings
        .filter((listing) => listing.prefix === 'actor-1')
        .map((listing) => listing.options?.offset);
      assert.deepEqual(offsets, [0, 100]);
    });

    it('refuses to sweep a listing that hits the page ceiling', async () => {
      const objects = Array.from({ length: 1000 }, (_unused, index) => ({
        path: `actor-1/photo-${String(index).padStart(4, '0')}.png`,
      }));
      const db = bucketWith(objects);

      // A truncated view could hide a live photo, so the sweep aborts rather
      // than delete from an incomplete picture of the bucket.
      await assert.rejects(() => sweep(db, []), /exceeded 1000 entries/);
      assert.equal(db.storageRemovals.length, 0);
    });

    it('throws when the listing fails, removing nothing', async () => {
      const db = createFakeSupabase().onBucket(PROFILE_ASSET_BUCKET, {
        listError: { message: 'network unreachable' },
      });

      await assert.rejects(() => sweep(db, []), /Could not list/);
      assert.equal(db.storageRemovals.length, 0);
    });

    it('surfaces a Storage removal failure', async () => {
      const db = bucketWith([{ path: 'actor-1/old.png' }]);
      db.onBucket(PROFILE_ASSET_BUCKET, { removeError: { message: 'permission denied' } });

      await assert.rejects(() => sweep(db, []), /Could not remove 1 orphaned photo object/);
    });

    it('treats a non-Storage value as "nothing to keep"', async () => {
      const db = bucketWith([{ path: 'actor-1/old.png' }]);

      const result = await sweep(db, ['/legacy-avatar.png']);

      assert.deepEqual(result.deleted, ['actor-1/old.png']);
    });

    it('only ever touches the profile-assets bucket', async () => {
      const db = bucketWith([{ path: 'actor-1/old.png' }]);
      db.onBucket(DESIGN_ASSET_BUCKET);

      await sweep(db, []);

      assert.equal(
        db.storageListings.some((listing) => listing.bucket === DESIGN_ASSET_BUCKET),
        false,
      );
      assert.equal(db.storageRemovals.every((removal) => removal.bucket === PROFILE_ASSET_BUCKET), true);
    });

    it('honours a retention override', async () => {
      const db = bucketWith([{ path: 'actor-1/old.png', createdAt: isoHoursAgo(2) }]);

      const result = await sweepOrphanedProfilePhotos(db.client, [], {
        now: NOW,
        retentionMs: 60 * 60 * 1000,
      });

      assert.deepEqual(result.deleted, ['actor-1/old.png']);
    });

    it('keeps a 24 hour window, comfortably above the one hour CDN cache', () => {
      assert.equal(ORPHAN_RETENTION_MS, 24 * 60 * 60 * 1000);
      assert.ok(ORPHAN_RETENTION_MS > 60 * 60 * 1000);
    });
  });

  describe('sweepOrphanedProfilePhotosSafely', () => {
    it('resolves even when the sweep fails', async () => {
      const db = createFakeSupabase().onBucket(PROFILE_ASSET_BUCKET, {
        listError: { message: 'network unreachable' },
      });

      // Housekeeping is not the write the caller asked for, so it must never turn
      // a successful photo change into a 5xx.
      await assert.doesNotReject(() => sweepOrphanedProfilePhotosSafely(db.client, []));
    });

    it('resolves on a successful sweep', async () => {
      // The wrapper uses the real clock, so this object is dated unambiguously in
      // the past rather than relative to the fixed test clock above.
      const db = bucketWith([{ path: 'actor-1/old.png', createdAt: '2020-01-01T00:00:00.000Z' }]);

      await assert.doesNotReject(() => sweepOrphanedProfilePhotosSafely(db.client, []));
      assert.deepEqual(db.removedPathsFor(PROFILE_ASSET_BUCKET), ['actor-1/old.png']);
    });
  });

  describe('bucket wiring', () => {
    it('uses the profile-assets bucket', () => {
      assert.equal(PROFILE_ASSET_BUCKET, 'profile-assets');
    });

    it('caps a photo at 2 MB', () => {
      assert.equal(MAX_PROFILE_PHOTO_BYTES, 2 * 1024 * 1024);
    });
  });
});
