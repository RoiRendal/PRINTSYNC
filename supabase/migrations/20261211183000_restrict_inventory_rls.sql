-- Comment 60 (Backend Inventory Authorization): the Inventory page is hidden
-- from staff, and `inventory.read` was revoked from the staff role, but the
-- Supabase SELECT policies still admitted every authenticated user in the
-- caller's branch. Hiding a page is not authorization: a direct PostgREST call
-- with a staff JWT could still read the whole branch inventory and its movement
-- ledger.
--
-- This migration makes the database policy agree with the API's permission
-- check. The service-role key used by the backend bypasses RLS, so point-of-sale
-- stock lookups continue to work; only direct client reads are affected. Writes
-- were already service-role-only through RPCs and remain unchanged.

alter policy "authenticated users can read inventory"
on public.inventory_items
using (
  exists (
    select 1
    from public.profiles p
    join public.roles r on r.id = p.role_id
    join public.role_permissions rp on rp.role_id = r.id
    join public.permissions perm on perm.id = rp.permission_id
    where p.id = auth.uid()
      and perm.key = 'inventory.read'
      and (p.can_view_all_branches or p.branch_id = inventory_items.branch_id)
  )
);

alter policy "authenticated users can read inventory movements"
on public.inventory_movements
using (
  exists (
    select 1
    from public.inventory_items i
    join public.profiles p on p.id = auth.uid()
    join public.roles r on r.id = p.role_id
    join public.role_permissions rp on rp.role_id = r.id
    join public.permissions perm on perm.id = rp.permission_id
    where i.id = inventory_movements.inventory_item_id
      and perm.key = 'inventory.read'
      and (p.can_view_all_branches or p.branch_id = i.branch_id)
  )
);
