-- Erasing a receipt gets its own capability.
--
-- `DELETE /api/v1/payments/transactions/:id` takes a sale out of the history for
-- good. That is a stronger act than voiding it, and a different one: a void keeps
-- the record and marks it reversed, so the counter can still reprint the slip
-- that proves which sale was undone, while this removes the sale, its line items
-- and its payment row. Giving the two the same key would have made "reverse this
-- sale" and "erase this sale" one grant — the mistake `order_payments.delete`
-- was split out to fix (20260921000300).
--
-- Admin and owner only. Staff deliberately keep `payments.read`,
-- `payments.create` and `payments.void` and do not gain this: a clerk reverses a
-- mis-rung sale, and erasing the record of one is a bookkeeping act.
--
-- The route also refuses anything not already `voided`, so a live sale has to be
-- reversed before it can be removed. That guard is what stops a single
-- misdirected click from destroying a sale that took money and moved stock.
--
-- ORDERING: this migration must be applied **before** the matching route ships.
-- The new route is gated on `payments.delete`; against a database without this
-- grant it would 403 for everyone, owner included. Applying it first is safe in
-- the other direction — nothing reads the key until the route exists.
--
-- `owner` is granted explicitly rather than by the cross join in
-- 20261002000200_branches.sql. That statement ran once, against the permission
-- rows that existed then, so a key added afterwards has to be granted here or
-- the owner role would silently not have it.

insert into public.permissions (key, description)
values
  ('payments.delete', 'Permanently delete voided sales')
on conflict (key) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.key in ('payments.delete')
where roles.name in ('admin', 'owner')
on conflict do nothing;
