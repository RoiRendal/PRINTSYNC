-- Rollback-only regression coverage for the Workspace's combined branch view.
begin;
set local role service_role;

do $$
declare
  bal_branch_id uuid := (select id from public.branches where code = 'BAL');
  nas_branch_id uuid := (select id from public.branches where code = 'NAS');
  before_summary jsonb;
  all_summary jsonb;
  bal_summary jsonb;
  nas_summary jsonb;
  expected_total bigint;
  expected_open bigint;
begin
  if bal_branch_id is null or nas_branch_id is null then
    raise exception 'BAL and NAS branches are required for combined-summary acceptance';
  end if;

  before_summary := public.get_orders_summary(null);

  insert into public.orders (customer, status, amount, is_custom, branch_id, due_date)
  values ('All-branch summary BAL ' || gen_random_uuid()::text, 'Pending', 12, true, bal_branch_id, current_date);
  insert into public.orders (customer, status, amount, is_custom, branch_id, due_date)
  values ('All-branch summary NAS ' || gen_random_uuid()::text, 'In Production', 18, true, nas_branch_id, current_date);

  all_summary := public.get_orders_summary(null);
  bal_summary := public.get_orders_summary(bal_branch_id);
  nas_summary := public.get_orders_summary(nas_branch_id);

  select count(*) into expected_total from public.orders where archived_at is null;
  select count(*) into expected_open from public.orders where archived_at is null and status <> 'Delivered';
  if (all_summary->>'total')::bigint <> expected_total then
    raise exception 'All-branch total %, expected %', all_summary->>'total', expected_total;
  end if;
  if (all_summary->>'open')::bigint <> expected_open then
    raise exception 'All-branch open count %, expected %', all_summary->>'open', expected_open;
  end if;
  if (all_summary->>'total')::bigint <> (before_summary->>'total')::bigint + 2 then
    raise exception 'Combined summary did not include both newly inserted branch orders';
  end if;
  if (bal_summary->>'total')::bigint <> (select count(*) from public.orders where branch_id = bal_branch_id and archived_at is null)
     or (nas_summary->>'total')::bigint <> (select count(*) from public.orders where branch_id = nas_branch_id and archived_at is null) then
    raise exception 'Branch-scoped summary changed while restoring the combined scope';
  end if;
  if all_summary->>'asOf' is null or jsonb_typeof(all_summary->'intake14') <> 'array'
     or jsonb_typeof(all_summary->'lowStockItems') <> 'array' then
    raise exception 'Combined summary omitted required dashboard fields';
  end if;

  raise notice 'PASS: null branch scope aggregates both branches while explicit branch scopes and dashboard fields remain valid';
end $$;

rollback;
