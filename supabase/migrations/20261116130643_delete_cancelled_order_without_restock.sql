-- A cancelled order has already returned its reserved stock and recorded any
-- payment refunds. Allow its permanent deletion without issuing a second stock
-- release; ordinary order deletion keeps the existing stock-return behavior.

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

revoke all on function public.guard_cancelled_order_payment() from public, anon, authenticated;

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

revoke all on function public.delete_order_with_items(uuid, uuid, uuid, text, inet, text)
  from public, anon, authenticated;
grant execute on function public.delete_order_with_items(uuid, uuid, uuid, text, inet, text)
  to service_role;
