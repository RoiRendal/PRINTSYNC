-- Rollback-only acceptance for removing customers.created_at from the schema/API.
begin;
set local role service_role;

do $$
declare
  branch_id uuid := (select id from public.branches where code = 'BAL');
  customer_id uuid;
  customer_row public.customers;
begin
  if branch_id is null then raise exception 'BAL branch missing'; end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'customers' and column_name = 'created_at'
  ) then
    raise exception 'customers.created_at still exists';
  end if;

  insert into public.customers (name, phone, email, notes, branch_id)
  values ('Customer date removal ' || gen_random_uuid()::text, '', '', '', branch_id)
  returning * into customer_row;
  customer_id := customer_row.id;
  if customer_row.updated_at is null or to_jsonb(customer_row) ? 'created_at' then
    raise exception 'Customer insert shape still includes a creation timestamp or lost updated_at';
  end if;

  update public.customers
  set name = customer_row.name || ' updated'
  where id = customer_id
  returning * into customer_row;
  if customer_row.updated_at is null or to_jsonb(customer_row) ? 'created_at' then
    raise exception 'Customer update shape is invalid after removing created_at';
  end if;

  raise notice 'PASS: customer records can be created and updated without created_at; updated_at remains present';
end $$;

rollback;
