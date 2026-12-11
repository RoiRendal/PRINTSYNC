-- Comment 66 (Design Image Access): customer artwork was stored in a public
-- Storage bucket. Anyone who obtained an object URL could open the full-size
-- artwork without signing in, and the URL never expired. The API already
-- authorizes design reads, but the object itself did not.
--
-- Make the bucket private and remove the blanket SELECT policy. The backend
-- reads through the service-role key and returns short-lived signed URLs to
-- authorized callers, so the existing role/branch permission checks still
-- decide who can see a design. Direct anonymous or authenticated Storage reads
-- now have no policy and are denied by default.

update storage.buckets
set public = false
where id = 'design-assets';

drop policy if exists "public can read design assets" on storage.objects;

do $$
begin
  if not exists (select 1 from storage.buckets where id = 'design-assets') then
    raise exception 'design-assets bucket not found; this migration expected it to exist';
  end if;
end $$;
