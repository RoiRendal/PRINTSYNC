-- Every low shelf, not the worst five — and out of stock always first.
--
-- ## The cap is gone
--
-- `lowStockItems` was capped at five so the payload had a ceiling. The Workspace's
-- stock card now renders the whole list inside a fixed-height, scrollable box, and
-- a card that scrolls makes the cap worse than useless: with six low shelves the
-- reader saw five and a "+1 more" that led to a list which could not distinguish
-- two shops' items. The array is bounded by the catalogue instead, which is a real
-- bound — a shop with two hundred empty shelves has a bigger problem than a long
-- payload.
--
-- `lowStock` (the count) and `lowStockItems` (the rows) are the same predicate over
-- the same table, so they agree by construction. The live probe asserts
-- `lowStockItems.length = lowStock` rather than trusting that sentence.
--
-- ## Out of stock leads, explicitly
--
-- `stock <= 0` already implied `stock <= reorder_level`, so an empty shelf was
-- always in this list. What was NOT guaranteed was where it landed: the sort was by
-- `stock / nullif(reorder_level, 0)`, and a reorder level of 0 makes that ratio
-- NULL, which sorts LAST. A shop that never fills in reorder levels would have put
-- its empty shelves at the bottom — of a list that is now the whole thing.
--
-- So `(stock <= 0) desc` leads the ORDER BY, in the CTE and in the aggregate that
-- rebuilds it. Two orderings, one rule, written twice because `jsonb_agg` has to be
-- told again.
--
-- ## Unchanged
--
-- Signature, `create or replace`, the branch predicate, and every other key. This
-- migration exists only to change one CTE and one ORDER BY.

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
  -- Every shelf at or below its reorder level, out-of-stock first.
  --
  -- No `limit` since 20261024000300: the card that draws this now scrolls, and a
  -- silent truncation is worse than a longer list. `lowStock` above is the same
  -- predicate over the same rows, so the two agree by construction — and a live
  -- probe asserts `lowStockItems.length = lowStock` rather than trusting it.
  low_items as (
    select i.id, i.name, i.stock, i.reorder_level, b.name as branch_name
    from inventory_items i
    join branches b on b.id = i.branch_id
    where (p_branch_id is null or i.branch_id = p_branch_id)
      and i.is_low_stock = true
    order by
      /*
       * Out of stock leads, and it is tested FIRST and explicitly.
       *
       * `stock <= 0` already implies `stock <= reorder_level`, so an empty shelf
       * was always IN this list — but its sort position was not guaranteed. With a
       * reorder level of 0 the ratio is `nullif`-null and sorts LAST, so a shop
       * that never sets reorder levels would have put its empty shelves at the
       * bottom of the list. The list is now unbounded, but "last" is still the
       * wrong place for the one state that cannot be sold at all.
       */
      (i.stock <= 0) desc,
      (i.stock::numeric / nullif(i.reorder_level, 0)) asc nulls last,
      i.stock asc,
      i.name asc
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
        order by (li.stock <= 0) desc, (li.stock::numeric / nullif(li.reorder_level, 0)) asc nulls last, li.stock asc, li.name asc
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
