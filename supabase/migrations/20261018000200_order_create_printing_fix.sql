-- Fix the orders INSERT in create_order_with_items — the printing charge was
-- landing in branch_id's slot.
--
-- ### The defect
--
-- 20261018000100 extended this INSERT with the `printing_cost` column and put the
-- new value immediately after `p_due_date`:
--
--     insert into public.orders (customer, status, amount, notes, is_custom, created_by, customer_id, due_date, branch_id, reference, printing_cost)
--     values (
--       ..., p_due_date,
--       coalesce(p_printing_cost, 0),   -- position 9 — branch_id's slot
--       p_branch_id,                     -- position 10 — reference's
--       public.next_document_number(...) -- position 11 — printing_cost's
--     )
--
-- The column list grew by one and the value list kept its shape, so every order
-- creation failed with `column "branch_id" is of type uuid, but expression is of
-- type numeric`. Eleven values for eleven columns: valid SQL, wrong pairing, so
-- the migration applied cleanly, the static replay scan stayed green, and only the
-- till found it.
--
-- ### Why a new file and not an edit to 20261018000100
--
-- That migration has been pushed, and `supabase db push` tracks applied files by
-- FILENAME. Editing it in place would leave the pushed database running the broken
-- function while the repository told a different story — and a replay from empty
-- would no longer match what any real environment has.
--
-- ### Why this is a bare `create or replace`
--
-- The signature is unchanged (14 arguments), so `create or replace` replaces the
-- live function in place and keeps its grants — the same in-place-fix pattern
-- 20261011000300 used for this very function. The argument list is restated in
-- full so a future signature change still cannot leave the old arity behind.
--
-- The body below is the pushed definition with the one expression moved to the end
-- of the values list, where the column list actually puts `printing_cost`.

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
    p_branch_id,
    public.next_document_number(p_branch_id, 'order'),
    coalesce(p_printing_cost, 0)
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
