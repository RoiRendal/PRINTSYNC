-- The Dashboard's third wave: the four "today" figures, the worklist, and the
-- low-stock items behind the count.
--
-- The page is being rebuilt around three questions — what must I do today, what is
-- stuck or owed, is the shop healthy — and the payload has to answer them in one
-- round trip, the way it already answers "how much work is waiting". Everything
-- here is a new key on the same jsonb object: **no parameter changes, so
-- `create or replace` is enough and no drop is needed.** A nullable *value* is not a
-- new arity; only a different parameter list would be.
--
-- ## What is added
--
--   1. `dueToday` and `overdue` — the two counts the morning is actually organised
--      around. Both read the board (`archived_at is null`) and exclude the phases
--      whose promise is already kept (`Completed`, `Delivered`). An order that is
--      finished but not yet collected is NOT overdue: the work was done on time.
--
--   2. `worklist` — at most 8 open orders, already sorted by urgency, already in the
--      shape the table draws. This is the part that stops the page being a set of
--      doors: a count with no names sends the reader one click away to find out
--      which job is late.
--
--      The ordering is `band, due_date, created_at` where band is
--      0 overdue · 1 due today · 2 due later · 3 no due date. Undated jobs sort
--      LAST and are still shown, on purpose: three rows predate the required-due-
--      date rule and cannot be given a date that was never recorded. Hiding them
--      would make a real job invisible on the one screen that is supposed to
--      surface work; showing them at the bottom costs nothing and is a standing
--      nudge to date them.
--
--   3. `lowStockItems` — at most 5 of the items the `lowStock` count is counting.
--      The count and this list read `is_low_stock`, the generated column, and so
--      does `/inventory?lowStock=1`. Three surfaces, one expression, by
--      construction — the same argument `20260924000300` made when it introduced
--      the column. Ordered worst-ratio-first (`stock / reorder_level`) so the
--      nearly-empty shelf is the one at the top; `nullif` guards a zero reorder
--      level, which would otherwise divide by zero.
--
--   4. `collectedToday` — money received today, both sources, summed in the shop's
--      day. This is deliberately the SAME rule Analytics uses for revenue
--      (`20261021000100`): completed till transactions plus order payments, each
--      at its own `created_at`. It is a *day*, not a range, which is why it may sit
--      on the Workspace when revenue may not — and there is no money chart here.
--      If these two ever disagree about a day, one of them is wrong; a test pins
--      the agreement rather than trusting the comment.
--
--   5. `asOf` — the shop's wall clock when the figures were computed, as
--      `YYYY-MM-DDTHH:MM:SS`. Not an instant: the page prints the clock face
--      ("Updated 14:03") and never does arithmetic with it. Handing over an
--      instant would invite the browser to re-zone it, and a tablet with a wrong
--      clock would then relabel the whole page.
--
-- ## The clock, again
--
-- Every day boundary comes from `business_settings.time_zone`, exactly as the
-- intake series already does, and the zone is validated against
-- `pg_timezone_names` before `at time zone` can raise on it. "Today" is the shop's
-- today — never the server's UTC date, never the browser's.
--
-- ## Payload growth is bounded
--
-- The `limit 8` and `limit 5` live here, not in the page. The client is never sent
-- the whole board to slice, so the response has a fixed ceiling no matter how many
-- orders the shop takes.
--
-- ## Indexes
--
-- Neither is needed at today's volume (~100 board orders, ~1,400 till
-- transactions). They are added now because this is the landing page — the one
-- request every session makes before anything else — and the predicate below is
-- the one it will run most often. `if not exists` on both: a bare `create index`
-- colliding with an earlier name is the trap `20260921000000` exists to clean up.

create index if not exists orders_dashboard_due_idx
  on public.orders (branch_id, due_date)
  where archived_at is null
    and status in ('Pending', 'Designing', 'In Production', 'Ready for Pickup');

create index if not exists order_payments_created_idx
  on public.order_payments (created_at);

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
      case
        when o.due_date is null then 3
        when o.due_date < v_today then 0
        when o.due_date = v_today then 1
        else 2
      end as band
    from orders o
    left join paid p on p.order_id = o.id
    where o.branch_id = p_branch_id
      and o.archived_at is null
      and o.status not in ('Completed', 'Delivered')
  ),
  -- The worst five shelves. `is_low_stock` is the generated column, so this list
  -- and the `lowStock` count above cannot drift apart.
  low_items as (
    select i.id, i.name, i.stock, i.reorder_level
    from inventory_items i
    where i.branch_id = p_branch_id
      and i.is_low_stock = true
    order by (i.stock::numeric / nullif(i.reorder_level, 0)) asc nulls last, i.stock asc, i.name asc
    limit 5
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
        and is_low_stock = true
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
        where st.branch_id = p_branch_id
          and st.status = 'completed'
          and (st.created_at at time zone v_time_zone)::date = v_today
      ), 0)
      + coalesce((
        select sum(op.amount) from order_payments op
        join orders o on o.id = op.order_id
        where o.branch_id = p_branch_id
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
          'isCustom', w.is_custom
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
          'reorderLevel', li.reorder_level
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

revoke all on function public.get_orders_summary(uuid) from public, anon, authenticated;
grant execute on function public.get_orders_summary(uuid) to service_role;
