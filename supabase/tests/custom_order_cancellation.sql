-- Rollback-only acceptance coverage for Pending custom-order cancellation.
begin;
set local role service_role;

do $$
declare
  branch_id uuid := (select id from public.branches where code = 'BAL');
  stock_item_id uuid;
  pending_order_id uuid;
  active_order_id uuid;
  retail_order_id uuid;
  payment_count integer;
  refund_count integer;
  refund_total numeric;
  restored_stock integer;
  movement_total integer;
  current_status text;
  rejected boolean;
begin
  if branch_id is null then raise exception 'BAL branch missing'; end if;
  if not has_function_privilege('service_role', 'public.cancel_custom_order(uuid,uuid,uuid,text,inet,text)', 'EXECUTE') then
    raise exception 'service_role cannot execute cancellation RPC';
  end if;
  if not exists (
    select 1 from public.role_permissions rp
    join public.roles r on r.id = rp.role_id
    join public.permissions p on p.id = rp.permission_id
    where r.name = 'admin' and p.key = 'orders.cancel'
  ) then raise exception 'admin cancellation permission missing'; end if;

  insert into public.inventory_items (sku, name, category, stock, uom_id, category_id, branch_id)
  values ('CANCEL-ACCEPT-' || gen_random_uuid()::text, 'Cancellation acceptance stock', 'Supplies', 5,
          (select id from public.uoms where normalized_name = 'pc' limit 1),
          (select id from public.inventory_categories where normalized_name = 'supplies' limit 1), branch_id)
  returning id into stock_item_id;

  insert into public.orders (customer, status, amount, is_custom, branch_id)
  values ('Cancellation Acceptance', 'Pending', 75, true, branch_id)
  returning id into pending_order_id;
  update public.inventory_items set stock = stock - 2 where id = stock_item_id;
  insert into public.inventory_movements (inventory_item_id, quantity, reason)
  values (stock_item_id, -2, 'Order stock reservation test');
  insert into public.order_items (order_id, inventory_item_id, name, quantity, unit_price)
  values (pending_order_id, stock_item_id, 'Acceptance item', 2, 37.50);
  insert into public.order_payments (order_id, amount, method) values
    (pending_order_id, 25, 'Cash'), (pending_order_id, 50, 'Card');

  perform public.cancel_custom_order(pending_order_id, null, branch_id, null, null, null);
  select status into current_status from public.orders where id = pending_order_id;
  select stock into restored_stock from public.inventory_items where id = stock_item_id;
  select count(*) into payment_count from public.order_payments where order_id = pending_order_id;
  select count(*), coalesce(sum(amount), 0) into refund_count, refund_total
    from public.order_payment_refunds where order_id = pending_order_id;
  select coalesce(sum(quantity), 0) into movement_total from public.inventory_movements where inventory_item_id = stock_item_id;
  if current_status <> 'Cancelled' or restored_stock <> 5 or payment_count <> 2 or refund_count <> 2 or refund_total <> 75 or movement_total <> 0 then
    raise exception 'cancel acceptance mismatch: status %, stock %, payments %, refunds % / %, movement sum %', current_status, restored_stock, payment_count, refund_count, refund_total, movement_total;
  end if;

  rejected := false;
  begin
    insert into public.order_payments (order_id, amount, method) values (pending_order_id, 1, 'Cash');
  exception when others then
    if sqlerrm not like '%Payments on a cancelled order cannot be changed%' then raise; end if;
    rejected := true;
  end;
  if not rejected then raise exception 'cancelled order accepted a new payment'; end if;

  rejected := false;
  begin
    perform public.delete_order_with_items(pending_order_id, null, branch_id, null, null, null);
  exception when others then
    if sqlerrm not like '%A cancelled order cannot be deleted%' then raise; end if;
    rejected := true;
  end;
  if not rejected then raise exception 'cancelled order deletion was not blocked'; end if;

  insert into public.orders (customer, status, amount, is_custom, branch_id)
  values ('Non-Pending Acceptance', 'In Production', 0, true, branch_id) returning id into active_order_id;
  rejected := false;
  begin
    perform public.cancel_custom_order(active_order_id, null, branch_id, null, null, null);
  exception when others then
    if sqlerrm not like '%Only Pending orders can be cancelled%' then raise; end if;
    rejected := true;
  end;
  if not rejected then raise exception 'non-Pending order was cancelled'; end if;

  insert into public.orders (customer, status, amount, is_custom, branch_id)
  values ('Retail Acceptance', 'Pending', 0, false, branch_id) returning id into retail_order_id;
  rejected := false;
  begin
    perform public.cancel_custom_order(retail_order_id, null, branch_id, null, null, null);
  exception when others then
    if sqlerrm not like '%Only custom orders can be cancelled%' then raise; end if;
    rejected := true;
  end;
  if not rejected then raise exception 'retail order was cancelled'; end if;

  raise notice 'PASS: stock restored once; both original payments retained and fully refunded; inventory movement balanced; payment mutation and cancelled deletion blocked; non-Pending and retail cancellation refused; admin/service-role access present';
end $$;

rollback;
