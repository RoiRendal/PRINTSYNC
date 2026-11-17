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
  deleted_order_count integer;
  deleted_payment_count integer;
  deleted_refund_count integer;
  deletion_audit_count integer;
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
    delete from public.order_payments where order_id = pending_order_id;
  exception when others then
    if sqlerrm not like '%Payments on a cancelled order cannot be changed%' then raise; end if;
    rejected := true;
  end;
  if not rejected then raise exception 'cancelled order payments were independently deletable'; end if;

  -- Permanent deletion is allowed, but cancellation already restored stock and
  -- recorded refunds. The RPC must cascade the linked rows without repeating
  -- those side effects, while retaining its audit record.
  perform public.delete_order_with_items(pending_order_id, null, branch_id, null, null, null);
  select count(*) into deleted_order_count from public.orders where id = pending_order_id;
  select count(*) into deleted_payment_count from public.order_payments where order_id = pending_order_id;
  select count(*) into deleted_refund_count from public.order_payment_refunds where order_id = pending_order_id;
  select count(*) into deletion_audit_count from public.audit_logs
    where entity_type = 'order' and entity_id = pending_order_id::text and action = 'order.deleted';
  select stock into restored_stock from public.inventory_items where id = stock_item_id;
  select coalesce(sum(quantity), 0) into movement_total
    from public.inventory_movements where inventory_item_id = stock_item_id;
  if deleted_order_count <> 0 or deleted_payment_count <> 0 or deleted_refund_count <> 0
    or deletion_audit_count <> 1 or restored_stock <> 5 or movement_total <> 0 then
    raise exception 'cancelled deletion mismatch: orders %, payments %, refunds %, deletion audits %, stock %, movement sum %',
      deleted_order_count, deleted_payment_count, deleted_refund_count, deletion_audit_count, restored_stock, movement_total;
  end if;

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

  raise notice 'PASS: stock restored once; both original payments fully refunded; direct payment mutation blocked; cancelled order, payments, and refunds deleted without another stock change; deletion audited; non-Pending and retail cancellation refused; admin/service-role access present';
end $$;

rollback;
