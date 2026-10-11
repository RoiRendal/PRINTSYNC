-- Give the audit log a branch (Wave 4 / D4).
--
-- ### What was wrong
--
-- `20260910000200_audit_logging.sql` created `audit_logs` with no `branch_id`.
-- Audit rows are the one table staff will legitimately read across branches — an
-- incident is investigated by looking at everything that happened, not by looking
-- at one shop's slice — and with no column to filter or scope on, there is no
-- per-branch audit trail at all. A branch manager cannot be shown their own
-- shop's log, because the log has no idea which shop a row belongs to.
--
-- ### The column is NULLABLE, deliberately
--
-- Confirmed with Grantly 2026-10-11: do not guess which branch a historical row
-- belonged to — be transparent about it instead.
--
-- The reason is that a historical row genuinely cannot always be attributed.
-- `entity_id` is free text with no foreign key (it has to be — it survives the
-- row it names, which is the whole point of a delete record), and the entity it
-- names may itself have been deleted, renamed, or be something that was never
-- branch-owned (`auth`, `user`, `business_settings`). A guessed branch in an
-- audit trail is worse than an honest gap: it is a wrong answer presented with
-- the authority of a record.
--
-- So:
--   * backfill only where the join is unambiguous — the row names an entity that
--     still exists in a branch-owned table, and that table still has the row;
--   * leave everything else `null`, which reads as "unknown", not "no branch";
--   * do NOT add `not null`. A `not null` here would have to be filled with a
--     guess to satisfy itself.
--
-- ### "Transparent output" is a product requirement, not just a schema one
--
-- The column being nullable only helps if the surfaces that read it do not
-- quietly fill the gap in. Held to in the layers above:
--   * `audit.service.ts` returns `branchId: null` rather than omitting the field;
--   * the viewer renders an explicit `Unknown` marker for a null branch — never a
--     blank cell, and never the viewing branch's own name;
--   * a branch-scoped reader is filtered by `branch_id = <branch>`, and a
--     head-office reader gets every row INCLUDING the null-branch ones. A filter
--     that silently dropped the unknown rows would be a third way of hiding the
--     gap, after the backfill and the renderer.
--
-- ### How much the backfill is expected to leave unknown
--
-- Not stated as a number here. `audit_logs` had 131 rows when this was written,
-- but how many of them can be attributed depends on whether the live parent row
-- still exists at push time — which is a fact about the database, not about this
-- file. Asserting a figure that the push then contradicts would be exactly the
-- kind of guessed number this wave exists to refuse. The push output reports the
-- real fill count, and the rows left null are the honest remainder.

-- ─── 1. The column ────────────────────────────────────────────────────────────
--
-- `on delete restrict`, not `cascade` and not `set null`:
--   * `cascade` would let deleting a branch delete its audit trail — the record
--     of who did what would vanish with the thing it describes;
--   * `set null` would silently turn a known attribution into an unknown one,
--     which is the exact confusion this column exists to avoid.
-- A branch that has audit rows against it therefore cannot be deleted until they
-- are dealt with explicitly. That is the correct friction for an audit table.

alter table public.audit_logs
  add column if not exists branch_id uuid references public.branches(id) on delete restrict;

-- The index is `(branch_id, created_at desc)` and not `(created_at desc)` widened,
-- because every read this column enables is "this branch, newest first" — the
-- list's default order combined with its new scope. A branch-scoped page is the
-- only query shape that can use a leading-branch index, so it leads with branch.

create index if not exists audit_logs_branch_id_created_at_idx
  on public.audit_logs (branch_id, created_at desc);

-- ─── 2. Backfill what is unambiguous ─────────────────────────────────────────
--
-- One UPDATE per entity type, joining `entity_id` (text) to the table's `id`.
--
--   * The parent id is matched AS TEXT (`t.id::text = a.entity_id`) rather than
--     casting `a.entity_id` to uuid. `entity_id` is free text and NOT guaranteed
--     to be a uuid — the asset types store no id at all, and a row could carry a
--     non-uuid string — and a `uuid` cast in a `where` would raise on such a value
--     for the whole statement. Matching text against text cannot fail on bad data;
--     a row that does not match simply stays null.
--
-- Two entity types are deliberately NOT backfilled even though they name a
-- branch-owned row:
--   * `order_payment` → `order_payments` has no `branch_id` of its own; its branch
--     is inherited through `transaction_id`, and a payment row can be reached from
--     more than one direction. Attributing it would be a two-hop guess.
--   * `business_settings` → its `entity_id` is the branch id itself, so a row
--     COULD be filled exactly, but `business_settings` is legitimately cross-branch
--     and the audit row records a settings edit, not an operation in a shop. Left
--     to the explicit `null` rather than asserted.
--
-- Everything not listed here (`auth`, `user`, `design_asset`, `inventory_asset`)
-- names no branch-owned row and is left null.

update public.audit_logs a
set branch_id = t.branch_id
from public.orders t
where a.entity_type = 'order'
  and a.branch_id is null
  and t.id::text = a.entity_id;

update public.audit_logs a
set branch_id = t.branch_id
from public.sales_transactions t
where a.entity_type = 'sales_transaction'
  and a.branch_id is null
  and t.id::text = a.entity_id;

update public.audit_logs a
set branch_id = t.branch_id
from public.inventory_items t
where a.entity_type = 'inventory_item'
  and a.branch_id is null
  and t.id::text = a.entity_id;

update public.audit_logs a
set branch_id = t.branch_id
from public.designs t
where a.entity_type = 'design'
  and a.branch_id is null
  and t.id::text = a.entity_id;

update public.audit_logs a
set branch_id = t.branch_id
from public.customers t
where a.entity_type = 'customer'
  and a.branch_id is null
  and t.id::text = a.entity_id;

update public.audit_logs a
set branch_id = t.branch_id
from public.suppliers t
where a.entity_type = 'supplier'
  and a.branch_id is null
  and t.id::text = a.entity_id;

update public.audit_logs a
set branch_id = t.branch_id
from public.operating_expenses t
where a.entity_type = 'expense'
  and a.branch_id is null
  and t.id::text = a.entity_id;

-- ─── 3. `write_audit_log` learns the branch ──────────────────────────────────
--
-- Current arity: (uuid, text, text, text, jsonb, inet, text, text) — 8 args.
--
-- `p_branch_id` is APPENDED with `default null`, exactly as `p_request_id` was in
-- `20260921000400`, and for the same rolling-deploy reason: the API sends nine
-- named arguments once its backend is updated, but an instance still running the
-- previous version sends eight, and that call has to keep working until the old
-- instances are gone. The old eight-argument function is DROPPED rather than left
-- beside it, because `create or replace` with an added parameter would create a
-- second overload and make an eight-argument call ambiguous — the trap that left
-- the stale overloads cleaned up in `20260921000100`.
--
-- A `default null` on this parameter is NOT the silent-defect shape that Wave 3
-- removed from `void_transaction`. There the parameter was a SCOPE and a null
-- fallback made the branch predicate disappear, so a forgotten caller silently
-- escaped its branch. Here the parameter is DATA on a row being inserted: a null
-- stores "unknown branch", which is the same honest value the backfill leaves on
-- historical rows. It cannot widen anyone's access.

drop function if exists public.write_audit_log(uuid, text, text, text, jsonb, inet, text, text);

create or replace function public.write_audit_log(
  p_actor_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id text,
  p_metadata jsonb,
  p_ip_address inet,
  p_user_agent text,
  p_request_id text default null,
  p_branch_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.audit_logs (
    actor_id,
    action,
    entity_type,
    entity_id,
    metadata,
    ip_address,
    user_agent,
    branch_id
  )
  values (
    p_actor_id,
    p_action,
    p_entity_type,
    p_entity_id,
    -- Merged only when there is something to merge. Writing
    -- `"requestId": null` into every row written outside a request would be noise
    -- that looks like a failed lookup rather than an absent one.
    --
    -- A blank string is treated as absent for the same reason. The API already
    -- sends null rather than '', but this function is also called from the money
    -- RPCs, and one of them should not be able to write an empty id by accident.
    case
      when p_request_id is null or length(btrim(p_request_id)) = 0
        then coalesce(p_metadata, '{}'::jsonb)
      else coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('requestId', btrim(p_request_id))
    end,
    p_ip_address,
    p_user_agent,
    -- Stored as given. NO fallback to the acting user's own branch: the function
    -- has no such fact, and inventing one here would attribute a row to a shop
    -- the caller never named. A null branch is a true statement; a guessed one is
    -- not, and this is the one place in the schema where that distinction is the
    -- product.
    p_branch_id
  );
end;
$$;

-- The new signature is executable by PUBLIC by default, so the grants are
-- restated for it. `drop function` took the previous grants with it.
revoke all on function public.write_audit_log(uuid, text, text, text, jsonb, inet, text, text, uuid)
  from public, anon, authenticated;

grant execute on function public.write_audit_log(uuid, text, text, text, jsonb, inet, text, text, uuid)
  to service_role;

-- ─── 4. The five money RPCs pass the branch through ──────────────────────────
--
-- Each of the five money RPCs already takes a `p_branch_id` — Wave 3 put it on the
-- three destructive ones, and `create_order_with_items` / `replace_order_with_items`
-- / `create_transaction_with_payment` have had it since `20261002000400` and
-- `20261011000100`. So this section adds NO new parameter to any money RPC: it
-- only forwards the branch each already holds into the audit row that RPC writes
-- inside its own transaction.
--
-- ⚠ Each body below is copied VERBATIM from its defining migration with exactly one
-- added argument line inside its `perform write_audit_log` call. It was produced by
-- a script that extracts the live definition and splices that one line, rather than
-- retyped — hand-copying five long plpgsql bodies is how a money function acquires a
-- silent transcription error, and `verify-atomic-audit.mjs` compares each body
-- against its pre-Wave-4 dump precisely to catch one.
--
-- ⚠ Every `create or replace function` below has an IDENTICAL signature to its
-- current definition, so no drop is needed here: `create or replace` replaces in
-- place and keeps the existing grants. That is also why the argument lists are
-- restated in full rather than edited: a change to a parameter list would create a
-- SECOND overload and leave the branch-blind original live — the failure mode the
-- drops in section 3 and in Wave 3 guard against.
--
-- The two destructive RPCs take the branch from the locked row rather than from the
-- caller argument (`existing_transaction.branch_id` / `existing_order.branch_id`).
-- Both have already proven that value equals the caller's `p_branch_id` in their
-- `for update` predicate, and reading it off the row means the audit row cannot
-- disagree with the row it describes.

-- ── create_order_with_items ──────────────────────────────────────────────────

create or replace function public.create_order_with_items(
  p_customer text,
  p_status text,
  p_amount numeric,
  p_notes text,
  p_is_custom boolean,
  p_created_by uuid,
  p_items jsonb,
  p_customer_id uuid default null,
  p_due_date date default null,
  p_audit_request_id text default null,
  p_audit_ip_address inet default null,
  p_audit_user_agent text default null,
  -- The branch that owns the order. Required by the caller (the API reads it
  -- from the authenticated profile); defaulted to null so a stale backend still
  -- running the previous arity fails loudly on the not-null constraint rather
  -- than silently filing the order under an arbitrary branch.
  p_branch_id uuid default null
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  created_order public.orders;
  item jsonb;
  inventory_id uuid;
  item_quantity integer;
  item_name text;
  item_price numeric;
  item_line_discount numeric;
begin
  if length(btrim(coalesce(p_customer, ''))) = 0 or p_amount < 0 or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Invalid order details';
  end if;

  if p_branch_id is null then
    raise exception 'A branch is required to create an order';
  end if;

  insert into public.orders (customer, status, amount, notes, is_custom, created_by, customer_id, due_date, branch_id, reference)
  values (
    btrim(p_customer), coalesce(p_status, 'Pending'), p_amount, coalesce(p_notes, ''),
    coalesce(p_is_custom, false), p_created_by, p_customer_id, p_due_date,
    p_branch_id,
    public.next_document_number(p_branch_id, 'order')
  )
  returning * into created_order;

  for item in select * from jsonb_array_elements(p_items)
  loop
    inventory_id := nullif(item->>'itemId', '')::uuid;
    item_quantity := (item->>'quantity')::integer;
    item_name := btrim(item->>'name');
    item_price := coalesce((item->>'unitPrice')::numeric, 0);
    item_line_discount := coalesce((item->>'lineDiscount')::numeric, 0);

    if item_quantity is null or item_quantity <= 0 or item_name = '' or item_price < 0 then
      raise exception 'Invalid order item';
    end if;

    if item_line_discount < 0 or round(item_line_discount, 2) > round(item_quantity * item_price, 2) then
      raise exception 'Invalid order item discount';
    end if;

    if inventory_id is not null then
      -- The stock decrement is scoped to the same branch. An order can only
      -- reserve stock from its own branch's shelf: a Balayan order referencing a
      -- Nasugbu item would otherwise deduct Nasugbu's count from Balayan's till.
      update public.inventory_items
      set stock = stock - item_quantity
      where id = inventory_id and branch_id = p_branch_id and stock >= item_quantity;
      if not found then
        raise exception 'Inventory item is unavailable or stock is insufficient';
      end if;

      insert into public.inventory_movements (inventory_item_id, quantity, reason, actor_id)
      values (inventory_id, -item_quantity, 'Order stock reservation', p_created_by);
    end if;

    insert into public.order_items (order_id, inventory_item_id, design_id, name, quantity, unit_price, line_discount)
    values (created_order.id, inventory_id, nullif(item->>'designId', '')::uuid, item_name, item_quantity, item_price, item_line_discount);
  end loop;

  perform public.write_audit_log(
    p_actor_id => p_created_by,
    p_action => 'order.created',
    p_entity_type => 'order',
    p_entity_id => created_order.id::text,
    p_metadata => jsonb_build_object('amount', created_order.amount, 'isCustom', created_order.is_custom, 'reference', created_order.reference),
    p_ip_address => p_audit_ip_address,
    p_user_agent => p_audit_user_agent,
    p_request_id => p_audit_request_id,
    p_branch_id => p_branch_id
  );

  return created_order;
end;
$$;

-- ── replace_order_with_items ──────────────────────────────────────────────────────────

create or replace function public.replace_order_with_items(
  p_order_id uuid,
  p_customer text,
  p_status text,
  p_amount numeric,
  p_notes text,
  p_is_custom boolean,
  p_items jsonb,
  p_actor_id uuid,
  p_customer_id uuid default null,
  p_due_date date default null,
  p_expected_updated_at timestamptz default null,
  p_audit_request_id text default null,
  p_audit_ip_address inet default null,
  p_audit_user_agent text default null,
  p_branch_id uuid default null
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  existing_order public.orders;
  updated_order public.orders;
  item jsonb;
  existing_item record;
  inventory_id uuid;
  item_quantity integer;
  item_name text;
  item_price numeric;
  item_line_discount numeric;
begin
  select * into existing_order
  from public.orders
  where id = p_order_id
  for update;

  if existing_order.id is null then
    raise exception 'Order not found';
  end if;

  if p_expected_updated_at is not null and existing_order.updated_at <> p_expected_updated_at then
    raise exception 'This order was changed by someone else while you were editing it.'
      using detail = json_build_object(
        'orderId', p_order_id,
        'expectedUpdatedAt', p_expected_updated_at,
        'currentUpdatedAt', existing_order.updated_at
      )::text;
  end if;

  if length(btrim(coalesce(p_customer, ''))) = 0 or p_amount < 0 or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Invalid order details';
  end if;

  -- Release the previously reserved stock back to the branch's own shelf.
  for existing_item in
    select inventory_item_id, quantity
    from public.order_items
    where order_id = p_order_id and inventory_item_id is not null
  loop
    update public.inventory_items
    set stock = stock + existing_item.quantity
    where id = existing_item.inventory_item_id;

    insert into public.inventory_movements (inventory_item_id, quantity, reason, actor_id)
    values (existing_item.inventory_item_id, existing_item.quantity, 'Order stock release for update', p_actor_id);
  end loop;

  delete from public.order_items where order_id = p_order_id;
  update public.orders
  set customer = btrim(p_customer),
      status = p_status,
      amount = p_amount,
      notes = coalesce(p_notes, ''),
      is_custom = coalesce(p_is_custom, false),
      customer_id = coalesce(p_customer_id, customer_id),
      due_date = coalesce(p_due_date, due_date)
  where id = p_order_id
  returning * into updated_order;

  for item in select * from jsonb_array_elements(p_items)
  loop
    inventory_id := nullif(item->>'itemId', '')::uuid;
    item_quantity := (item->>'quantity')::integer;
    item_name := btrim(item->>'name');
    item_price := coalesce((item->>'unitPrice')::numeric, 0);
    item_line_discount := coalesce((item->>'lineDiscount')::numeric, 0);

    if item_quantity is null or item_quantity <= 0 or item_name = '' or item_price < 0 then
      raise exception 'Invalid order item';
    end if;

    if item_line_discount < 0 or round(item_line_discount, 2) > round(item_quantity * item_price, 2) then
      raise exception 'Invalid order item discount';
    end if;

    if inventory_id is not null then
      -- `coalesce(p_branch_id, updated_order.branch_id)` so an older caller that
      -- does not send a branch still gets the correct scoping from the order
      -- itself. The order's branch is the authority; the parameter is an
      -- optimisation that lets the index be used directly.
      update public.inventory_items
      set stock = stock - item_quantity
      where id = inventory_id
        and branch_id = coalesce(p_branch_id, updated_order.branch_id)
        and stock >= item_quantity;
      if not found then
        raise exception 'Inventory item is unavailable or stock is insufficient';
      end if;

      insert into public.inventory_movements (inventory_item_id, quantity, reason, actor_id)
      values (inventory_id, -item_quantity, 'Order stock reservation for update', p_actor_id);
    end if;

    insert into public.order_items (order_id, inventory_item_id, design_id, name, quantity, unit_price, line_discount)
    values (p_order_id, inventory_id, nullif(item->>'designId', '')::uuid, item_name, item_quantity, item_price, item_line_discount);
  end loop;

  perform public.write_audit_log(
    p_actor_id => p_actor_id,
    p_action => 'order.updated',
    p_entity_type => 'order',
    p_entity_id => updated_order.id::text,
    p_metadata => jsonb_build_object('status', updated_order.status),
    p_ip_address => p_audit_ip_address,
    p_user_agent => p_audit_user_agent,
    p_request_id => p_audit_request_id,
    p_branch_id => p_branch_id
  );

  return updated_order;
end;
$$;

-- ── create_transaction_with_payment ──────────────────────────────────────────────────────────

create or replace function public.create_transaction_with_payment(
  p_subtotal numeric,
  p_discount numeric,
  p_tax numeric,
  p_total numeric,
  p_payment_method text,
  p_received_amount numeric,
  p_created_by uuid,
  p_items jsonb,
  p_idempotency_key text default null,
  p_audit_request_id text default null,
  p_audit_ip_address inet default null,
  p_audit_user_agent text default null,
  p_customer text default null,
  p_customer_id uuid default null,
  p_branch_id uuid default null
)
returns public.sales_transactions
language plpgsql
security definer
set search_path = public
as $$
declare
  created_transaction public.sales_transactions;
  existing_transaction public.sales_transactions;
  item jsonb;
  inventory_id uuid;
  item_quantity integer;
  item_name text;
  item_price numeric;
  item_line_discount numeric;
  item_stock integer;
  stock_item_name text;
  calculated_subtotal numeric := 0;
  calculated_line_discounts numeric := 0;
begin
  -- ── Replay guard. MUST run before the branch is validated. ─────────────────
  -- A replay of a committed checkout must return the original sale unchanged, so
  -- it must not be blocked by anything — including a branch check that a retry
  -- from a differently-configured client might fail.
  if p_idempotency_key is not null then
    if length(btrim(p_idempotency_key)) not between 8 and 128 then
      raise exception 'Invalid idempotency key';
    end if;

    select * into existing_transaction
    from public.sales_transactions
    where idempotency_key = p_idempotency_key
      and branch_id = p_branch_id;

    if found then
      return existing_transaction;
    end if;
  end if;

  if p_discount < 0 or p_tax < 0 or p_payment_method not in ('Cash', 'Card', 'Custom Order')
    or p_received_amount <= 0 or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Invalid transaction details';
  end if;

  -- NEW: a sale without a branch is not a sale this system can file.
  if p_branch_id is null then
    raise exception 'A branch is required to record a sale';
  end if;

  for item in select * from jsonb_array_elements(p_items)
  loop
    inventory_id := nullif(item->>'itemId', '')::uuid;
    item_quantity := (item->>'quantity')::integer;
    item_name := btrim(item->>'name');
    item_price := coalesce((item->>'unitPrice')::numeric, 0);
    item_line_discount := coalesce((item->>'lineDiscount')::numeric, 0);

    if item_quantity is null or item_quantity <= 0 or item_name = '' or item_price < 0 then
      raise exception 'Invalid transaction item';
    end if;

    if item_line_discount < 0 or round(item_line_discount, 2) > round(item_quantity * item_price, 2) then
      raise exception 'Invalid transaction item discount';
    end if;

    if inventory_id is not null then
      perform 1 from public.inventory_items where id = inventory_id;
      if not found then
        raise exception 'Inventory item not found';
      end if;
    end if;

    calculated_subtotal := calculated_subtotal + (item_quantity * item_price);
    calculated_line_discounts := calculated_line_discounts + item_line_discount;
  end loop;

  if round(calculated_subtotal, 2) <> round(p_subtotal, 2)
    or round(calculated_line_discounts, 2) > round(p_discount, 2)
    or p_discount > p_subtotal
    or round(p_subtotal - p_discount + p_tax, 2) <> round(p_total, 2)
    or round(p_received_amount, 2) <> round(p_total, 2) then
    raise exception 'Transaction totals do not match the items';
  end if;

  -- ── Insert. The unique index is what actually makes this concurrency-safe. ──
  begin
    insert into public.sales_transactions (
      subtotal, discount, tax, total, payment_method, created_by, idempotency_key, customer, customer_id,
      branch_id, reference
    )
    values (
      p_subtotal, p_discount, p_tax, p_total, p_payment_method, p_created_by, p_idempotency_key,
      btrim(coalesce(p_customer, '')), p_customer_id,
      p_branch_id,
      public.next_document_number(p_branch_id, 'sale')
    )
    returning * into created_transaction;
  exception when unique_violation then
    select * into existing_transaction
    from public.sales_transactions
    where idempotency_key = p_idempotency_key
      and branch_id = p_branch_id;

    if not found then
      raise;
    end if;

    return existing_transaction;
  end;

  for item in select * from jsonb_array_elements(p_items)
  loop
    inventory_id := nullif(item->>'itemId', '')::uuid;
    item_quantity := (item->>'quantity')::integer;
    item_name := btrim(item->>'name');
    item_price := coalesce((item->>'unitPrice')::numeric, 0);
    item_line_discount := coalesce((item->>'lineDiscount')::numeric, 0);

    if inventory_id is not null then
      -- NEW: the row lock and the stock comparison are on the branch's own item.
      -- The predicate includes `branch_id = p_branch_id`, so a Nasugbu till
      -- cannot sell down a Balayan shelf even if it is handed a Balayan item id.
      select name, stock
        into stock_item_name, item_stock
      from public.inventory_items
      where id = inventory_id and branch_id = p_branch_id
      for update;

      if not found then
        raise exception 'Inventory item not found for this branch';
      end if;

      if item_stock < item_quantity then
        raise exception 'Only % left in stock for "%" (% requested).',
          item_stock, stock_item_name, item_quantity
          using detail = json_build_object(
            'itemId', inventory_id,
            'itemName', stock_item_name,
            'available', item_stock,
            'requested', item_quantity
          )::text;
      end if;

      update public.inventory_items
      set stock = stock - item_quantity
      where id = inventory_id;

      insert into public.inventory_movements (inventory_item_id, quantity, reason, actor_id)
      values (inventory_id, -item_quantity, 'Transaction stock deduction', p_created_by);
    end if;

    insert into public.sales_transaction_items (transaction_id, inventory_item_id, name, quantity, unit_price, line_discount)
    values (created_transaction.id, inventory_id, item_name, item_quantity, item_price, item_line_discount);
  end loop;

  insert into public.payments (transaction_id, amount, method, received_by)
  values (created_transaction.id, p_received_amount, p_payment_method, p_created_by);

  perform public.write_audit_log(
    p_actor_id => p_created_by,
    p_action => 'transaction.created',
    p_entity_type => 'sales_transaction',
    p_entity_id => created_transaction.id::text,
    p_metadata => jsonb_build_object('total', created_transaction.total, 'paymentMethod', created_transaction.payment_method, 'reference', created_transaction.reference),
    p_ip_address => p_audit_ip_address,
    p_user_agent => p_audit_user_agent,
    p_request_id => p_audit_request_id,
    p_branch_id => p_branch_id
  );

  return created_transaction;
end;
$$;

-- ── void_transaction ──────────────────────────────────────────────────────────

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
    p_request_id => p_audit_request_id,
    p_branch_id => existing_transaction.branch_id
  );

  return existing_transaction;
end;
$$;

-- ── delete_order_with_items ──────────────────────────────────────────────────────────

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
    p_request_id => p_audit_request_id,
    p_branch_id => existing_order.branch_id
  );
end;
$$;
