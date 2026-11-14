-- Shared request limiting and change notifications for horizontally scaled
-- Vercel Functions. Neither table is part of the browser-facing data API.

create table public.api_rate_limit_counters (
  scope text not null,
  client_key text not null,
  total_hits integer not null check (total_hits > 0),
  reset_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (scope, client_key)
);

create index api_rate_limit_counters_reset_at_idx
  on public.api_rate_limit_counters (reset_at);

alter table public.api_rate_limit_counters enable row level security;
revoke all on public.api_rate_limit_counters from anon, authenticated;
grant all on public.api_rate_limit_counters to service_role;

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
  if p_scope not in ('api', 'auth_login', 'auth_refresh')
    or p_client_key is null or length(p_client_key) = 0 or length(p_client_key) > 256
    or p_limit < 1 or p_limit > 10000
    or p_window_ms < 1000 or p_window_ms > 86400000 then
    raise exception 'Invalid API rate limit parameters';
  end if;

  return query
    insert into public.api_rate_limit_counters as current (scope, client_key, total_hits, reset_at, updated_at)
    values (p_scope, p_client_key, 1, v_now + (p_window_ms * interval '1 millisecond'), v_now)
    on conflict (scope, client_key) do update
      set total_hits = case
            when current.reset_at <= v_now then 1
            else least(current.total_hits + 1, p_limit + 1)
          end,
          reset_at = case
            when current.reset_at <= v_now then v_now + (p_window_ms * interval '1 millisecond')
            else current.reset_at
          end,
          updated_at = v_now
    returning current.total_hits, current.reset_at;

  -- Avoid an extra cleanup service. Occasional requests prune expired keys; the
  -- index keeps cleanup bounded to rows that have already aged out.
  if random() < 0.001 then
    delete from public.api_rate_limit_counters
    where reset_at < v_now - interval '1 day';
  end if;
end;
$$;

revoke all on function public.consume_api_rate_limit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_api_rate_limit(text, text, integer, integer) to service_role;

create or replace function public.reset_api_rate_limit(p_scope text, p_client_key text)
returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  delete from public.api_rate_limit_counters
  where scope = p_scope and client_key = p_client_key;
$$;

revoke all on function public.reset_api_rate_limit(text, text) from public, anon, authenticated;
grant execute on function public.reset_api_rate_limit(text, text) to service_role;

create table public.api_data_change_events (
  id bigint generated always as identity primary key,
  domains text[] not null check (
    cardinality(domains) > 0
    and domains <@ array['orders', 'inventory', 'customers', 'designs', 'users', 'payments', 'settings']::text[]
  ),
  branch_id uuid,
  created_at timestamptz not null default now()
);

create index api_data_change_events_created_at_idx
  on public.api_data_change_events (created_at);

alter table public.api_data_change_events enable row level security;
revoke all on public.api_data_change_events from anon, authenticated;
grant all on public.api_data_change_events to service_role;

alter publication supabase_realtime add table public.api_data_change_events;

create or replace function public.publish_api_data_change(p_branch_id uuid, p_domains text[])
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_domains text[];
  v_now timestamptz := clock_timestamp();
begin
  select array_agg(distinct domain order by domain)
  into v_domains
  from unnest(p_domains) as input(domain)
  where domain = any(array['orders', 'inventory', 'customers', 'designs', 'users', 'payments', 'settings']::text[]);

  if v_domains is null or cardinality(v_domains) = 0 or cardinality(v_domains) <> cardinality(p_domains) then
    raise exception 'Invalid data-change event domains';
  end if;

  insert into public.api_data_change_events (branch_id, domains, created_at)
  values (p_branch_id, v_domains, v_now);

  if random() < 0.01 then
    delete from public.api_data_change_events
    where created_at < v_now - interval '1 hour';
  end if;
end;
$$;

revoke all on function public.publish_api_data_change(uuid, text[]) from public, anon, authenticated;
grant execute on function public.publish_api_data_change(uuid, text[]) to service_role;
