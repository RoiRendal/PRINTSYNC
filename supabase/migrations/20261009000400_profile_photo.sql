-- Optional profile photo for a staff account.
--
-- ### Why a column AND a bucket
--
-- `profiles` has never carried an image. The account avatar in the header is
-- initials in a coloured box, computed in the frontend from `profiles.name`, and
-- the staff directory shows the same. This adds an *optional* photo: `null` means
-- "no photo" and falls back to the initials that render today, so an account that
-- never sets one is unchanged.
--
-- The photo itself goes to Storage and only the public URL is persisted, exactly
-- as the business logo and design artwork already do. Inlining a base64 data URL
-- would be the same mistake those migrations corrected: `profiles` is read on
-- every request that resolves an auth context, so a data URL would ship the whole
-- image on every API call and on every login.
--
-- ### The bucket mirrors `business-assets`, not `design-assets`
--
-- 2 MB, and the same four content types. A profile photo renders at 28px in the
-- header and a little larger in the directory, so it is logo-like rather than
-- print artwork — the 5 MB `design-assets` ceiling exists for print-resolution
-- files and would be a limit nothing legitimate here ever approaches.
--
-- ⚠ `file_size_limit` and `allowed_mime_types` are set **here, in the insert**,
-- rather than added later. `design-assets` was created without either and read
-- NULL — "no restriction at all" — until `20261009000300` fixed it. A new bucket
-- must not reintroduce that gap: an application-side check is a second gate, not
-- a substitute for the bucket's own.
--
-- ⚠ No `image/avif`. `uploadStorageImage` refuses AVIF, and the one bucket that
-- accepts it (`inventory-assets`) needed it only to relabel three genuinely-AVIF
-- stock photos. Nothing here requires it.
--
-- Public read matches the other three buckets: the photo renders in the header on
-- every screen and in the staff list, so a private bucket would need a signed URL
-- re-issued per render. Writes go through the backend service role, which
-- bypasses RLS, so no insert/update/delete policy is granted to browser clients.
--
-- ### Order
--
-- ⚠ **ADD-only, so this must run BEFORE the API that selects `image_url`.** The
-- new `authService` select names the column explicitly; against a database
-- without it, every profile load fails and no one can sign in. (The reverse
-- direction — dropping a column the running API still selects — is the case that
-- ships *after* the API. This is the other one.)
--
-- ### No backfill
--
-- Existing rows get `image_url = null`, which is the intended "no photo" state and
-- the correct rendering for every account today. Nothing to migrate.

alter table public.profiles add column image_url text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-assets',
  'profile-assets',
  true,
  2097152,
  array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "public can read profile assets"
on storage.objects for select
using (bucket_id = 'profile-assets');
