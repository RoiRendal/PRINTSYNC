-- Allow AVIF uploads into `inventory-assets`.
--
-- ### Why
--
-- Three stock photos in `inventory-assets` are genuinely AVIF (`ftyp`/`avif`
-- brand) but are stored as `image/png`, because the browser derived the content
-- type from the file's *extension* and the old upload path trusted it. They were
-- let in by declaring them PNG. `uploadStorageImage` now identifies the true
-- format from the bytes (so new uploads are correct), but these three cannot be
-- re-uploaded correctly: the bucket's own `allowed_mime_types` has no `image/avif`
-- and Storage refuses the write outright —
--
--   mime type image/avif is not supported
--
-- so the app's allow-list and the bucket's allow-list have to agree before the
-- three objects can be relabelled.
--
-- ### What this is NOT
--
-- It does not add AVIF to `ALLOWED_IMAGE_CONTENT_TYPES` in
-- `backend/src/services/imageAssetService.ts`. That service allow-list stays
-- PNG/JPEG/WebP/SVG and is the gate that decides what the *application* accepts.
-- This migration only lifts the *bucket's* physical restriction, which is what
-- blocked the repair. Keeping the two in sync would be wrong here: the service
-- would never produce AVIF, so widening it would advertise a format the app does
-- not accept. The bucket is permissive, the service is the policy.
--
-- ⚠ Consequence, stated so it is not a surprise: with the bucket widened, an
-- `image/avif` write that bypasses the service (a direct service-role call, a
-- future script) will now succeed where it previously failed. The service remains
-- the thing that refuses AVIF to a browser.
--
-- ### Order
--
-- ADD-only, so it must run BEFORE the repair script. This migration grants
-- permission; nothing that currently runs is affected by its absence or presence.
-- It does NOT need to precede the deployed API — PR #107 is already live and does
-- not depend on this.
--
-- ### Scope
--
-- `inventory-assets` only. `business-assets` keeps its four types: the logo is a
-- single small asset and there is no AVIF logo to repair. `design-assets` is
-- deliberately left alone — it currently has `allowed_mime_types = null` (no
-- restriction at all), which is a separate finding and a separate decision.

update storage.buckets
set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/avif']
where id = 'inventory-assets';

-- Guard: fail loudly if the bucket is missing rather than silently doing nothing.
do $$
begin
  if not exists (select 1 from storage.buckets where id = 'inventory-assets') then
    raise exception 'inventory-assets bucket not found; this migration expected it to exist';
  end if;
end $$;
