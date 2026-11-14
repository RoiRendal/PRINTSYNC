-- Customer phone numbers are the verification factor for public order tracking.
-- Existing selected customers remain usable even if their legacy phone is blank;
-- the application prompts staff to update them before creating a trackable job.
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
  if coalesce(p_phone, '') !~ '^\d{11}$' then
    raise exception 'Enter an 11-digit phone number to create a customer record.';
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

create or replace function public.consume_api_rate_limit(
  p_scope text,
  p_client_key text,
  p_limit integer,
  p_window_ms integer
)
returns table (total_hits integer, reset_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := clock_timestamp();
begin
  if p_scope not in ('api', 'auth_login', 'auth_refresh', 'order_tracking')
    or p_client_key is null or length(p_client_key) = 0 or length(p_client_key) > 256
    or p_limit < 1 or p_limit > 10000
    or p_window_ms < 1000 or p_window_ms > 86400000 then
    raise exception 'Invalid API rate limit parameters';
  end if;

  return query
    insert into public.api_rate_limit_counters as current (scope, client_key, total_hits, reset_at, updated_at)
    values (p_scope, p_client_key, 1, v_now + (p_window_ms * interval '1 millisecond'), v_now)
    on conflict (scope, client_key) do update
      set total_hits = case when current.reset_at <= v_now then 1 else least(current.total_hits + 1, p_limit + 1) end,
          reset_at = case when current.reset_at <= v_now then v_now + (p_window_ms * interval '1 millisecond') else current.reset_at end,
          updated_at = v_now
    returning current.total_hits, current.reset_at;

  if random() < 0.001 then
    delete from public.api_rate_limit_counters where reset_at < v_now - interval '1 day';
  end if;
end;
$$;

revoke all on function public.consume_api_rate_limit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_api_rate_limit(text, text, integer, integer) to service_role;
