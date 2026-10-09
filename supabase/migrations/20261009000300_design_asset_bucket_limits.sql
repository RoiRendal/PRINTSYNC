-- Give `design-assets` the same Storage-level guard rails the other two buckets have.
--
-- ### Why
--
-- `20260910000900_design_asset_storage.sql` created this bucket with only
-- `(id, name, public)` — no `file_size_limit` and no `allowed_mime_types`. Both
-- columns are therefore NULL, which Storage reads as "no restriction at all".
-- `business-assets` and `inventory-assets` were both created with explicit
-- limits, so this bucket is the odd one out.
--
-- The gap is not theoretical. `uploadStorageImage` validates in application code
-- and then writes; the bucket is the second, independent gate that catches a
-- request which slips past it. With both columns NULL there is no second gate:
-- any content type at any size is accepted by Storage.
--
-- It was demonstrated rather than assumed. During the mislabelled-object repair,
-- AVIF writes were refused by `inventory-assets` (`mime type image/avif is not
-- supported`) while the same writes into `design-assets` succeeded silently —
-- because one bucket has a MIME allow-list and the other had none. That is how
-- four unintended objects ended up here. They have been removed; this migration
-- closes the hole that let them in.
--
-- ### Ceiling: 5242880 (5 MB), NOT the other buckets' 2097152 (2 MB)
--
-- ⚠ This intentionally differs from `business-assets` and `inventory-assets`.
-- `designAssetService.ts` keeps a larger ceiling for print-resolution artwork:
--
--     const MAX_ASSET_BYTES = 5 * 1024 * 1024;
--     requirement: 'Use a PNG, JPG, WebP, or SVG image up to 5 MB.'
--
-- Copying the 2 MB value across would have been wrong: a legitimate 3 MB design
-- would pass application validation, then be rejected by Storage with an opaque
-- error, while the service's own message promised 5 MB. The bucket must mirror
-- the service it guards, so the value matches `MAX_ASSET_BYTES`.
--
-- Verified against the live bucket before writing this: the largest object is
-- 5028412 bytes (4.80 MB), so the new ceiling lets every existing object through
-- and would have rejected it under a 2 MB rule.
--
-- ### MIME list mirrors the service, not the other buckets' history
--
-- The four types are exactly what `ALLOWED_IMAGE_CONTENT_TYPES` accepts in
-- `backend/src/services/imageAssetService.ts`. Audited before writing: all 88
-- objects in the bucket are one of these four (38 SVG, 37 PNG, 13 JPEG) and none
-- exceeds 5 MB, so nothing already stored is invalidated by this change.
--
-- ⚠ Note this bucket is NOT given `image/avif`. AVIF is rejected by the service,
-- and the AVIF that did briefly exist here was an accident, not intent. Unlike
-- `inventory-assets` — which needed AVIF at the bucket level so three genuinely
-- AVIF objects could be relabelled — nothing here requires it.
--
-- ### Order
--
-- ADD-only: it only adds constraints, and no running code depends on their
-- absence. Must run BEFORE the service begins relying on the bucket to reject
-- oversized or wrong-type uploads; no API deploy is coupled to it.
--
-- ### Scope
--
-- `design-assets` only. `business-assets` and `inventory-assets` already carry
-- their own limits and are left untouched.

update storage.buckets
set
  file_size_limit = 5242880,
  allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']
where id = 'design-assets';

-- Guard: fail loudly if the bucket is missing, rather than silently updating
-- zero rows and leaving the bucket unguarded while reporting success.
do $$
begin
  if not exists (select 1 from storage.buckets where id = 'design-assets') then
    raise exception 'design-assets bucket not found; this migration expected it to exist';
  end if;
end $$;
