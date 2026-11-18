-- Run only against a disposable database with all migrations applied.
-- Synthetic data is rolled back and no production writes are made.
begin;
do $$
declare
  branch_id uuid := gen_random_uuid();
  stock_item_id uuid := gen_random_uuid();
  created_order public.orders;
  before_stock integer;
  after_stock integer;
  saved_line public.order_items;
  args jsonb;
begin
  insert into public.branches(id, code, name)
    values (branch_id, 'TSTSUPLY', 'Customer supplied test');
  insert into public.inventory_items(id, branch_id, sku, name, category, stock, price)
    values (stock_item_id, branch_id, 'TESTSUPPLY-1', 'Shop shirt', 'Apparel', 5, 300);
  select stock into before_stock from public.inventory_items where id = stock_item_id;

  args := jsonb_build_object(
    'p_branch_id', branch_id,
    'p_customer', 'Synthetic apparel customer',
    'p_status', 'Pending',
    'p_amount', 550,
    'p_notes', '',
    'p_is_custom', true,
    'p_due_date', current_date,
    'p_vat_rate', 0,
    'p_cart_discount', 0,
    'p_items', jsonb_build_array(
      jsonb_build_object('itemId', stock_item_id, 'name', 'Shop shirt', 'quantity', 1,
        'unitPrice', 300, 'lineDiscount', 0, 'printingCost', 0),
      jsonb_build_object('name', 'Customer supplied: Blue cotton shirt', 'quantity', 1,
        'unitPrice', 0, 'lineDiscount', 0, 'printType', 'sublimation', 'printingCost', 250)
    )
  );

  created_order := public.pos_create_order(args, '09123456789', 'supply-test@example.invalid', false, gen_random_uuid());
  select stock into after_stock from public.inventory_items where id = stock_item_id;
  if after_stock <> before_stock - 1 then
    raise exception 'Mixed order reserved stock for an unexpected quantity';
  end if;
  select * into saved_line from public.order_items
    where order_id = created_order.id and name = 'Customer supplied: Blue cotton shirt';
  if not found or not saved_line.customer_supplied or saved_line.inventory_item_id is not null
    or saved_line.unit_price <> 0 or saved_line.printing_cost <> 250 then
    raise exception 'Customer-supplied apparel did not persist as a print-only line';
  end if;
  if created_order.printing_cost <> 250 then
    raise exception 'Order printing total does not match its customer-supplied line';
  end if;

  begin
    insert into public.order_items(order_id, name, quantity, unit_price, line_discount, print_type, printing_cost)
    values (created_order.id, 'Customer supplied: Invalid shirt', 1, 10, 0, 'dtf', 100);
    raise exception 'Expected the database to reject a garment price on customer-supplied apparel';
  exception when raise_exception then
    if sqlerrm not like 'Customer-supplied apparel must have zero garment price%' then raise; end if;
  end;

  raise notice 'PASS: mixed order reserved only shop apparel, persisted print-only price, and rejected a customer garment price';
end $$;
rollback;
