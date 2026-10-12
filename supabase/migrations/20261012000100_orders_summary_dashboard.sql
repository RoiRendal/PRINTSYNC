-- The Dashboard's second wave: unpaid balances and order intake join the summary,
-- and the board figures stop counting archived orders.
--
-- Three things happen here, all on `get_orders_summary`'s jsonb payload except
-- the last, which is a new function:
--
--   1. `unpaidCount` and `totalReceivable` — the Workspace's "Unpaid orders"
--      card. This is the ERPNext "Sales Orders to Bill" analogue: money the shop
--      is owed on work it has already done, carried as a snapshot with no date
--      range. That is why it may live on the Dashboard when revenue may not —
--      the same reason `totalValue` was allowed in 20261003000100.
--
--   2. `intake14` — orders taken per shop-local day for the last 14 days,
--      zero-filled, oldest first. The Dashboard's intake chart reads this.
--
--   3. **A defect fix, not a feature:** the board figures (`total`, `open`,
--      `byStatus`, and the new unpaid figures) now exclude archived orders.
--      `archived_at` arrived in 20261008000100, four days AFTER the last
--      revision of this function — so every queue tile on the Workspace has
--      been counting archived jobs, while the list each tile links to excludes
--      them. A card whose count cannot be reproduced by the list it opens is
--      the exact defect the status filter was built to kill, so the predicates
--      are aligned here. `intake14` deliberately KEEPS archived orders: intake
--      is a history of demand, and archiving a finished job should not make
--      the day it was taken look quieter than it was.
--
-- ## The unpaid predicate is the ledger's own rule, expressed in SQL
--
-- `balanceFromTotals` (backend `shared/orderTotals.ts`) defines a balance as
-- `max(0, amount - paid)`, so "unpaid" is `amount > paid`. There is no stored
-- paid total — `total_paid` is summed from `order_payments` wherever it is
-- read, and adding a maintained column would put a second copy of that money
-- rule in the database for a trigger to keep in step. The correlated subquery
-- below reads the same rows the service reads, so the card, the list behind it
-- and the payment ceiling cannot disagree.
--
-- `list_unpaid_orders` exists because PostgREST cannot filter on that
-- predicate at all: it compares a column to an aggregate over a child table,
-- which is not expressible as a REST filter, and a page-then-filter in the
-- service would break `total` and pagination exactly the way the in-browser
-- filters did. The RPC pages in SQL with an exact count, and returns rows in
-- the shape of the service's own `orderSelect`, so `mapOrders` (which re-reads
-- items and payments through the shared loaders) can consume them unchanged.
--
-- ## Payload keys added; signatures unchanged
--
-- `get_orders_summary` returns `jsonb`, so new keys are not a signature change
-- and `create or replace` is enough — the same argument 20261003000100 made.
-- `list_unpaid_orders` is new, so there are no overloads to leave behind.
--
-- ## The chart's clock is the shop's clock
--
-- Day boundaries come from `business_settings.time_zone` — the same row the
-- backend's `getShopTimeZone` reads, with the same fallback ('Asia/Manila',
-- `shopClock.ts`'s default). An invalid IANA zone would make `at time zone`
-- raise, so the zone is checked against `pg_timezone_names` first; that check
-- is the SQL counterpart of `isValidTimeZone` in the service. Intake "today"
-- is the shop's today, not the server's UTC one — the same rule
-- `toShopDateKey` applies when it stamps order rows for the orders board.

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
  if p_branch_id is null then
    raise exception 'A branch is required to summarise orders';
  end if;

  select bs.time_zone into v_time_zone
  from business_settings bs
  where bs.branch_id = p_branch_id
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
    where branch_id = p_branch_id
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
    where o.branch_id = p_branch_id
      and o.archived_at is null
    group by op.order_id
  ),
  -- Intake counts every order ever taken on the day the shop took it,
  -- archived or not — see the note above.
  intake as (
    select (o.created_at at time zone v_time_zone)::date as day, count(*) as order_count
    from orders o
    where o.branch_id = p_branch_id
    group by 1
  ),
  owing as (
    select o.id, o.amount - coalesce(p.paid_amount, 0) as balance
    from orders o
    left join paid p on p.order_id = o.id
    where o.branch_id = p_branch_id
      and o.archived_at is null
      and o.amount > coalesce(p.paid_amount, 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from orders
              where branch_id = p_branch_id and archived_at is null),
    'open', (
      select count(*) from orders
      where branch_id = p_branch_id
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
      where branch_id = p_branch_id
        and stock <= reorder_level
    ),
    'totalStock', (
      select coalesce(sum(stock), 0) from inventory_items
      where branch_id = p_branch_id
    ),
    'totalValue', (
      select coalesce(sum(stock * price), 0) from inventory_items
      where branch_id = p_branch_id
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
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

-- The Unpaid orders card's list: the same predicate the summary counts, paged
-- in SQL with an exact total. Rows carry exactly the service's `orderSelect`
-- columns, newest first, so the existing mapping pipeline reads them without
-- knowing they came from an RPC instead of a table.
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
  if p_branch_id is null then
    raise exception 'A branch is required to list unpaid orders';
  end if;
  if p_limit is null or p_limit < 1 then
    raise exception 'A page size of at least 1 is required to list unpaid orders';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'A page offset of 0 or more is required to list unpaid orders';
  end if;

  select jsonb_build_object(
    'total', (
      select count(*) from orders o
      where o.branch_id = p_branch_id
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
      where o.branch_id = p_branch_id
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
