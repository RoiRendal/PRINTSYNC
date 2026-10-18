-- Record which printing process each apparel line runs on, and the printing
-- charge the order carries.
--
-- ### What the feature is
--
-- The till gains two facts for a custom (apparel) order:
--
--   * a per-line `printType` — `sublimation` or `dtf`, the two processes IC
--     Printing Services offers. Per LINE, not per order: one job can carry a
--     sublimated jersey and a DTF-printed shirt, and the production floor reads
--     the process off the line it is about to run.
--   * an order-level `printing_cost` — the charge for the printing service
--     itself, typed beside the discount and the VAT rate in the till's money
--     breakdown, taxed with them, and part of `amount`.
--
-- ### The columns
--
-- `printing_cost` is `not null default 0` like `amount`: every existing order
-- reads back as carrying no printing charge, and a new one states its figure
-- explicitly. `print_type` is nullable with no default — a line that is not
-- printed (plain stock, a legacy order) has no process to name, and inventing
-- one would be a lie on the job ticket.
--
-- ### The RPC arities change, so both functions are dropped first
--
-- Adding a parameter to an RPC without dropping the old arity leaves a SECOND
-- overload live, and the branch-blind original stays callable. Each `drop
-- function` below names the EXACT current type list, read out of the live
-- definitions in 20261011000300 (13 arguments for the create, 15 for the
-- replace) — never out of a document.
--
-- The bodies are carried over VERBATIM from 20261011000300 with exactly these
-- additions spliced in: the new parameter, the printing_cost write, the
-- per-line `printType` parse/validate/store, and the `create or replace`
-- grants restated for the new arities. `printType` is validated twice on
-- purpose — once in the body, so the failure names the field, and once by the
-- check constraint, so a future caller that bypasses the body still cannot
-- store a third process this shop does not offer.

alter table public.orders add column if not exists printing_cost numeric(12, 2) not null default 0 check (printing_cost >= 0);

alter table public.order_items add column if not exists print_type text;
alter table public.order_items drop constraint if exists order_items_print_type_check;
alter table public.order_items add constraint order_items_print_type_check
  check (print_type is null or print_type in ('sublimation', 'dtf'));

drop function if exists public.create_order_with_items(text, text, numeric, text, boolean, uuid, jsonb, uuid, date, text, inet, text, uuid);
drop function if exists public.replace_order_with_items(uuid, text, text, numeric, text, boolean, jsonb, uuid, uuid, date, timestamptz, text, inet, text, uuid);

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
  p_printing_cost numeric default 0,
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
  item_print_type text;
begin
  if length(btrim(coalesce(p_customer, ''))) = 0 or p_amount < 0 or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Invalid order details';
  end if;

  if p_branch_id is null then
    raise exception 'A branch is required to create an order';
  end if;

  insert into public.orders (customer, status, amount, notes, is_custom, created_by, customer_id, due_date, branch_id, reference, printing_cost)
  values (
    btrim(p_customer), coalesce(p_status, 'Pending'), p_amount, coalesce(p_notes, ''),
    coalesce(p_is_custom, false), p_created_by, p_customer_id, p_due_date,
    coalesce(p_printing_cost, 0),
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
    item_print_type := nullif(btrim(item->>'printType'), '');

    if item_quantity is null or item_quantity <= 0 or item_name = '' or item_price < 0 then
      raise exception 'Invalid order item';
    end if;

    if item_line_discount < 0 or round(item_line_discount, 2) > round(item_quantity * item_price, 2) then
      raise exception 'Invalid order item discount';
    end if;

    if item_print_type is not null and item_print_type not in ('sublimation', 'dtf') then
      raise exception 'Invalid order item print type';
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

    insert into public.order_items (order_id, inventory_item_id, design_id, name, quantity, unit_price, line_discount, print_type)
    values (created_order.id, inventory_id, nullif(item->>'designId', '')::uuid, item_name, item_quantity, item_price, item_line_discount, item_print_type);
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
  p_printing_cost numeric default null,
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
  item_print_type text;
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
      printing_cost = coalesce(p_printing_cost, printing_cost),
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
    item_print_type := nullif(btrim(item->>'printType'), '');

    if item_quantity is null or item_quantity <= 0 or item_name = '' or item_price < 0 then
      raise exception 'Invalid order item';
    end if;

    if item_line_discount < 0 or round(item_line_discount, 2) > round(item_quantity * item_price, 2) then
      raise exception 'Invalid order item discount';
    end if;

    if item_print_type is not null and item_print_type not in ('sublimation', 'dtf') then
      raise exception 'Invalid order item print type';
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

    insert into public.order_items (order_id, inventory_item_id, design_id, name, quantity, unit_price, line_discount, print_type)
    values (p_order_id, inventory_id, nullif(item->>'designId', '')::uuid, item_name, item_quantity, item_price, item_line_discount, item_print_type);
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

revoke all on function public.create_order_with_items(text, text, numeric, text, boolean, uuid, jsonb, uuid, date, numeric, text, inet, text, uuid) from public, anon, authenticated;

grant execute on function public.create_order_with_items(text, text, numeric, text, boolean, uuid, jsonb, uuid, date, numeric, text, inet, text, uuid) to service_role;

revoke all on function public.replace_order_with_items(uuid, text, text, numeric, text, boolean, jsonb, uuid, uuid, date, numeric, timestamptz, text, inet, text, uuid) from public, anon, authenticated;

grant execute on function public.replace_order_with_items(uuid, text, text, numeric, text, boolean, jsonb, uuid, uuid, date, numeric, timestamptz, text, inet, text, uuid) to service_role;
