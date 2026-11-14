-- Run only against a disposable database with all migrations applied.
-- Everything below is rolled back; all IDs and contact details are synthetic.
begin;
do $$
declare
  b uuid := gen_random_uuid();
  item_id uuid := gen_random_uuid();
  sale public.sales_transactions;
  replay public.sales_transactions;
  job public.orders;
  order_replay public.orders;
  args jsonb;
  order_args jsonb;
  n integer;
begin
  insert into public.branches(id, code, name) values (b, 'TESTPOS', 'POS test');
  insert into public.inventory_items(id, branch_id, sku, name, category, stock, price)
    values (item_id, b, 'TESTPOS-1', 'Test item', 'Supplies', 5, 10);
  args := jsonb_build_object('p_branch_id', b, 'p_customer', 'Test Customer',
    'p_subtotal', 10, 'p_discount', 0, 'p_tax', 0, 'p_total', 10,
    'p_payment_method', 'Cash', 'p_received_amount', 10,
    'p_idempotency_key', 'a9f9838c-f0da-4dd5-9178-2fffb0861400',
    'p_items', jsonb_build_array(jsonb_build_object('itemId', item_id, 'name', 'Test item', 'quantity', 1, 'unitPrice', 10)));
  sale := public.pos_create_sale(args, '09123456789', 'test@example.invalid', false);
  if not exists (select 1 from public.customers where id = sale.customer_id and phone = '09123456789' and email = 'test@example.invalid') then
    raise exception 'sale did not save customer contacts';
  end if;
  replay := public.pos_create_sale(args || jsonb_build_object('p_customer', 'Different Name'), '09999999999', 'other@example.invalid', false);
  if replay.id <> sale.id or exists (select 1 from public.customers where branch_id = b and name = 'Different Name') then
    raise exception 'sale replay changed customer data';
  end if;
  begin
    perform public.pos_create_sale(args || jsonb_build_object('p_idempotency_key', 'a9f9838c-f0da-4dd5-9178-2fffb0861401', 'p_customer', 'Failed Sale',
      'p_items', jsonb_build_array(jsonb_build_object('itemId', item_id, 'name', 'Test item', 'quantity', 100, 'unitPrice', 10)),
      'p_subtotal', 1000, 'p_total', 1000, 'p_received_amount', 1000), '09123456789', '', false);
    raise exception 'expected insufficient stock';
  exception when raise_exception then
    if sqlerrm not like 'Only % left in stock%' then raise; end if;
  end;
  if exists (select 1 from public.customers where branch_id = b and name = 'Failed Sale') then
    raise exception 'failed sale created a customer';
  end if;
  begin
    perform public.pos_create_sale(args || jsonb_build_object('p_idempotency_key', 'a9f9838c-f0da-4dd5-9178-2fffb0861406', 'p_customer', 'Invalid Phone Customer'), '09ABC123456789', '', false);
    raise exception 'expected phone validation failure';
  exception when raise_exception then
    if sqlerrm <> 'Enter an 11-digit phone number to create a customer record.' then raise; end if;
  end;
  if exists (select 1 from public.customers where branch_id = b and name = 'Invalid Phone Customer') then
    raise exception 'invalid phone created a customer';
  end if;
  begin
    perform public.pos_create_sale(args || jsonb_build_object('p_idempotency_key', 'a9f9838c-f0da-4dd5-9178-2fffb0861407', 'p_customer', 'Missing Phone Customer'), '', '', false);
    raise exception 'expected missing phone validation failure';
  exception when raise_exception then
    if sqlerrm <> 'Enter an 11-digit phone number to create a customer record.' then raise; end if;
  end;
  if exists (select 1 from public.customers where branch_id = b and name = 'Missing Phone Customer') then
    raise exception 'missing phone created a customer';
  end if;
  begin
    perform public.pos_create_sale(args || jsonb_build_object('p_idempotency_key', 'a9f9838c-f0da-4dd5-9178-2fffb0861408', 'p_customer', 'Short Phone Customer'), '0912345678', '', false);
    raise exception 'expected short phone validation failure';
  exception when raise_exception then
    if sqlerrm <> 'Enter an 11-digit phone number to create a customer record.' then raise; end if;
  end;
  if exists (select 1 from public.customers where branch_id = b and name = 'Short Phone Customer') then
    raise exception 'short phone created a customer';
  end if;
  begin
    perform public.pos_create_sale(args || jsonb_build_object('p_idempotency_key', 'a9f9838c-f0da-4dd5-9178-2fffb0861402'), '09123456789', '', false);
    raise exception 'expected duplicate name refusal';
  exception when raise_exception then
    if sqlerrm not like 'A customer with this name already exists.%' then raise; end if;
  end;
  select count(*) into n from public.customers where branch_id = b and name = 'Test Customer';
  if n <> 1 then raise exception 'duplicate refusal changed customers'; end if;
  replay := public.pos_create_sale(args || jsonb_build_object('p_idempotency_key', 'a9f9838c-f0da-4dd5-9178-2fffb0861403'), '09876543210', '', true);
  if replay.customer_id = sale.customer_id then raise exception 'confirmed different customer was linked to original'; end if;
  perform public.pos_create_sale(args || jsonb_build_object('p_idempotency_key', 'a9f9838c-f0da-4dd5-9178-2fffb0861404', 'p_customer_id', sale.customer_id), '09999999999', 'different@example.invalid', false);
  if not exists (select 1 from public.customers where id = sale.customer_id and phone = '09123456789' and email = 'test@example.invalid') then
    raise exception 'selecting a customer overwrote saved contacts';
  end if;
  begin
    perform public.pos_create_sale(args || jsonb_build_object('p_idempotency_key', 'a9f9838c-f0da-4dd5-9178-2fffb0861405', 'p_customer', 'Wrong Name', 'p_customer_id', sale.customer_id), '', '', false);
    raise exception 'expected linked customer name mismatch';
  exception when raise_exception then
    if sqlerrm <> 'The selected customer details changed. Select the customer again.' then raise; end if;
  end;
  order_args := jsonb_build_object('p_branch_id', b, 'p_customer', 'Order Customer', 'p_status', 'Pending',
    'p_amount', 10, 'p_notes', '', 'p_is_custom', true, 'p_due_date', current_date,
    'p_items', jsonb_build_array(jsonb_build_object('itemId', item_id, 'name', 'Test item', 'quantity', 1, 'unitPrice', 10)));
  job := public.pos_create_order(order_args, '09111111111', 'order@example.invalid', false, 'a9f9838c-f0da-4dd5-9178-2fffb0861410');
  if not exists (select 1 from public.customers where id = job.customer_id and phone = '09111111111' and email = 'order@example.invalid') then
    raise exception 'order did not save customer contacts';
  end if;
  order_replay := public.pos_create_order(order_args || jsonb_build_object('p_customer', 'Changed Retry Name'),
    '', '', false, 'a9f9838c-f0da-4dd5-9178-2fffb0861410');
  if order_replay.id <> job.id or exists (select 1 from public.customers where branch_id = b and name = 'Changed Retry Name') then
    raise exception 'order retry created a second customer or order';
  end if;
  begin
    perform public.pos_replace_order(order_args || jsonb_build_object('p_order_id', job.id, 'p_customer', 'Failed Edit',
      'p_expected_updated_at', '2000-01-01T00:00:00Z'), '09123456789', '', false);
    raise exception 'expected version conflict';
  exception when raise_exception then
    if sqlerrm <> 'This order was changed by someone else while you were editing it.' then raise; end if;
  end;
  if exists (select 1 from public.customers where branch_id = b and name = 'Failed Edit') then
    raise exception 'failed order edit created a customer';
  end if;
  update public.orders set status = 'In Production' where id = job.id;
  begin
    perform public.pos_replace_order(order_args || jsonb_build_object('p_order_id', job.id, 'p_customer', 'Phase Locked Customer',
      'p_expected_updated_at', (select updated_at from public.orders where id = job.id)), '09123456789', '', false);
    raise exception 'expected phase-locked order refusal';
  exception when raise_exception then
    if sqlerrm <> 'This order can no longer be edited.' then raise; end if;
  end;
  if exists (select 1 from public.customers where branch_id = b and name = 'Phase Locked Customer') then
    raise exception 'phase-locked order edit created a customer';
  end if;
end; $$;
rollback;
