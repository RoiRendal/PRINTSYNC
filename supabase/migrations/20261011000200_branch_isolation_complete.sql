-- Finish branch isolation at the boundary: a per-branch natural key, and a branch
-- on the three destructive RPCs.
--
-- ### D2 — `inventory_items.sku` was unique globally
--
-- `20260910000700_inventory.sql:3` declared `sku text not null unique`, and
-- `20261002000300_branch_scoping.sql:40-44` deferred the fix to a "Phase 3" that
-- was never written. The consequence is that Nasugbu cannot create `SKU-001`
-- because Balayan already owns it — the two-branch rollout's core promise is
-- violated at the natural key.
--
-- Verified live before writing this (2026-10-11): a POST of a Balayan sku into
-- Nasugbu is rejected with
--   `23505 … violates unique constraint "inventory_items_sku_key"`,
--   `Key (sku)=(INK-STARTER-CMYK) alone`
-- — the constraint is global and named `inventory_items_sku_key`, exactly as the
-- plan predicted. Confirmed rather than assumed: a wrong name in the `drop`
-- below would leave the global constraint in place and the fix would silently do
-- nothing.
--
-- Pre-flight (live, 2026-10-11): 60 inventory rows, 60 distinct skus, and **zero**
-- skus spanning more than one branch — so the composite constraint builds. Both
-- branches hold stock (Balayan 22 items, Nasugbu 38), so the defect is genuinely
-- live rather than latent.
--
-- ### D6 — three destructive RPCs took an id alone
--
-- `adjust_inventory_stock`, `void_transaction` and `delete_order_with_items` all
-- act on a row **by id**, with no branch in the predicate. The application
-- compensates with a pre-check (`inventory.service.ts:170` says so in a comment),
-- but that is check-then-act across two round trips — the lock is taken after the
-- check — and one forgotten call site bypasses it entirely. Moving the check
-- inside the function removes the TOCTOU as well: lock, check and write happen in
-- one transaction.
--
-- ⚠ Postgres overloads on name **and** argument types. `create or replace
-- function` with a changed parameter list creates a **second** overload and the
-- old one stays live and callable. So each function is dropped by its **current
-- full arity** first, and the arities here were verified two ways rather than
-- copied from the plan:
--
--   * by reading the defining migration — `20260921000500` for the two money
--     RPCs (its `drop … (uuid, uuid)` lines are the *pre-audit* two-arg versions,
--     NOT the current ones), and `20260910000700` for `adjust_inventory_stock`;
--   * live, by calling each with its expected parameter names. All three resolved
--     and failed *inside* the body with a business error (`P0001`), which proves
--     the live signature matches:
--       adjust_inventory_stock     → 'Inventory item not found …'
--       void_transaction           → 'Transaction is not available for voiding'
--       delete_order_with_items    → 'Order not found'
--
-- A live probe with an unknown parameter name does **not** leak the signature
-- (PostgREST answers `PGRST202` without listing the real params), and neither does
-- calling with no arguments — so a resolving call is the reliable confirmation.
--
-- ⚠ `20261002000400` already dropped `void_transaction(uuid, uuid)`. That is the
-- two-arg version, not the current one. Dropping the wrong arity is the exact
-- failure mode here: it matches nothing, `create or replace` adds an overload, and
-- the branch-blind original stays live and stays called.
--
-- After the push, re-check pre-flight §5: if any of these three shows **two**
-- arities, the drop was for the wrong arity and this wave has to be redone.

-- ─── D2: the natural key becomes per-branch ──────────────────────────────────

alter table public.inventory_items
  drop constraint if exists inventory_items_sku_key;

alter table public.inventory_items
  add constraint inventory_items_branch_id_sku_key unique (branch_id, sku);

-- ─── D6: adjust_inventory_stock ──────────────────────────────────────────────
--
-- Current arity: (uuid, integer, text, uuid) — 4 args. `p_branch_id` is appended
-- with no default, so every caller must be updated; a default would let a
-- forgotten call site silently fall back to a branch-less write, which is the
-- failure this wave exists to remove.

drop function if exists public.adjust_inventory_stock(uuid, integer, text, uuid);

create or replace function public.adjust_inventory_stock(
  p_item_id uuid,
  p_quantity integer,
  p_reason text,
  p_actor_id uuid,
  p_branch_id uuid
)
returns public.inventory_items
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_item public.inventory_items;
begin
  if p_quantity = 0 or length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Invalid inventory movement';
  end if;

  -- The branch predicate is folded into the UPDATE rather than checked first, so
  -- there is no window between the check and the write: an item belonging to
  -- another branch simply matches nothing and falls through to the same
  -- "not found" refusal a missing id gets. That also means a cross-branch
  -- attempt is indistinguishable from a missing item — which is the correct
  -- answer, since the caller has no business knowing the other branch's stock
  -- exists.
  update public.inventory_items
  set stock = stock + p_quantity
  where id = p_item_id
    and branch_id = p_branch_id
    and stock + p_quantity >= 0
  returning * into updated_item;

  if updated_item.id is null then
    raise exception 'Inventory item not found or stock cannot become negative';
  end if;

  insert into public.inventory_movements (inventory_item_id, quantity, reason, actor_id)
  values (p_item_id, p_quantity, btrim(p_reason), p_actor_id);

  return updated_item;
end;
$$;

revoke all on function public.adjust_inventory_stock(uuid, integer, text, uuid, uuid)
  from public, anon, authenticated;

grant execute on function public.adjust_inventory_stock(uuid, integer, text, uuid, uuid)
  to service_role;

-- ─── D6: void_transaction ────────────────────────────────────────────────────
--
-- Current arity: (uuid, uuid, text, inet, text) — 5 args.

drop function if exists public.void_transaction(uuid, uuid, text, inet, text);

create or replace function public.void_transaction(
  p_transaction_id uuid,
  p_voided_by uuid,
  p_branch_id uuid,
  p_audit_request_id text default null,
  p_audit_ip_address inet default null,
  p_audit_user_agent text default null
)
returns public.sales_transactions
language plpgsql
security definer
set search_path = public
as $$
declare
  existing_transaction public.sales_transactions;
  item record;
begin
  -- No default on `p_branch_id` and no `is null` escape hatch: the predicate is
  -- always applied, so a caller that forgets the branch gets a refusal rather
  -- than a branch-blind void. A default of `null` here would have reproduced the
  -- exact defect this wave removes, while looking like a successful fix.
  --
  -- ⚠ `p_branch_id` sits BEFORE the defaulted `p_audit_*` parameters, not after.
  -- Postgres rejects a required parameter that follows one with a default
  -- ("input parameters after one with a default value must also have defaults").
  -- Every caller passes NAMED arguments (`{ p_transaction_id: …, p_branch_id: … }`),
  -- so the position is invisible to them; the alternative — defaulting it to null —
  -- is the silent-defect option this wave exists to remove.
  select * into existing_transaction
  from public.sales_transactions
  where id = p_transaction_id
    and branch_id = p_branch_id
  for update;

  if existing_transaction.id is null then
    raise exception 'Transaction is not available for voiding';
  end if;

  if existing_transaction.status <> 'completed' then
    raise exception 'Transaction is not available for voiding';
  end if;

  for item in
    select inventory_item_id, quantity
    from public.sales_transaction_items
    where transaction_id = p_transaction_id and inventory_item_id is not null
  loop
    update public.inventory_items
    set stock = stock + item.quantity
    where id = item.inventory_item_id;

    insert into public.inventory_movements (inventory_item_id, quantity, reason, actor_id)
    values (item.inventory_item_id, item.quantity, 'Transaction stock restoration for void', p_voided_by);
  end loop;

  update public.sales_transactions
  set status = 'voided', voided_at = now(), voided_by = p_voided_by
  where id = p_transaction_id
  returning * into existing_transaction;

  update public.payments
  set status = 'voided', voided_at = now()
  where transaction_id = p_transaction_id and status = 'captured';

  perform public.write_audit_log(
    p_actor_id => p_voided_by,
    p_action => 'transaction.voided',
    p_entity_type => 'sales_transaction',
    p_entity_id => existing_transaction.id::text,
    p_metadata => '{}'::jsonb,
    p_ip_address => p_audit_ip_address,
    p_user_agent => p_audit_user_agent,
    p_request_id => p_audit_request_id
  );

  return existing_transaction;
end;
$$;

revoke all on function public.void_transaction(uuid, uuid, uuid, text, inet, text)
  from public, anon, authenticated;

grant execute on function public.void_transaction(uuid, uuid, uuid, text, inet, text)
  to service_role;

-- ─── D6: delete_order_with_items ─────────────────────────────────────────────
--
-- Current arity: (uuid, uuid, text, inet, text) — 5 args.

drop function if exists public.delete_order_with_items(uuid, uuid, text, inet, text);

create or replace function public.delete_order_with_items(
  p_order_id uuid,
  p_actor_id uuid,
  p_branch_id uuid,
  p_audit_request_id text default null,
  p_audit_ip_address inet default null,
  p_audit_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  existing_order public.orders;
  existing_item record;
begin
  -- Required, and ordered before the defaulted audit params — see the note in
  -- `void_transaction` for both.
  select * into existing_order
  from public.orders
  where id = p_order_id
    and branch_id = p_branch_id
  for update;

  if existing_order.id is null then
    raise exception 'Order not found';
  end if;

  for existing_item in
    select inventory_item_id, quantity
    from public.order_items
    where order_id = p_order_id and inventory_item_id is not null
  loop
    update public.inventory_items
    set stock = stock + existing_item.quantity
    where id = existing_item.inventory_item_id;

    insert into public.inventory_movements (inventory_item_id, quantity, reason, actor_id)
    values (existing_item.inventory_item_id, existing_item.quantity, 'Order stock release for deletion', p_actor_id);
  end loop;

  delete from public.orders where id = p_order_id;

  -- `entity_id` is text with no foreign key, so it survives the row it names.
  perform public.write_audit_log(
    p_actor_id => p_actor_id,
    p_action => 'order.deleted',
    p_entity_type => 'order',
    p_entity_id => p_order_id::text,
    p_metadata => '{}'::jsonb,
    p_ip_address => p_audit_ip_address,
    p_user_agent => p_audit_user_agent,
    p_request_id => p_audit_request_id
  );
end;
$$;

revoke all on function public.delete_order_with_items(uuid, uuid, uuid, text, inet, text)
  from public, anon, authenticated;

grant execute on function public.delete_order_with_items(uuid, uuid, uuid, text, inet, text)
  to service_role;
