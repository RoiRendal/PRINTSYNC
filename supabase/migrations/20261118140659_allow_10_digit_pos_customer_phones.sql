-- Phone based order lookup uses the order ID prefix, so 10 digit local customer
-- phone numbers can be stored and used for POS custom orders alongside 11 digit
-- numbers.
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
  if coalesce(p_phone, '') !~ '^\d{10,11}$' then
    raise exception 'Customer phone must contain 10 or 11 digits.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_branch_id::text || ':' || lower(v_name), 0));
  if not coalesce(p_allow_duplicate, false) and exists (
    select 1 from public.customers where branch_id = p_branch_id and lower(btrim(name)) = lower(v_name)
  ) then
    raise exception 'A customer with this name already exists. Select their record or confirm this is a different customer.';
  end if;
  insert into public.customers (branch_id, name, phone, email, notes)
  values (p_branch_id, v_name, btrim(p_phone), btrim(coalesce(p_email, '')), '')
  returning id into v_id;
  perform public.write_audit_log(p_actor_id => p_actor_id, p_action => 'customer.created',
    p_entity_type => 'customer', p_entity_id => v_id::text,
    p_metadata => jsonb_build_object('name', v_name, 'source', 'pos'),
    p_ip_address => p_ip, p_user_agent => p_agent, p_request_id => p_request_id,
    p_branch_id => p_branch_id);
  return v_id;
end; $$;
