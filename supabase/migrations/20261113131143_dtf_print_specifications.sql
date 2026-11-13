-- Persist DTF print sizes and side selection with each custom-order line.
alter table public.order_items add column if not exists dtf_front_print_size text;
alter table public.order_items add column if not exists dtf_back_print_size text;
alter table public.order_items add column if not exists print_sides text;

alter table public.order_items drop constraint if exists order_items_dtf_front_print_size_check;
alter table public.order_items add constraint order_items_dtf_front_print_size_check
  check (dtf_front_print_size is null or dtf_front_print_size in ('4x4', '6x8', 'a4', 'a3'));
alter table public.order_items drop constraint if exists order_items_dtf_back_print_size_check;
alter table public.order_items add constraint order_items_dtf_back_print_size_check
  check (dtf_back_print_size is null or dtf_back_print_size in ('6x8', 'a4', 'a3', '12x16'));
alter table public.order_items drop constraint if exists order_items_print_sides_check;
alter table public.order_items add constraint order_items_print_sides_check
  check (print_sides is null or print_sides in ('front-only', 'front-back'));
alter table public.order_items drop constraint if exists order_items_print_specifications_check;
alter table public.order_items add constraint order_items_print_specifications_check
  check (
    (print_sides is null and dtf_front_print_size is null and dtf_back_print_size is null)
    or (print_type is not null and print_type = 'dtf' and print_sides = 'front-only' and dtf_front_print_size is not null and dtf_back_print_size is null)
    or (print_type is not null and print_type = 'dtf' and print_sides = 'front-back' and dtf_front_print_size is not null and dtf_back_print_size is not null)
  );

drop function if exists public.create_order_with_items(text, text, numeric, text, boolean, uuid, jsonb, uuid, date, text, inet, text, uuid, numeric, numeric);
drop function if exists public.replace_order_with_items(uuid, text, text, numeric, text, boolean, jsonb, uuid, uuid, date, timestamptz, text, inet, text, uuid, numeric, numeric);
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
  p_branch_id uuid default null,
  -- What the till charged on top of the lines: the VAT rate the job was rung up
  -- at, and the whole-cart discount the cashier typed. Null means "not
  -- recorded" — an order written before the till sent them, or a caller that
  -- does not know about them — and the cart then keeps the shop's default rate
  -- rather than being handed a fabricated one.
  p_vat_rate numeric default null,
  p_cart_discount numeric default null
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
  item_print_cost numeric;
  item_front_size text;
  item_back_size text;
  item_print_sides text;
  calculated_print_cost numeric := 0;
begin
  if length(btrim(coalesce(p_customer, ''))) = 0 or p_amount < 0 or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Invalid order details';
  end if;

  if p_branch_id is null then
    raise exception 'A branch is required to create an order';
  end if;

  if p_vat_rate is not null and p_vat_rate < 0 then
    raise exception 'Invalid order VAT rate';
  end if;

  if p_cart_discount is not null and p_cart_discount < 0 then
    raise exception 'Invalid order cart discount';
  end if;

  -- The header carries the SUM of the lines' printing charges, so it has to be
  -- known before the row is written. This pass used to live inside the item loop
  -- below — which runs AFTER the INSERT — so every order was created with
  -- printing_cost = 0 and the job ticket could not tell the charge from the VAT.
  for item in select * from jsonb_array_elements(p_items)
  loop
    calculated_print_cost := calculated_print_cost + coalesce((item->>'printingCost')::numeric, 0);
  end loop;

  insert into public.orders (customer, status, amount, notes, is_custom, created_by, customer_id, due_date, branch_id, reference, printing_cost, vat_rate, cart_discount)
  values (
    btrim(p_customer), coalesce(p_status, 'Pending'), p_amount, coalesce(p_notes, ''),
    coalesce(p_is_custom, false), p_created_by, p_customer_id, p_due_date,
    p_branch_id,
    public.next_document_number(p_branch_id, 'order'),
    calculated_print_cost,
    p_vat_rate,
    p_cart_discount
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
    item_print_cost := coalesce((item->>'printingCost')::numeric, 0);
    item_front_size := nullif(btrim(item->>'dtfFrontPrintSize'), '');
    item_back_size := nullif(btrim(item->>'dtfBackPrintSize'), '');
    item_print_sides := nullif(btrim(item->>'printSides'), '');

    if item_quantity is null or item_quantity <= 0 or item_name = '' or item_price < 0 then
      raise exception 'Invalid order item';
    end if;

    if item_line_discount < 0 or round(item_line_discount, 2) > round(item_quantity * item_price, 2) then
      raise exception 'Invalid order item discount';
    end if;

    if item_print_type is not null and item_print_type not in ('sublimation', 'dtf') then
      raise exception 'Invalid order item print type';
    end if;

    if item_print_cost < 0 then
      raise exception 'Invalid order item printing cost';
    end if;

    if item_print_type = 'dtf' and (item_front_size is not null or item_back_size is not null or item_print_sides is not null) then
      if item_front_size is null or item_front_size not in ('4x4', '6x8', 'a4', 'a3')
        or item_print_sides is null or item_print_sides not in ('front-only', 'front-back')
        or (item_print_sides = 'front-back' and (item_back_size is null or item_back_size not in ('6x8', 'a4', 'a3', '12x16')))
        or (item_print_sides = 'front-only' and item_back_size is not null) then
        raise exception 'Invalid DTF print specifications';
      end if;
    elsif item_print_type is distinct from 'dtf' and (item_front_size is not null or item_back_size is not null or item_print_sides is not null) then
      raise exception 'DTF specifications require the DTF print type';
    end if;

    -- No accumulation here: the header's figure is summed in the pass above,
    -- which has to run before the row it belongs to is written.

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

    insert into public.order_items (order_id, inventory_item_id, design_id, name, quantity, unit_price, line_discount, print_type, printing_cost, dtf_front_print_size, dtf_back_print_size, print_sides)
    values (created_order.id, inventory_id, nullif(item->>'designId', '')::uuid, item_name, item_quantity, item_price, item_line_discount, item_print_type, item_print_cost, item_front_size, item_back_size, item_print_sides);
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
  p_expected_updated_at timestamptz default null,
  p_audit_request_id text default null,
  p_audit_ip_address inet default null,
  p_audit_user_agent text default null,
  p_branch_id uuid default null,
  -- The same pair as `create_order_with_items`. Coalesced into the row below,
  -- so a caller that does not send them keeps what the order already carries.
  p_vat_rate numeric default null,
  p_cart_discount numeric default null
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
  item_print_cost numeric;
  item_front_size text;
  item_back_size text;
  item_print_sides text;
  calculated_print_cost numeric := 0;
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

  if p_vat_rate is not null and p_vat_rate < 0 then
    raise exception 'Invalid order VAT rate';
  end if;

  if p_cart_discount is not null and p_cart_discount < 0 then
    raise exception 'Invalid order cart discount';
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

  -- The header's printing charge is the SUM of the lines about to be written, so
  -- it has to be known before the header row is updated. This pass used to live
  -- inside the item loop below — which runs AFTER the UPDATE — so every edit
  -- wrote printing_cost = 0 over the order's real figure.
  for item in select * from jsonb_array_elements(p_items)
  loop
    calculated_print_cost := calculated_print_cost + coalesce((item->>'printingCost')::numeric, 0);
  end loop;

  update public.orders
  set customer = btrim(p_customer),
      status = p_status,
      amount = p_amount,
      printing_cost = calculated_print_cost,
      notes = coalesce(p_notes, ''),
      is_custom = coalesce(p_is_custom, false),
      customer_id = coalesce(p_customer_id, customer_id),
      due_date = coalesce(p_due_date, due_date),
      vat_rate = coalesce(p_vat_rate, vat_rate),
      cart_discount = coalesce(p_cart_discount, cart_discount)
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
    item_print_cost := coalesce((item->>'printingCost')::numeric, 0);
    item_front_size := nullif(btrim(item->>'dtfFrontPrintSize'), '');
    item_back_size := nullif(btrim(item->>'dtfBackPrintSize'), '');
    item_print_sides := nullif(btrim(item->>'printSides'), '');

    if item_quantity is null or item_quantity <= 0 or item_name = '' or item_price < 0 then
      raise exception 'Invalid order item';
    end if;

    if item_line_discount < 0 or round(item_line_discount, 2) > round(item_quantity * item_price, 2) then
      raise exception 'Invalid order item discount';
    end if;

    if item_print_type is not null and item_print_type not in ('sublimation', 'dtf') then
      raise exception 'Invalid order item print type';
    end if;

    if item_print_cost < 0 then
      raise exception 'Invalid order item printing cost';
    end if;

    if item_print_type = 'dtf' and (item_front_size is not null or item_back_size is not null or item_print_sides is not null) then
      if item_front_size is null or item_front_size not in ('4x4', '6x8', 'a4', 'a3')
        or item_print_sides is null or item_print_sides not in ('front-only', 'front-back')
        or (item_print_sides = 'front-back' and (item_back_size is null or item_back_size not in ('6x8', 'a4', 'a3', '12x16')))
        or (item_print_sides = 'front-only' and item_back_size is not null) then
        raise exception 'Invalid DTF print specifications';
      end if;
    elsif item_print_type is distinct from 'dtf' and (item_front_size is not null or item_back_size is not null or item_print_sides is not null) then
      raise exception 'DTF specifications require the DTF print type';
    end if;

    -- No accumulation here: the header's figure is summed in the pass above,
    -- which has to run before the row it belongs to is written.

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

    insert into public.order_items (order_id, inventory_item_id, design_id, name, quantity, unit_price, line_discount, print_type, printing_cost, dtf_front_print_size, dtf_back_print_size, print_sides)
    values (p_order_id, inventory_id, nullif(item->>'designId', '')::uuid, item_name, item_quantity, item_price, item_line_discount, item_print_type, item_print_cost, item_front_size, item_back_size, item_print_sides);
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
revoke all on function public.create_order_with_items(text, text, numeric, text, boolean, uuid, jsonb, uuid, date, text, inet, text, uuid, numeric, numeric) from public, anon, authenticated;
grant execute on function public.create_order_with_items(text, text, numeric, text, boolean, uuid, jsonb, uuid, date, text, inet, text, uuid, numeric, numeric) to service_role;
revoke all on function public.replace_order_with_items(uuid, text, text, numeric, text, boolean, jsonb, uuid, uuid, date, timestamptz, text, inet, text, uuid, numeric, numeric) from public, anon, authenticated;
grant execute on function public.replace_order_with_items(uuid, text, text, numeric, text, boolean, jsonb, uuid, uuid, date, timestamptz, text, inet, text, uuid, numeric, numeric) to service_role;
