-- PRINTSYNC — the CURRENT definition of every database function.
--
-- GENERATED FILE. Do not edit. Regenerate with:
--
--     node supabase/scripts/generate-function-snapshot.mjs
--
-- `npm run check:schema-snapshot` fails when this file is stale.
--
-- Source: 102 migrations in supabase/migrations/.
-- Rules: the LAST definition of each signature wins, and a `drop function`
-- removes one. Signatures are keyed by name and argument types, so an
-- accidental overload shows up as a separate entry rather than replacing
-- the original.
--
-- Why this file exists: a pushed migration is never edited, so a function
-- that has been redefined many times only has its live definition in the
-- last copy. This is that copy, for all of them at once.
--
-- Scope: functions only. Tables, indexes, policies and grants are declared
-- once and altered rarely; functions are the ones rewritten over and over.
-- `supabase/scripts/replay-migrations.mjs` remains the ground truth for
-- whether this text actually applies.

-- ---------------------------------------------------------------------------
-- Functions rewritten more than once.
--
-- Read this list before changing any of them. Each line counts DEFINITIONS,
-- not live signatures: adding a parameter requires dropping the old arity
-- first, so a function can be rewritten many times while having exactly one
-- live signature. The earlier generations are still in the migration
-- directory, which is why the current body is reproduced below.
-- ---------------------------------------------------------------------------
--   13x  create_order_with_items
--   12x  replace_order_with_items
--    9x  get_orders_summary
--    8x  create_transaction_with_payment
--    7x  delete_order_with_items
--    5x  get_analytics_summary
--    5x  void_transaction
--    4x  list_unpaid_orders
--    3x  guard_cancelled_order_payment
--    3x  resolve_pos_customer
--    3x  write_audit_log
--    2x  adjust_inventory_stock
--    2x  consume_api_rate_limit
--    2x  pos_create_sale
--    2x  validate_inventory_item_uom

-- ---------------------------------------------------------------------------
-- adjust_inventory_stock(uuid,integer,text,uuid,uuid)
-- Last defined in: 20261011000200_branch_isolation_complete.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- cancel_custom_order(uuid,uuid,uuid,text,inet,text)
-- Last defined in: 20261114021703_cancel_custom_orders.sql
-- ---------------------------------------------------------------------------
create or replace function public.cancel_custom_order(
  p_order_id uuid,
  p_actor_id uuid,
  p_branch_id uuid,
  p_audit_request_id text default null,
  p_audit_ip_address inet default null,
  p_audit_user_agent text default null
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  existing_order public.orders;
  cancelled_order public.orders;
  existing_item record;
  existing_payment record;
begin
  select * into existing_order
  from public.orders
  where id = p_order_id and branch_id = p_branch_id
  for update;

  if not found then
    raise exception 'Order not found';
  end if;
  if not existing_order.is_custom and not exists (
    select 1 from public.order_items where order_id = p_order_id and design_id is not null
  ) then
    raise exception 'Only custom orders can be cancelled';
  end if;
  if existing_order.status <> 'Pending' then
    raise exception 'Only Pending orders can be cancelled';
  end if;

  for existing_item in
    select inventory_item_id, quantity
    from public.order_items
    where order_id = p_order_id and inventory_item_id is not null
  loop
    update public.inventory_items
    set stock = stock + existing_item.quantity
    where id = existing_item.inventory_item_id and branch_id = p_branch_id;
    if not found then
      raise exception 'An order inventory item is no longer available in this branch';
    end if;

    insert into public.inventory_movements (inventory_item_id, quantity, reason, actor_id)
    values (existing_item.inventory_item_id, existing_item.quantity, 'Order stock release for cancellation', p_actor_id);
  end loop;

  for existing_payment in
    select id, amount, method
    from public.order_payments
    where order_id = p_order_id
    order by id
  loop
    insert into public.order_payment_refunds (order_id, payment_id, amount, method, notes, created_by)
    values (p_order_id, existing_payment.id, existing_payment.amount, existing_payment.method, 'Refund for cancelled order', p_actor_id);
  end loop;

  update public.orders
  set status = 'Cancelled'
  where id = p_order_id
  returning * into cancelled_order;

  perform public.write_audit_log(
    p_actor_id => p_actor_id,
    p_action => 'order.cancelled',
    p_entity_type => 'order',
    p_entity_id => p_order_id::text,
    p_metadata => jsonb_build_object(
      'releasedInventoryItems', (select count(*) from public.order_items where order_id = p_order_id and inventory_item_id is not null),
      'refundCount', (select count(*) from public.order_payment_refunds where order_id = p_order_id),
      'refundTotal', coalesce((select sum(amount) from public.order_payment_refunds where order_id = p_order_id), 0)
    ),
    p_ip_address => p_audit_ip_address,
    p_user_agent => p_audit_user_agent,
    p_request_id => p_audit_request_id,
    p_branch_id => p_branch_id
  );

  return cancelled_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- consume_api_rate_limit(text,text,integer,integer)
-- Last defined in: 20261114101500_order_tracking_phone_requirements.sql
-- ---------------------------------------------------------------------------
create or replace function public.consume_api_rate_limit(
  p_scope text,
  p_client_key text,
  p_limit integer,
  p_window_ms integer
)
returns table (total_hits integer, reset_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := clock_timestamp();
begin
  if p_scope not in ('api', 'auth_login', 'auth_refresh', 'order_tracking')
    or p_client_key is null or length(p_client_key) = 0 or length(p_client_key) > 256
    or p_limit < 1 or p_limit > 10000
    or p_window_ms < 1000 or p_window_ms > 86400000 then
    raise exception 'Invalid API rate limit parameters';
  end if;

  return query
    insert into public.api_rate_limit_counters as current (scope, client_key, total_hits, reset_at, updated_at)
    values (p_scope, p_client_key, 1, v_now + (p_window_ms * interval '1 millisecond'), v_now)
    on conflict (scope, client_key) do update
      set total_hits = case when current.reset_at <= v_now then 1 else least(current.total_hits + 1, p_limit + 1) end,
          reset_at = case when current.reset_at <= v_now then v_now + (p_window_ms * interval '1 millisecond') else current.reset_at end,
          updated_at = v_now
    returning current.total_hits, current.reset_at;

  if random() < 0.001 then
    delete from public.api_rate_limit_counters where reset_at < v_now - interval '1 day';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- create_order_with_items(text,text,numeric,text,boolean,uuid,jsonb,uuid,date,text,inet,text,uuid,numeric,numeric)
-- Last defined in: 20261121230819_expand_dtf_print_sizes.sql
-- ---------------------------------------------------------------------------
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
      if item_front_size is null or item_front_size not in ('2x2', '3x3', '4x4', '5x5', '6x8', 'a4', '10x12', 'a3')
        or item_print_sides is null or item_print_sides not in ('front-only', 'front-back')
        or (item_print_sides = 'front-back' and (item_back_size is null or item_back_size not in ('2x2', '3x3', '4x4', '5x5', '6x8', 'a4', '10x12', 'a3', '12x16')))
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

-- ---------------------------------------------------------------------------
-- create_transaction_with_payment(numeric,numeric,numeric,numeric,text,numeric,uuid,jsonb,text,text,inet,text,text,uuid,uuid)
-- Last defined in: 20261011000300_audit_log_branch.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- delete_audit_log(uuid,uuid,uuid,boolean,inet,text,text)
-- Last defined in: 20261122013622_audit_log_deletion.sql
-- ---------------------------------------------------------------------------
create or replace function public.delete_audit_log(
  p_log_id uuid,
  p_actor_id uuid,
  p_branch_id uuid,
  p_can_view_all_branches boolean,
  p_ip_address inet,
  p_user_agent text,
  p_request_id text default null
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  deleted_log public.audit_logs%rowtype;
begin
  delete from public.audit_logs as log
  where log.id = p_log_id
    and (
      p_can_view_all_branches is true
      or (p_branch_id is not null and log.branch_id = p_branch_id)
    )
  returning log.* into deleted_log;

  if not found then
    return false;
  end if;

  perform public.write_audit_log(
    p_actor_id,
    'audit_log.deleted',
    'audit_log',
    deleted_log.id::text,
    jsonb_build_object(
      'deletedAction', deleted_log.action,
      'deletedEntityType', deleted_log.entity_type,
      'deletedEntityId', deleted_log.entity_id,
      'deletedAt', deleted_log.created_at
    ),
    p_ip_address,
    p_user_agent,
    p_request_id,
    deleted_log.branch_id
  );

  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- delete_order_with_items(uuid,uuid,uuid,text,inet,text)
-- Last defined in: 20261117113608_delete_cancelled_order_without_restock.sql
-- ---------------------------------------------------------------------------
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
  select * into existing_order
  from public.orders
  where id = p_order_id and branch_id = p_branch_id
  for update;
  if not found then raise exception 'Order not found'; end if;

  -- Cancellation already returned this stock. Only still-live orders release
  -- inventory as part of deletion.
  if existing_order.status <> 'Cancelled' then
    for existing_item in
      select inventory_item_id, quantity
      from public.order_items
      where order_id = p_order_id and inventory_item_id is not null
    loop
      update public.inventory_items
      set stock = stock + existing_item.quantity
      where id = existing_item.inventory_item_id and branch_id = p_branch_id;
      if not found then
        raise exception 'An order inventory item is no longer available in this branch';
      end if;

      insert into public.inventory_movements (inventory_item_id, quantity, reason, actor_id)
      values (existing_item.inventory_item_id, existing_item.quantity, 'Order stock release for deletion', p_actor_id);
    end loop;
  end if;

  -- The payment guard still prevents editing or independently deleting payment
  -- rows for a cancelled order. This transaction-local marker permits only the
  -- FK cascade caused by this branch-scoped, permission-checked order delete.
  perform set_config('printsync.deleting_order_id', p_order_id::text, true);
  delete from public.orders
  where id = p_order_id and branch_id = p_branch_id;
  perform set_config('printsync.deleting_order_id', '', true);

  perform public.write_audit_log(
    p_actor_id => p_actor_id,
    p_action => 'order.deleted',
    p_entity_type => 'order',
    p_entity_id => p_order_id::text,
    p_metadata => jsonb_build_object(
      'statusAtDeletion', existing_order.status,
      'inventoryReleasedDuringDeletion', existing_order.status <> 'Cancelled'
    ),
    p_ip_address => p_audit_ip_address,
    p_user_agent => p_audit_user_agent,
    p_request_id => p_audit_request_id,
    p_branch_id => p_branch_id
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- get_analytics_summary(timestamptz,timestamptz,uuid)
-- Last defined in: 20261021000100_analytics_revenue_order_payments.sql
-- ---------------------------------------------------------------------------
create or replace function public.get_analytics_summary(
  p_from timestamptz,
  p_to timestamptz,
  -- Null means "all branches" — the head-office combined view.
  p_branch_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if p_from is null or p_to is null then
    raise exception 'An analytics range requires both a from and a to instant';
  end if;

  select jsonb_build_object(
    'revenue', coalesce((
      select sum(total) from sales_transactions
      where status = 'completed'
        and created_at >= p_from and created_at <= p_to
        and (p_branch_id is null or branch_id = p_branch_id)
    ), 0) + coalesce((
      select sum(op.amount) from order_payments op
      join orders o on o.id = op.order_id
      where op.created_at >= p_from and op.created_at <= p_to
        and (p_branch_id is null or o.branch_id = p_branch_id)
    ), 0),
    'transactionCount', coalesce((
      select count(*) from sales_transactions
      where status = 'completed'
        and created_at >= p_from and created_at <= p_to
        and (p_branch_id is null or branch_id = p_branch_id)
    ), 0) + coalesce((
      select count(*) from order_payments op
      join orders o on o.id = op.order_id
      where op.created_at >= p_from and op.created_at <= p_to
        and (p_branch_id is null or o.branch_id = p_branch_id)
    ), 0),
    'orderCount', coalesce((
      select count(*) from orders
      where created_at >= p_from and created_at <= p_to
        and (p_branch_id is null or branch_id = p_branch_id)
    ), 0),
    /*
     * `at time zone` rather than `to_char(created_at, ...)`.
     *
     * The old expression bucketed on the *UTC* calendar day, which for a UTC+8
     * shop split one business morning across two points (see
     * `backend/src/shared/shopClock.ts`). The API already widens the range to whole
     * local days before calling; the day key has to be local too, or the series
     * and the range disagree about where "today" starts.
     *
     * The zone is read from the branch being reported on. For the combined view
     * (`p_branch_id is null`) there is no single branch to ask, so `business_settings`'
     * oldest row is used — Balayan's — matching the branch-less path in
     * `getShopTimeZone`. Two branches in different zones would each report their own
     * local days; both of ours are `Asia/Manila`, so the combined key is unambiguous.
     *
     * Both money sources union here, one row per received amount, so a day's
     * figures are the sum of its walk-in takings and its custom-job payments —
     * and the day's transaction count is the number of money events, matching
     * the top-level `transactionCount`.
     */
    'salesByDay', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', day,
        'revenue', revenue,
        'transactions', transactions
      ) order by day)
      from (
        select
          day,
          sum(revenue) as revenue,
          sum(transactions) as transactions
        from (
          select
            to_char(created_at at time zone (
              select time_zone from business_settings
              where p_branch_id is null or branch_id = p_branch_id
              order by created_at asc
              limit 1
            ), 'YYYY-MM-DD') as day,
            total as revenue,
            1 as transactions
          from sales_transactions
          where status = 'completed'
            and created_at >= p_from and created_at <= p_to
            and (p_branch_id is null or branch_id = p_branch_id)
          union all
          select
            to_char(op.created_at at time zone (
              select time_zone from business_settings
              where p_branch_id is null or branch_id = p_branch_id
              order by created_at asc
              limit 1
            ), 'YYYY-MM-DD') as day,
            op.amount as revenue,
            1 as transactions
          from order_payments op
          join orders o on o.id = op.order_id
          where op.created_at >= p_from and op.created_at <= p_to
            and (p_branch_id is null or o.branch_id = p_branch_id)
        ) daily
        group by day
      ) daily_totals
    ), '[]'::jsonb),
    'ordersByStatus', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', status,
        'count', order_count
      ) order by status)
      from (
        select
          status,
          count(*) as order_count
        from orders
        where created_at >= p_from and created_at <= p_to
          and (p_branch_id is null or branch_id = p_branch_id)
        group by status
      ) by_status
    ), '[]'::jsonb),
    /*
     * `topItems` joins items to their parent transaction, so the branch predicate
     * lives on the *transaction* — `sales_transaction_items` deliberately has no
     * `branch_id` of its own (20261002000300_branch_scoping.sql). Scoping on the
     * joined parent is the same rule the API's list queries use.
     *
     * Walk-in items only, deliberately: custom jobs' line items live in
     * `order_items`, and folding them in would mix two price bases (till prices
     * vs quoted job prices) into one ranking. That is a product decision, not a
     * bug fix, so it stays out of this migration.
     */
    'topItems', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', name,
        'quantity', quantity,
        'revenue', revenue
      ) order by revenue desc)
      from (
        select
          sti.name as name,
          sum(sti.quantity) as quantity,
          sum(sti.quantity * sti.unit_price) as revenue
        from sales_transaction_items sti
        inner join sales_transactions st on st.id = sti.transaction_id
        where st.status = 'completed'
          and st.created_at >= p_from
          and st.created_at <= p_to
          and (p_branch_id is null or st.branch_id = p_branch_id)
        group by sti.name
        order by sum(sti.quantity * sti.unit_price) desc
        limit 10
      ) ranked
    ), '[]'::jsonb),
    'inventoryAlerts', coalesce((
      select count(*) from inventory_items
      where stock <= reorder_level
        and (p_branch_id is null or branch_id = p_branch_id)
    ), 0)
  ) into result;

  return result;
end;
$$;

-- ---------------------------------------------------------------------------
-- get_orders_summary(uuid)
-- Last defined in: 20261117120539_dashboard_orders_summary_all_branches.sql
-- ---------------------------------------------------------------------------
create or replace function public.get_orders_summary(p_branch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
  v_time_zone text;
  v_today date;
begin
  select bs.time_zone into v_time_zone
  from business_settings bs
  where (p_branch_id is null or bs.branch_id = p_branch_id)
  order by bs.created_at asc
  limit 1;

  if v_time_zone is null
    or not exists (select 1 from pg_timezone_names where name = v_time_zone) then
    v_time_zone := 'Asia/Manila';
  end if;

  v_today := (now() at time zone v_time_zone)::date;

  with known(status, sort_order) as (
    values
      ('Pending', 1),
      ('In Production', 2),
      ('In Transit', 3),
      ('Delivered', 4)
  ),
  counted as (
    select status, count(*) as order_count
    from orders
    where (p_branch_id is null or branch_id = p_branch_id)
      and archived_at is null
    group by status
  ),
  -- Union on status alone, so a known status is not duplicated by its own count.
  every_status as (
    select status from known
    union
    select status from counted
  ),
  -- One paid-total row per board order that has at least one payment. This is
  -- the same sum `sumPaymentsByOrder` performs for the order form; an order
  -- with no payments simply has no row here, and `coalesce(..., 0)` below
  -- reads that as "nothing paid".
  paid as (
    select op.order_id, sum(op.amount) as paid_amount
    from order_payments op
    join orders o on o.id = op.order_id
    where (p_branch_id is null or o.branch_id = p_branch_id)
      and o.archived_at is null
    group by op.order_id
  ),
  intake as (
    select (o.created_at at time zone v_time_zone)::date as day, count(*) as order_count
    from orders o
    where (p_branch_id is null or o.branch_id = p_branch_id)
    group by 1
  ),
  owing as (
    select o.id, o.amount - coalesce(p.paid_amount, 0) as balance
    from orders o
    left join paid p on p.order_id = o.id
    where (p_branch_id is null or o.branch_id = p_branch_id)
      and o.archived_at is null
      and o.amount > coalesce(p.paid_amount, 0)
  ),
  -- Every open job on the board, once, with the urgency band the worklist sorts
  -- by. `dueToday` and `overdue` are counts over this same set, so a tile can
  -- never disagree with the rows the table draws beneath it.
  open_work as (
    select
      o.id,
      o.customer,
      o.status,
      o.due_date,
      o.amount,
      o.is_custom,
      o.created_at,
      coalesce(p.paid_amount, 0) as paid_amount,
      b.name as branch_name,
      case
        when o.due_date is null then 3
        when o.due_date < v_today then 0
        when o.due_date = v_today then 1
        else 2
      end as band
    from orders o
    left join paid p on p.order_id = o.id
    join branches b on b.id = o.branch_id
    where (p_branch_id is null or o.branch_id = p_branch_id)
      and o.archived_at is null
      and o.status <> 'Delivered'
  ),
  -- The worst five shelves. `is_low_stock` is the generated column, so this list
  -- and the `lowStock` count above cannot drift apart.
  -- Every shelf at or below its reorder level, out-of-stock first.
  --
  -- No `limit` since 20261024000300: the card that draws this now scrolls, and a
  -- silent truncation is worse than a longer list. `lowStock` above is the same
  -- predicate over the same rows, so the two agree by construction — and a live
  -- probe asserts `lowStockItems.length = lowStock` rather than trusting it.
  low_items as (
    select i.id, i.name, i.stock, i.reorder_level, b.name as branch_name
    from inventory_items i
    join branches b on b.id = i.branch_id
    where (p_branch_id is null or i.branch_id = p_branch_id)
      and i.is_low_stock = true
    order by
      /*
       * Out of stock leads, and it is tested FIRST and explicitly.
       *
       * `stock <= 0` already implies `stock <= reorder_level`, so an empty shelf
       * was always IN this list — but its sort position was not guaranteed. With a
       * reorder level of 0 the ratio is `nullif`-null and sorts LAST, so a shop
       * that never sets reorder levels would have put its empty shelves at the
       * bottom of the list. The list is now unbounded, but "last" is still the
       * wrong place for the one state that cannot be sold at all.
       */
      (i.stock <= 0) desc,
      (i.stock::numeric / nullif(i.reorder_level, 0)) asc nulls last,
      i.stock asc,
      i.name asc
  )
  select jsonb_build_object(
    'total', (select count(*) from orders
              where (p_branch_id is null or branch_id = p_branch_id) and archived_at is null),
    'open', (
      select count(*) from orders
      where (p_branch_id is null or branch_id = p_branch_id)
        and archived_at is null
        and status <> 'Delivered'
    ),
    'byStatus', coalesce((
      select jsonb_agg(
        jsonb_build_object('status', es.status, 'count', coalesce(c.order_count, 0))
        order by coalesce(k.sort_order, 999), es.status
      )
      from every_status es
      left join known k on k.status = es.status
      left join counted c on c.status = es.status
    ), '[]'::jsonb),
    'lowStock', (
      select count(*) from inventory_items
      where (p_branch_id is null or branch_id = p_branch_id)
        and is_low_stock = true
    ),
    'totalStock', (
      select coalesce(sum(stock), 0) from inventory_items
      where (p_branch_id is null or branch_id = p_branch_id)
    ),
    'totalValue', (
      select coalesce(sum(stock * price), 0) from inventory_items
      where (p_branch_id is null or branch_id = p_branch_id)
    ),
    'unpaidCount', (select count(*) from owing),
    'totalReceivable', (select coalesce(sum(balance), 0) from owing),
    'intake14', coalesce((
      select jsonb_agg(
        jsonb_build_object('date', to_char(d, 'YYYY-MM-DD'), 'count', coalesce(i.order_count, 0))
        order by d
      )
      from generate_series(v_today - 13, v_today, interval '1 day') as d
      left join intake i on i.day = d::date
    ), '[]'::jsonb),
    'dueToday', (select count(*) from open_work where band = 1),
    'overdue', (select count(*) from open_work where band = 0),
    /*
     * The two money sources, each at the moment it was received. A till
     * transaction is written only by the checkout RPC and an order never creates
     * one, so nothing is counted twice — the argument `20261021000100` makes at
     * length. Payments carry no void flag: deleting a payment removes its row, so
     * a plain sum self-corrects.
     */
    'collectedToday', (
      coalesce((
        select sum(st.total) from sales_transactions st
        where (p_branch_id is null or st.branch_id = p_branch_id)
          and st.status = 'completed'
          and (st.created_at at time zone v_time_zone)::date = v_today
      ), 0)
      + coalesce((
        select sum(op.amount) from order_payments op
        join orders o on o.id = op.order_id
        where (p_branch_id is null or o.branch_id = p_branch_id)
          and (op.created_at at time zone v_time_zone)::date = v_today
      ), 0)
    ),
    'worklist', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', w.id,
          'customer', w.customer,
          'status', w.status,
          'dueDate', to_char(w.due_date, 'YYYY-MM-DD'),
          'amount', w.amount,
          'paid', w.paid_amount,
          'isCustom', w.is_custom,
          'branchName', w.branch_name
        )
        order by w.band, w.due_date asc nulls last, w.created_at asc
      )
      from (
        select * from open_work
        order by band, due_date asc nulls last, created_at asc
        limit 8
      ) w
    ), '[]'::jsonb),
    'lowStockItems', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', li.id,
          'name', li.name,
          'stock', li.stock,
          'reorderLevel', li.reorder_level,
          'branchName', li.branch_name
        )
        order by (li.stock <= 0) desc, (li.stock::numeric / nullif(li.reorder_level, 0)) asc nulls last, li.stock asc, li.name asc
      )
      from low_items li
    ), '[]'::jsonb),
    'asOf', to_char(now() at time zone v_time_zone, 'YYYY-MM-DD"T"HH24:MI:SS')
  ) into result;

  return result;
end;
$$;

-- ---------------------------------------------------------------------------
-- guard_cancelled_order_payment()
-- Last defined in: 20261117113608_delete_cancelled_order_without_restock.sql
-- ---------------------------------------------------------------------------
create or replace function public.guard_cancelled_order_payment()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  parent_status text;
  parent_order_id uuid;
  deleting_order_id text;
begin
  if tg_op = 'DELETE' then
    parent_order_id := old.order_id;
    deleting_order_id := current_setting('printsync.deleting_order_id', true);
    -- The delete RPC marks its transaction while cascading an authorized order
    -- delete. Direct payment deletion remains blocked while the cancelled order
    -- itself still exists.
    if deleting_order_id = parent_order_id::text then
      return old;
    end if;
  else
    parent_order_id := new.order_id;
  end if;

  select status into parent_status
  from public.orders
  where id = parent_order_id
  for update;

  if parent_status = 'Cancelled' then
    raise exception 'Payments on a cancelled order cannot be changed';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- list_unpaid_orders(uuid,integer,integer,text)
-- Last defined in: 20261119093544_paginate_unpaid_orders.sql
-- ---------------------------------------------------------------------------
create or replace function public.list_unpaid_orders(
  p_branch_id uuid,
  p_limit integer,
  p_offset integer,
  p_status text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'A page size of at least 1 is required to list unpaid orders';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'A page offset of 0 or more is required to list unpaid orders';
  end if;

  with matching_orders as (
    select o.id, o.created_at
    from orders o
    where (p_branch_id is null or o.branch_id = p_branch_id)
      and o.archived_at is null
      and o.status <> 'Cancelled'
      and (p_status is null or o.status = p_status)
      and o.amount > coalesce((select sum(op.amount) from order_payments op where op.order_id = o.id), 0)
  ), page_orders as (
    select id, created_at
    from matching_orders
    order by created_at desc, id desc
    limit p_limit offset p_offset
  )
  select jsonb_build_object(
    'total', (select count(*) from matching_orders),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'branch_id', o.branch_id, 'customer', o.customer, 'customer_id', o.customer_id,
        'due_date', o.due_date, 'status', o.status, 'amount', o.amount, 'printing_cost', o.printing_cost,
        'vat_rate', o.vat_rate, 'cart_discount', o.cart_discount, 'notes', o.notes, 'is_custom', o.is_custom,
        'created_at', o.created_at, 'updated_at', o.updated_at
      ) order by p.created_at desc, p.id desc)
      from page_orders p
      join orders o on o.id = p.id
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

-- ---------------------------------------------------------------------------
-- mark_customer_supplied_apparel()
-- Last defined in: 20261118013133_pos_customer_supplied_apparel.sql
-- ---------------------------------------------------------------------------
create or replace function public.mark_customer_supplied_apparel()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.customer_supplied := coalesce(new.name like 'Customer supplied: %', false);
  if new.customer_supplied and (
    new.inventory_item_id is not null or new.unit_price <> 0 or new.line_discount <> 0
    or new.print_type is null or new.printing_cost <= 0
  ) then
    raise exception 'Customer-supplied apparel must have zero garment price and discount, no inventory item, and a positive printing charge';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- next_document_number(uuid,text)
-- Last defined in: 20261002000300_branch_scoping.sql
-- ---------------------------------------------------------------------------
create or replace function public.next_document_number(
  p_branch_id uuid,
  p_document_type text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  allocated integer;
  branch_code text;
begin
  if p_branch_id is null then
    raise exception 'A branch is required to allocate a document number';
  end if;

  -- Lock the branch row itself so the code read below cannot race a rename.
  select code into branch_code
  from public.branches
  where id = p_branch_id
  for share;

  if branch_code is null then
    raise exception 'Branch % does not exist', p_branch_id;
  end if;

  insert into public.branch_counters (branch_id, document_type, last_number)
  values (p_branch_id, btrim(p_document_type), 1)
  on conflict (branch_id, document_type)
    do update set last_number = public.branch_counters.last_number + 1
  returning last_number into allocated;

  -- Zero-padded to four digits, matching the `BAL-0001` shape the owner accepted.
  -- Past 9999 the padding simply widens (`BAL-10000`); a print shop will not
  -- reach five digits in a year, but wrapping would be worse than a wider number.
  return branch_code || '-' || lpad(allocated::text, 4, '0');
end;
$$;

-- ---------------------------------------------------------------------------
-- pos_create_order(jsonb,text,text,boolean,uuid)
-- Last defined in: 20261107041525_pos_customer_transactions.sql
-- ---------------------------------------------------------------------------
create or replace function public.pos_create_order(p_args jsonb, p_phone text, p_email text, p_allow_duplicate boolean, p_idempotency_key uuid default null)
returns public.orders language plpgsql security definer set search_path = public as $$
declare v_customer uuid; v_customer_name text; v_branch uuid := (p_args->>'p_branch_id')::uuid; v_existing public.orders; v_order public.orders;
begin
  if p_idempotency_key is not null then
    perform pg_advisory_xact_lock(hashtextextended(v_branch::text || ':' || p_idempotency_key::text, 2));
    select * into v_existing from public.orders where branch_id = v_branch and pos_idempotency_key = p_idempotency_key;
    if found then return v_existing; end if;
  end if;
  v_customer := public.resolve_pos_customer(v_branch, p_args->>'p_customer', nullif(p_args->>'p_customer_id', '')::uuid,
    p_phone, p_email, p_allow_duplicate, (p_args->>'p_created_by')::uuid,
    p_args->>'p_audit_request_id', nullif(p_args->>'p_audit_ip_address', '')::inet, p_args->>'p_audit_user_agent');
  if v_customer is not null then select name into v_customer_name from public.customers where id = v_customer; end if;
  v_order := public.create_order_with_items(
    p_customer => coalesce(v_customer_name, p_args->>'p_customer'), p_status => p_args->>'p_status', p_amount => (p_args->>'p_amount')::numeric,
    p_notes => p_args->>'p_notes', p_is_custom => (p_args->>'p_is_custom')::boolean,
    p_created_by => (p_args->>'p_created_by')::uuid, p_items => p_args->'p_items', p_customer_id => v_customer,
    p_due_date => nullif(p_args->>'p_due_date', '')::date, p_audit_request_id => p_args->>'p_audit_request_id',
    p_audit_ip_address => nullif(p_args->>'p_audit_ip_address', '')::inet, p_audit_user_agent => p_args->>'p_audit_user_agent',
    p_branch_id => v_branch, p_vat_rate => (p_args->>'p_vat_rate')::numeric, p_cart_discount => (p_args->>'p_cart_discount')::numeric);
  if p_idempotency_key is not null then
    update public.orders set pos_idempotency_key = p_idempotency_key where id = v_order.id returning * into v_order;
  end if;
  return v_order;
end; $$;

-- ---------------------------------------------------------------------------
-- pos_create_sale(jsonb,text,text,boolean)
-- Last defined in: 20261117074933_remove_retail_sale_customer_names.sql
-- ---------------------------------------------------------------------------
create or replace function public.pos_create_sale(p_args jsonb, p_phone text, p_email text, p_allow_duplicate boolean)
returns public.sales_transactions
language plpgsql security definer set search_path = public as $$
declare
  v_existing public.sales_transactions;
  v_branch uuid := (p_args->>'p_branch_id')::uuid;
begin
  -- Preserve idempotent replay semantics while ensuring customer fields from
  -- older clients cannot be resolved, created, or written to retail receipts.
  perform pg_advisory_xact_lock(hashtextextended(v_branch::text || ':' || (p_args->>'p_idempotency_key'), 1));
  select * into v_existing from public.sales_transactions
    where branch_id = v_branch and idempotency_key = p_args->>'p_idempotency_key';
  if found then return v_existing; end if;

  return public.create_transaction_with_payment(
    p_subtotal => (p_args->>'p_subtotal')::numeric, p_discount => (p_args->>'p_discount')::numeric,
    p_tax => (p_args->>'p_tax')::numeric, p_total => (p_args->>'p_total')::numeric,
    p_payment_method => p_args->>'p_payment_method', p_received_amount => (p_args->>'p_received_amount')::numeric,
    p_created_by => (p_args->>'p_created_by')::uuid, p_items => p_args->'p_items',
    p_idempotency_key => p_args->>'p_idempotency_key', p_audit_request_id => p_args->>'p_audit_request_id',
    p_audit_ip_address => nullif(p_args->>'p_audit_ip_address', '')::inet, p_audit_user_agent => p_args->>'p_audit_user_agent',
    p_customer => null, p_customer_id => null, p_branch_id => v_branch);
end; $$;

-- ---------------------------------------------------------------------------
-- pos_replace_order(jsonb,text,text,boolean)
-- Last defined in: 20261107041525_pos_customer_transactions.sql
-- ---------------------------------------------------------------------------
create or replace function public.pos_replace_order(p_args jsonb, p_phone text, p_email text, p_allow_duplicate boolean)
returns public.orders language plpgsql security definer set search_path = public as $$
declare v_customer uuid; v_customer_name text; v_branch uuid := (p_args->>'p_branch_id')::uuid; v_order public.orders;
begin
  -- Reject stale, cross-branch, missing, or phase-locked edits before creating a
  -- customer. The underlying RPC repeats these checks while applying the change.
  select * into v_order from public.orders
    where id = (p_args->>'p_order_id')::uuid and branch_id = v_branch for update;
  if not found then raise exception 'Order not found'; end if;
  if v_order.status <> 'Pending' then raise exception 'This order can no longer be edited.'; end if;
  if nullif(p_args->>'p_expected_updated_at', '') is not null
    and v_order.updated_at <> (p_args->>'p_expected_updated_at')::timestamptz then
    raise exception 'This order was changed by someone else while you were editing it.'
      using detail = json_build_object('orderId', v_order.id,
        'expectedUpdatedAt', (p_args->>'p_expected_updated_at')::timestamptz,
        'currentUpdatedAt', v_order.updated_at)::text;
  end if;
  v_customer := public.resolve_pos_customer(v_branch, p_args->>'p_customer', nullif(p_args->>'p_customer_id', '')::uuid,
    p_phone, p_email, p_allow_duplicate, (p_args->>'p_actor_id')::uuid,
    p_args->>'p_audit_request_id', nullif(p_args->>'p_audit_ip_address', '')::inet, p_args->>'p_audit_user_agent');
  if v_customer is not null then select name into v_customer_name from public.customers where id = v_customer; end if;
  return public.replace_order_with_items(
    p_order_id => (p_args->>'p_order_id')::uuid, p_customer => coalesce(v_customer_name, p_args->>'p_customer'), p_status => p_args->>'p_status',
    p_amount => (p_args->>'p_amount')::numeric, p_notes => p_args->>'p_notes', p_is_custom => (p_args->>'p_is_custom')::boolean,
    p_items => p_args->'p_items', p_actor_id => (p_args->>'p_actor_id')::uuid, p_customer_id => v_customer,
    p_due_date => nullif(p_args->>'p_due_date', '')::date, p_expected_updated_at => nullif(p_args->>'p_expected_updated_at', '')::timestamptz,
    p_audit_request_id => p_args->>'p_audit_request_id', p_audit_ip_address => nullif(p_args->>'p_audit_ip_address', '')::inet,
    p_audit_user_agent => p_args->>'p_audit_user_agent', p_branch_id => v_branch,
    p_vat_rate => (p_args->>'p_vat_rate')::numeric, p_cart_discount => (p_args->>'p_cart_discount')::numeric);
end; $$;

-- ---------------------------------------------------------------------------
-- publish_api_data_change(uuid,text[])
-- Last defined in: 20261109013035_vercel_function_support.sql
-- ---------------------------------------------------------------------------
create or replace function public.publish_api_data_change(p_branch_id uuid, p_domains text[])
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_domains text[];
  v_now timestamptz := clock_timestamp();
begin
  select array_agg(distinct domain order by domain)
  into v_domains
  from unnest(p_domains) as input(domain)
  where domain = any(array['orders', 'inventory', 'customers', 'designs', 'users', 'payments', 'settings']::text[]);

  if v_domains is null or cardinality(v_domains) = 0 or cardinality(v_domains) <> cardinality(p_domains) then
    raise exception 'Invalid data-change event domains';
  end if;

  insert into public.api_data_change_events (branch_id, domains, created_at)
  values (p_branch_id, v_domains, v_now);

  if random() < 0.01 then
    delete from public.api_data_change_events
    where created_at < v_now - interval '1 hour';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- replace_order_with_items(uuid,text,text,numeric,text,boolean,jsonb,uuid,uuid,date,timestamptz,text,inet,text,uuid,numeric,numeric)
-- Last defined in: 20261121230819_expand_dtf_print_sizes.sql
-- ---------------------------------------------------------------------------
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
      if item_front_size is null or item_front_size not in ('2x2', '3x3', '4x4', '5x5', '6x8', 'a4', '10x12', 'a3')
        or item_print_sides is null or item_print_sides not in ('front-only', 'front-back')
        or (item_print_sides = 'front-back' and (item_back_size is null or item_back_size not in ('2x2', '3x3', '4x4', '5x5', '6x8', 'a4', '10x12', 'a3', '12x16')))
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

-- ---------------------------------------------------------------------------
-- reset_api_rate_limit(text,text)
-- Last defined in: 20261109013035_vercel_function_support.sql
-- ---------------------------------------------------------------------------
create or replace function public.reset_api_rate_limit(p_scope text, p_client_key text)
returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  delete from public.api_rate_limit_counters
  where scope = p_scope and client_key = p_client_key;
$$;

-- ---------------------------------------------------------------------------
-- resolve_pos_customer(uuid,text,uuid,text,text,boolean,uuid,text,inet,text)
-- Last defined in: 20261118140659_allow_10_digit_pos_customer_phones.sql
-- ---------------------------------------------------------------------------
create or replace function public.resolve_pos_customer(
  p_branch_id uuid, p_customer text, p_customer_id uuid, p_phone text, p_email text,
  p_allow_duplicate boolean, p_actor_id uuid, p_request_id text, p_ip inet, p_agent text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_existing_name text;
  v_name text := btrim(coalesce(p_customer, ''));
begin
  if p_branch_id is null then raise exception 'A branch is required.'; end if;
  if p_customer_id is not null then
    select id, name into v_id, v_existing_name from public.customers where id = p_customer_id and branch_id = p_branch_id for update;
    if not found then raise exception 'The selected customer is no longer available. Select a customer again.'; end if;
    if v_name <> '' and lower(v_name) <> lower(btrim(v_existing_name)) then
      raise exception 'The selected customer details changed. Select the customer again.';
    end if;
    return v_id;
  end if;
  if v_name = '' then
    if coalesce(p_phone, '') <> '' or coalesce(p_email, '') <> '' then
      raise exception 'Enter a customer name to save contact details.';
    end if;
    return null;
  end if;
  if coalesce(p_phone, '') !~ '^\d{10,11}$' then
    raise exception 'Customer phone must contain 10 or 11 digits.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_branch_id::text || ':' || lower(v_name), 0));
  if not coalesce(p_allow_duplicate, false) and exists (
    select 1 from public.customers where branch_id = p_branch_id and lower(btrim(name)) = lower(v_name)
  ) then
    raise exception 'A customer with this name already exists. Select their record or confirm this is a different customer.';
  end if;
  insert into public.customers (branch_id, name, phone, email, notes)
  values (p_branch_id, v_name, btrim(p_phone), btrim(coalesce(p_email, '')), '')
  returning id into v_id;
  perform public.write_audit_log(p_actor_id => p_actor_id, p_action => 'customer.created',
    p_entity_type => 'customer', p_entity_id => v_id::text,
    p_metadata => jsonb_build_object('name', v_name, 'source', 'pos'),
    p_ip_address => p_ip, p_user_agent => p_agent, p_request_id => p_request_id,
    p_branch_id => p_branch_id);
  return v_id;
end; $$;

-- ---------------------------------------------------------------------------
-- set_updated_at()
-- Last defined in: 20260910000100_identity_authorization.sql
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- sync_inventory_item_category_name()
-- Last defined in: 20261108114305_inventory_category_catalog.sql
-- ---------------------------------------------------------------------------
create or replace function public.sync_inventory_item_category_name()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.name is distinct from old.name then
    update public.inventory_items
    set category = new.name
    where category_id = new.id and category is distinct from new.name;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- sync_inventory_item_uom_name()
-- Last defined in: 20261114023851_restore_uom_management_support.sql
-- ---------------------------------------------------------------------------
create or replace function public.sync_inventory_item_uom_name()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.name is distinct from old.name then
    update public.inventory_items
    set uom = new.name
    where uom_id = new.id and uom is distinct from new.name;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- validate_inventory_item_category()
-- Last defined in: 20261108114305_inventory_category_catalog.sql
-- ---------------------------------------------------------------------------
create or replace function public.validate_inventory_item_category()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  matched_id uuid;
  matched_name text;
begin
  select category_catalog.id, category_catalog.name
    into matched_id, matched_name
  from public.inventory_categories as category_catalog
  where category_catalog.normalized_name = lower(btrim(new.category))
  for share;

  if not found then
    raise exception 'Unknown inventory category: %', new.category
      using errcode = '23503';
  end if;

  new.category := matched_name;
  new.category_id := matched_id;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- validate_inventory_item_uom()
-- Last defined in: 20261108110558_remove_uom_enabled_state.sql
-- ---------------------------------------------------------------------------
create or replace function public.validate_inventory_item_uom()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  matched_id uuid;
  matched_name text;
begin
  select unit.id, unit.name
    into matched_id, matched_name
  from public.uoms as unit
  where unit.normalized_name = lower(btrim(new.uom))
  for share;

  if not found then
    raise exception 'Unknown unit of measure: %', new.uom
      using errcode = '23503';
  end if;

  new.uom := matched_name;
  new.uom_id := matched_id;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- void_transaction(uuid,uuid,uuid,text,inet,text)
-- Last defined in: 20261011000300_audit_log_branch.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- write_audit_log(uuid,text,text,text,jsonb,inet,text,text,uuid)
-- Last defined in: 20261011000300_audit_log_branch.sql
-- ---------------------------------------------------------------------------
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
