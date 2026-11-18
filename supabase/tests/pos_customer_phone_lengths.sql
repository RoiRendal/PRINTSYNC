-- Rollback-only POS customer phone acceptance for disposable local/test databases.
begin;
set local role service_role;

do $$
declare
  branch_id uuid := (select id from public.branches where code = 'BAL');
  ten_digit_id uuid;
  eleven_digit_id uuid;
  linked_customer_id uuid;
  rejected_short_phone boolean := false;
  ten_digit_name text := 'POS ten digit ' || gen_random_uuid()::text;
  eleven_digit_name text := 'POS eleven digit ' || gen_random_uuid()::text;
  linked_name text := 'POS linked ten digit ' || gen_random_uuid()::text;
begin
  if branch_id is null then raise exception 'BAL branch missing'; end if;

  ten_digit_id := public.resolve_pos_customer(
    branch_id, ten_digit_name, null, '9171234567', '', true, null,
    gen_random_uuid()::text, null, 'local acceptance test'
  );
  if ten_digit_id is null or (select phone from public.customers where id = ten_digit_id) <> '9171234567' then
    raise exception 'POS did not create a customer with a 10-digit phone';
  end if;

  eleven_digit_id := public.resolve_pos_customer(
    branch_id, eleven_digit_name, null, '09171234567', '', true, null,
    gen_random_uuid()::text, null, 'local acceptance test'
  );
  if eleven_digit_id is null or (select phone from public.customers where id = eleven_digit_id) <> '09171234567' then
    raise exception 'POS no longer accepts an 11-digit phone';
  end if;

  insert into public.customers (branch_id, name, phone, email, notes)
  values (branch_id, linked_name, '9171234567', '', '')
  returning id into linked_customer_id;
  if public.resolve_pos_customer(
    branch_id, linked_name, linked_customer_id, '9171234567', '', false, null,
    gen_random_uuid()::text, null, 'local acceptance test'
  ) <> linked_customer_id then
    raise exception 'POS did not resolve a selected customer with a 10-digit phone';
  end if;

  begin
    perform public.resolve_pos_customer(
      branch_id, 'POS short phone ' || gen_random_uuid()::text, null, '917123456', '', true, null,
      gen_random_uuid()::text, null, 'local acceptance test'
    );
  exception when raise_exception then
    if sqlerrm not like 'Customer phone must contain 10 or 11 digits%' then raise; end if;
    rejected_short_phone := true;
  end;
  if not rejected_short_phone then raise exception 'POS accepted a phone shorter than 10 digits'; end if;

  raise notice 'PASS: POS accepts selected and new customers with 10 or 11 digits and rejects shorter phones';
end $$;

rollback;
