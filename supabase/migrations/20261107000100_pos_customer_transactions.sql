-- The customer and the sale/order must commit or roll back together.  The
-- wrappers retain the existing stock, optimistic-lock and audit logic.
alter table public.orders add column if not exists pos_idempotency_key uuid;
create unique index if not exists orders_branch_pos_idempotency_key
  on public.orders(branch_id, pos_idempotency_key) where pos_idempotency_key is not null;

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
  if coalesce(p_phone, '') !~ '^\d{0,11}$' then
    raise exception 'Customer phone must contain only digits and be no longer than 11 digits.';
  end if;
  -- Serialize POS attempts for the same name in a branch, including concurrent
  -- retries, before checking whether a record already exists.
  perform pg_advisory_xact_lock(hashtextextended(p_branch_id::text || ':' || lower(v_name), 0));
  if not coalesce(p_allow_duplicate, false) and exists (
    select 1 from public.customers where branch_id = p_branch_id and lower(btrim(name)) = lower(v_name)
  ) then
    raise exception 'A customer with this name already exists. Select their record or confirm this is a different customer.';
  end if;
  insert into public.customers (branch_id, name, phone, email, notes)
  values (p_branch_id, v_name, btrim(coalesce(p_phone, '')), btrim(coalesce(p_email, '')), '')
  returning id into v_id;
  perform public.write_audit_log(p_actor_id => p_actor_id, p_action => 'customer.created',
    p_entity_type => 'customer', p_entity_id => v_id::text,
    p_metadata => jsonb_build_object('name', v_name, 'source', 'pos'),
    p_ip_address => p_ip, p_user_agent => p_agent, p_request_id => p_request_id,
    p_branch_id => p_branch_id);
  return v_id;
end; $$;

create or replace function public.pos_create_sale(p_args jsonb, p_phone text, p_email text, p_allow_duplicate boolean)
returns public.sales_transactions language plpgsql security definer set search_path = public as $$
declare v_customer uuid; v_customer_name text; v_existing public.sales_transactions; v_branch uuid := (p_args->>'p_branch_id')::uuid;
begin
  -- This lock covers the replay check and customer creation, not only the sale.
  perform pg_advisory_xact_lock(hashtextextended(v_branch::text || ':' || (p_args->>'p_idempotency_key'), 1));
  select * into v_existing from public.sales_transactions
    where branch_id = v_branch and idempotency_key = p_args->>'p_idempotency_key';
  if found then return v_existing; end if;
  v_customer := public.resolve_pos_customer(v_branch, p_args->>'p_customer', nullif(p_args->>'p_customer_id', '')::uuid,
    p_phone, p_email, p_allow_duplicate, (p_args->>'p_created_by')::uuid,
    p_args->>'p_audit_request_id', nullif(p_args->>'p_audit_ip_address', '')::inet, p_args->>'p_audit_user_agent');
  if v_customer is not null then select name into v_customer_name from public.customers where id = v_customer; end if;
  return public.create_transaction_with_payment(
    p_subtotal => (p_args->>'p_subtotal')::numeric, p_discount => (p_args->>'p_discount')::numeric,
    p_tax => (p_args->>'p_tax')::numeric, p_total => (p_args->>'p_total')::numeric,
    p_payment_method => p_args->>'p_payment_method', p_received_amount => (p_args->>'p_received_amount')::numeric,
    p_created_by => (p_args->>'p_created_by')::uuid, p_items => p_args->'p_items',
    p_idempotency_key => p_args->>'p_idempotency_key', p_audit_request_id => p_args->>'p_audit_request_id',
    p_audit_ip_address => nullif(p_args->>'p_audit_ip_address', '')::inet, p_audit_user_agent => p_args->>'p_audit_user_agent',
    p_customer => coalesce(v_customer_name, p_args->>'p_customer'), p_customer_id => v_customer, p_branch_id => v_branch);
end; $$;

drop function if exists public.pos_create_order(jsonb,text,text,boolean);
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

revoke all on function public.resolve_pos_customer(uuid,text,uuid,text,text,boolean,uuid,text,inet,text) from public, anon, authenticated;
revoke all on function public.pos_create_sale(jsonb,text,text,boolean) from public, anon, authenticated;
revoke all on function public.pos_create_order(jsonb,text,text,boolean,uuid) from public, anon, authenticated;
revoke all on function public.pos_replace_order(jsonb,text,text,boolean) from public, anon, authenticated;
grant execute on function public.pos_create_sale(jsonb,text,text,boolean) to service_role;
grant execute on function public.pos_create_order(jsonb,text,text,boolean,uuid) to service_role;
grant execute on function public.pos_replace_order(jsonb,text,text,boolean) to service_role;
