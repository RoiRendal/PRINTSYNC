-- The combined view: `p_branch_id` null now means "every branch", and the rows
-- that will carry a shop's name now carry it.
--
-- ## Why this is not a signature change
--
-- Both functions keep their parameter lists exactly — `(uuid)` and
-- `(uuid, integer, integer, text)`. A nullable *value* is not a new arity, so
-- `create or replace` is enough and no `drop` is needed. That matters twice over:
-- the deployed API calls these by name with named arguments, and a stray overload
-- left behind is the trap `20260921000100_drop_stale_order_rpc_overloads.sql`
-- exists to clean up.
--
-- ## Who may send null
--
-- Nobody reaches this with null by accident. `resolveBranchScope` in
-- `backend/src/shared/branchScope.ts` answers it before the RPC is called: the
-- default is the caller's own branch, `all` is honoured only with
-- `canViewAllBranches`, and every other account gets a 403. The `raise` that used
-- to sit at the top of both functions was a second, weaker copy of that rule — and
-- the weaker copy would have been the one to win, because it was the one the
-- database enforced.
--
-- ## The clock in the combined view
--
-- With one branch the zone comes from that branch's `business_settings` row. With
-- none, it comes from the OLDEST row — the same fallback `getShopTimeZone` uses
-- when it is handed no branch, so the API and the RPC cannot bucket a day
-- differently. Both shops are `Asia/Manila`, so the combined day key is
-- unambiguous; two branches in different zones would each report their own days,
-- and a combined "today" would need a decision this migration does not make.
--
-- ## What the combined view means for the caps
--
-- `worklist` is still at most 8 rows and `lowStockItems` at most 5 — but now they
-- are the eight most urgent jobs and the five worst shelves *across the shops*, not
-- eight from each. That is the right shape for the page: a head-office reader wants
-- the worst work in the business, not a fair share of each shop's.
--
-- ## Why `branchName` is in the payload
--
-- In the combined view every row must say which shop it belongs to — "which shop is
-- out of vinyl" is the whole point of the row. In the single-branch view the field
-- is still returned and the page simply does not draw it: a column that repeats the
-- same word eight times is noise, and deciding that in the UI keeps the payload
-- honest either way.

create or replace function public.get_orders_summary(
  p_branch_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
  v_time_zone text;
  v_today date;
begin
  select bs.time_zone into v_time_zone
  from business_settings bs
  where (p_branch_id is null or bs.branch_id = p_branch_id)
  order by bs.created_at asc
  limit 1;

  if v_time_zone is null
    or not exists (select 1 from pg_timezone_names where name = v_time_zone) then
    v_time_zone := 'Asia/Manila';
  end if;

  v_today := (now() at time zone v_time_zone)::date;

  with known(status, sort_order) as (
    values
      ('Pending', 1),
      ('Designing', 2),
      ('In Production', 3),
      ('Ready for Pickup', 4),
      ('Completed', 5),
      ('Delivered', 6)
  ),
  counted as (
    select status, count(*) as order_count
    from orders
    where (p_branch_id is null or branch_id = p_branch_id)
      and archived_at is null
    group by status
  ),
  -- Union on status alone, so a known status is not duplicated by its own count.
  every_status as (
    select status from known
    union
    select status from counted
  ),
  -- One paid-total row per board order that has at least one payment. This is
  -- the same sum `sumPaymentsByOrder` performs for the order form; an order
  -- with no payments simply has no row here, and `coalesce(..., 0)` below
  -- reads that as "nothing paid".
  paid as (
    select op.order_id, sum(op.amount) as paid_amount
    from order_payments op
    join orders o on o.id = op.order_id
    where (p_branch_id is null or o.branch_id = p_branch_id)
      and o.archived_at is null
    group by op.order_id
  ),
  -- Intake counts every order ever taken on the day the shop took it,
  -- archived or not — see the note above.
  intake as (
    select (o.created_at at time zone v_time_zone)::date as day, count(*) as order_count
    from orders o
    where (p_branch_id is null or o.branch_id = p_branch_id)
    group by 1
  ),
  owing as (
    select o.id, o.amount - coalesce(p.paid_amount, 0) as balance
    from orders o
    left join paid p on p.order_id = o.id
    where (p_branch_id is null or o.branch_id = p_branch_id)
      and o.archived_at is null
      and o.amount > coalesce(p.paid_amount, 0)
  ),
  -- Every open job on the board, once, with the urgency band the worklist sorts
  -- by. `dueToday` and `overdue` are counts over this same set, so a tile can
  -- never disagree with the rows the table draws beneath it.
  open_work as (
    select
      o.id,
      o.customer,
      o.status,
      o.due_date,
      o.amount,
      o.is_custom,
      o.created_at,
      coalesce(p.paid_amount, 0) as paid_amount,
      b.name as branch_name,
      case
        when o.due_date is null then 3
        when o.due_date < v_today then 0
        when o.due_date = v_today then 1
        else 2
      end as band
    from orders o
    left join paid p on p.order_id = o.id
    join branches b on b.id = o.branch_id
    where (p_branch_id is null or o.branch_id = p_branch_id)
      and o.archived_at is null
      and o.status not in ('Completed', 'Delivered')
  ),
  -- The worst five shelves. `is_low_stock` is the generated column, so this list
  -- and the `lowStock` count above cannot drift apart.
  low_items as (
    select i.id, i.name, i.stock, i.reorder_level, b.name as branch_name
    from inventory_items i
    join branches b on b.id = i.branch_id
    where (p_branch_id is null or i.branch_id = p_branch_id)
      and i.is_low_stock = true
    order by (i.stock::numeric / nullif(i.reorder_level, 0)) asc nulls last, i.stock asc, i.name asc
    limit 5
  )
  select jsonb_build_object(
    'total', (select count(*) from orders
              where (p_branch_id is null or branch_id = p_branch_id) and archived_at is null),
    'open', (
      select count(*) from orders
      where (p_branch_id is null or branch_id = p_branch_id)
        and archived_at is null
        and status not in ('Completed', 'Delivered')
    ),
    'byStatus', coalesce((
      select jsonb_agg(
        jsonb_build_object('status', es.status, 'count', coalesce(c.order_count, 0))
        order by coalesce(k.sort_order, 999), es.status
      )
      from every_status es
      left join known k on k.status = es.status
      left join counted c on c.status = es.status
    ), '[]'::jsonb),
    'lowStock', (
      select count(*) from inventory_items
      where (p_branch_id is null or branch_id = p_branch_id)
        and is_low_stock = true
    ),
    'totalStock', (
      select coalesce(sum(stock), 0) from inventory_items
      where (p_branch_id is null or branch_id = p_branch_id)
    ),
    'totalValue', (
      select coalesce(sum(stock * price), 0) from inventory_items
      where (p_branch_id is null or branch_id = p_branch_id)
    ),
    'unpaidCount', (select count(*) from owing),
    'totalReceivable', (select coalesce(sum(balance), 0) from owing),
    'intake14', coalesce((
      select jsonb_agg(
        jsonb_build_object('date', to_char(d, 'YYYY-MM-DD'), 'count', coalesce(i.order_count, 0))
        order by d
      )
      from generate_series(v_today - 13, v_today, interval '1 day') as d
      left join intake i on i.day = d::date
    ), '[]'::jsonb),
    'dueToday', (select count(*) from open_work where band = 1),
    'overdue', (select count(*) from open_work where band = 0),
    /*
     * The two money sources, each at the moment it was received. A till
     * transaction is written only by the checkout RPC and an order never creates
     * one, so nothing is counted twice — the argument `20261021000100` makes at
     * length. Payments carry no void flag: deleting a payment removes its row, so
     * a plain sum self-corrects.
     */
    'collectedToday', (
      coalesce((
        select sum(st.total) from sales_transactions st
        where (p_branch_id is null or st.branch_id = p_branch_id)
          and st.status = 'completed'
          and (st.created_at at time zone v_time_zone)::date = v_today
      ), 0)
      + coalesce((
        select sum(op.amount) from order_payments op
        join orders o on o.id = op.order_id
        where (p_branch_id is null or o.branch_id = p_branch_id)
          and (op.created_at at time zone v_time_zone)::date = v_today
      ), 0)
    ),
    'worklist', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', w.id,
          'customer', w.customer,
          'status', w.status,
          'dueDate', to_char(w.due_date, 'YYYY-MM-DD'),
          'amount', w.amount,
          'paid', w.paid_amount,
          'isCustom', w.is_custom,
          'branchName', w.branch_name
        )
        order by w.band, w.due_date asc nulls last, w.created_at asc
      )
      from (
        select * from open_work
        order by band, due_date asc nulls last, created_at asc
        limit 8
      ) w
    ), '[]'::jsonb),
    'lowStockItems', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', li.id,
          'name', li.name,
          'stock', li.stock,
          'reorderLevel', li.reorder_level,
          'branchName', li.branch_name
        )
        order by (li.stock::numeric / nullif(li.reorder_level, 0)) asc nulls last, li.stock asc, li.name asc
      )
      from low_items li
    ), '[]'::jsonb),
    'asOf', to_char(now() at time zone v_time_zone, 'YYYY-MM-DD"T"HH24:MI:SS')
  ) into result;

  return result;
end;
$$;

-- The Unpaid orders card's list: the same predicate the summary counts, paged
-- in SQL with an exact total. Null now means every branch, on the same terms as
-- the summary above — the route decides whether the caller may ask for it.
create or replace function public.list_unpaid_orders(
  p_branch_id uuid,
  p_limit integer,
  p_offset integer,
  p_status text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'A page size of at least 1 is required to list unpaid orders';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'A page offset of 0 or more is required to list unpaid orders';
  end if;

  select jsonb_build_object(
    'total', (
      select count(*) from orders o
      where (p_branch_id is null or o.branch_id = p_branch_id)
        and o.archived_at is null
        and (p_status is null or o.status = p_status)
        and o.amount > coalesce((
          select sum(op.amount) from order_payments op where op.order_id = o.id
        ), 0)
    ),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'customer', o.customer,
        'customer_id', o.customer_id,
        'due_date', o.due_date,
        'status', o.status,
        'amount', o.amount,
        'notes', o.notes,
        'is_custom', o.is_custom,
        'created_at', o.created_at,
        'updated_at', o.updated_at
      ) order by o.created_at desc)
      from orders o
      where (p_branch_id is null or o.branch_id = p_branch_id)
        and o.archived_at is null
        and (p_status is null or o.status = p_status)
        and o.amount > coalesce((
          select sum(op.amount) from order_payments op where op.order_id = o.id
        ), 0)
      limit p_limit offset p_offset
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

revoke all on function public.get_orders_summary(uuid) from public, anon, authenticated;
grant execute on function public.get_orders_summary(uuid) to service_role;

revoke all on function public.list_unpaid_orders(uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function public.list_unpaid_orders(uuid, integer, integer, text) to service_role;
