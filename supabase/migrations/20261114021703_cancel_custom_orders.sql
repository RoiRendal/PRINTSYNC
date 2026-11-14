-- A cancelled custom order remains in history. Keep each original payment and
-- write a separate full-refund row so receipts remain auditable and reporting can
-- place the outgoing money on the day the order was cancelled.
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders
  add constraint orders_status_check
  check (status in ('Pending', 'In Production', 'In Transit', 'Delivered', 'Cancelled'));

create table public.order_payment_refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  payment_id uuid not null unique references public.order_payments(id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  method text not null check (method in ('Cash', 'Card', 'Other')),
  notes text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index order_payment_refunds_order_created_idx
  on public.order_payment_refunds(order_id, created_at desc);

alter table public.order_payment_refunds enable row level security;
create policy "authenticated users can read order payment refunds"
  on public.order_payment_refunds for select to authenticated using (true);
grant select on public.order_payment_refunds to authenticated;
grant select, insert, update, delete on public.order_payment_refunds to service_role;

insert into public.permissions (key, description)
values ('orders.cancel', 'Cancel Pending custom orders and refund payments')
on conflict (key) do nothing;

-- Cancelling releases stock and refunds money, so grant it to administrators only.
insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.key = 'orders.cancel'
where roles.name = 'admin'
on conflict do nothing;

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

revoke all on function public.cancel_custom_order(uuid, uuid, uuid, text, inet, text)
  from public, anon, authenticated;
grant execute on function public.cancel_custom_order(uuid, uuid, uuid, text, inet, text)
  to service_role;

-- Cancelled records are not open receivables, even though their original
-- receipts remain in the payment ledger and their refund rows preserve history.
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

  select jsonb_build_object(
    'total', (
      select count(*) from orders o
      where (p_branch_id is null or o.branch_id = p_branch_id)
        and o.archived_at is null
        and o.status <> 'Cancelled'
        and (p_status is null or o.status = p_status)
        and o.amount > coalesce((select sum(op.amount) from order_payments op where op.order_id = o.id), 0)
    ),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'customer', o.customer, 'customer_id', o.customer_id,
        'due_date', o.due_date, 'status', o.status, 'amount', o.amount,
        'notes', o.notes, 'is_custom', o.is_custom,
        'created_at', o.created_at, 'updated_at', o.updated_at
      ) order by o.created_at desc)
      from orders o
      where (p_branch_id is null or o.branch_id = p_branch_id)
        and o.archived_at is null
        and o.status <> 'Cancelled'
        and (p_status is null or o.status = p_status)
        and o.amount > coalesce((select sum(op.amount) from order_payments op where op.order_id = o.id), 0)
      limit p_limit offset p_offset
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function public.list_unpaid_orders(uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function public.list_unpaid_orders(uuid, integer, integer, text) to service_role;

-- Serialize payment writes/deletes against cancellation's order lock. A payment
-- cannot slip in after refunds are calculated, and a refunded receipt cannot be
-- deleted while the cancelled order remains in history.
create or replace function public.guard_cancelled_order_payment()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  parent_status text;
  parent_order_id uuid;
begin
  if tg_op = 'DELETE' then parent_order_id := old.order_id;
  else parent_order_id := new.order_id;
  end if;
  select status into parent_status from public.orders where id = parent_order_id for update;
  if parent_status = 'Cancelled' then
    raise exception 'Payments on a cancelled order cannot be changed';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.guard_cancelled_order_payment() from public, anon, authenticated;

drop trigger if exists order_payments_guard_cancelled_order on public.order_payments;
create trigger order_payments_guard_cancelled_order
before insert or delete on public.order_payments
for each row execute function public.guard_cancelled_order_payment();

-- Deleting a cancelled order would release its already-returned materials twice.
-- Keep the existing branch-scoped delete RPC semantics but reject that case.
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
  select * into existing_order from public.orders
  where id = p_order_id and branch_id = p_branch_id for update;
  if not found then raise exception 'Order not found'; end if;
  if existing_order.status = 'Cancelled' then
    raise exception 'A cancelled order cannot be deleted because its inventory has already been returned';
  end if;

  for existing_item in
    select inventory_item_id, quantity from public.order_items
    where order_id = p_order_id and inventory_item_id is not null
  loop
    update public.inventory_items
    set stock = stock + existing_item.quantity
    where id = existing_item.inventory_item_id and branch_id = p_branch_id;
    if not found then raise exception 'An order inventory item is no longer available in this branch'; end if;
    insert into public.inventory_movements (inventory_item_id, quantity, reason, actor_id)
    values (existing_item.inventory_item_id, existing_item.quantity, 'Order stock release for deletion', p_actor_id);
  end loop;

  delete from public.orders where id = p_order_id;
  perform public.write_audit_log(
    p_actor_id => p_actor_id, p_action => 'order.deleted', p_entity_type => 'order',
    p_entity_id => p_order_id::text, p_metadata => '{}'::jsonb,
    p_ip_address => p_audit_ip_address, p_user_agent => p_audit_user_agent,
    p_request_id => p_audit_request_id, p_branch_id => p_branch_id
  );
end;
$$;

revoke all on function public.delete_order_with_items(uuid, uuid, uuid, text, inet, text)
  from public, anon, authenticated;
grant execute on function public.delete_order_with_items(uuid, uuid, uuid, text, inet, text)
  to service_role;
