-- Analytics revenue counts the money the shop has actually received —
-- walk-in receipts AND custom-job payments.
--
-- Found 2026-10-20: a ₱862.40 custom order with a ₱200 payment recorded left
-- the analytics page's revenue figure untouched (₱1,309,658 before and
-- after). The summary has aggregated `sales_transactions` since it was
-- written, and custom-job payments have never been in the picture — they
-- live in `order_payments`, a table no analytics read has ever touched.
--
-- ## Why this cannot double count
--
-- A `sales_transactions` row is written only by the checkout RPC; an order
-- never creates one (a job's lifecycle is its own table, its own states, its
-- own payment history). The `payments` table decomposes a receipt by method
-- — its 'Custom Order' method is a label on a walk-in sale whose amount is
-- already inside that sale's `total`. So the money on a custom job is not
-- counted anywhere else: adding it here adds it once.
--
-- ## Cash received, not value booked — the rule retail already follows
--
-- `sales_transactions.total` is money taken at the till, so `revenue` has
-- always meant "received in this range". Custom jobs are paid in part over
-- time, so the same rule reads `order_payments.amount` at the payment's own
-- `created_at` — the day the shop received it, not the day the job was
-- booked. A ₱200 payment moves revenue by ₱200 on the day it was recorded,
-- exactly as a ₱200 walk-in sale does.
--
-- No void machinery is needed on the payment side: deleting a payment
-- removes its row (the audit log keeps the fact), so a plain sum
-- self-corrects — the same reason the orders ledger keeps no stored paid
-- total.
--
-- ## Scope and signature
--
-- Same three parameters as the current definition (the newest is
-- 20261002000600): `p_branch_id` still means "all branches" when null.
-- Each affected aggregate is widened in place, and `create or replace` with
-- an unchanged parameter list leaves no overload behind.
--
-- Branch scoping for payments rides the parent order: `order_payments` has
-- no `branch_id` of its own, so the predicate is `o.branch_id = p_branch_id`
-- through the join — the pattern `get_orders_summary`'s `paid` CTE already
-- uses. Payments on archived jobs still count: the money was received, and
-- the retail side likewise counts archived receipts (no `archived_at`
-- predicate anywhere in this function).
--
-- `transactionCount` counts payment events alongside checkouts so the
-- service's `averageTransactionValue` (revenue ÷ transactionCount) keeps its
-- meaning — the average money received per money event. `orderCount`,
-- `ordersByStatus`, `topItems` and `inventoryAlerts` are unchanged: the
-- first two count jobs taken, the last two are walk-in item facts.

drop function if exists public.get_analytics_summary(timestamptz, timestamptz, uuid);

create or replace function public.get_analytics_summary(
  p_from timestamptz,
  p_to timestamptz,
  -- Null means "all branches" — the head-office combined view.
  p_branch_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if p_from is null or p_to is null then
    raise exception 'An analytics range requires both a from and a to instant';
  end if;

  select jsonb_build_object(
    'revenue', coalesce((
      select sum(total) from sales_transactions
      where status = 'completed'
        and created_at >= p_from and created_at <= p_to
        and (p_branch_id is null or branch_id = p_branch_id)
    ), 0) + coalesce((
      select sum(op.amount) from order_payments op
      join orders o on o.id = op.order_id
      where op.created_at >= p_from and op.created_at <= p_to
        and (p_branch_id is null or o.branch_id = p_branch_id)
    ), 0),
    'transactionCount', coalesce((
      select count(*) from sales_transactions
      where status = 'completed'
        and created_at >= p_from and created_at <= p_to
        and (p_branch_id is null or branch_id = p_branch_id)
    ), 0) + coalesce((
      select count(*) from order_payments op
      join orders o on o.id = op.order_id
      where op.created_at >= p_from and op.created_at <= p_to
        and (p_branch_id is null or o.branch_id = p_branch_id)
    ), 0),
    'orderCount', coalesce((
      select count(*) from orders
      where created_at >= p_from and created_at <= p_to
        and (p_branch_id is null or branch_id = p_branch_id)
    ), 0),
    /*
     * `at time zone` rather than `to_char(created_at, ...)`.
     *
     * The old expression bucketed on the *UTC* calendar day, which for a UTC+8
     * shop split one business morning across two points (see
     * `backend/src/shared/shopClock.ts`). The API already widens the range to whole
     * local days before calling; the day key has to be local too, or the series
     * and the range disagree about where "today" starts.
     *
     * The zone is read from the branch being reported on. For the combined view
     * (`p_branch_id is null`) there is no single branch to ask, so `business_settings`'
     * oldest row is used — Balayan's — matching the branch-less path in
     * `getShopTimeZone`. Two branches in different zones would each report their own
     * local days; both of ours are `Asia/Manila`, so the combined key is unambiguous.
     *
     * Both money sources union here, one row per received amount, so a day's
     * figures are the sum of its walk-in takings and its custom-job payments —
     * and the day's transaction count is the number of money events, matching
     * the top-level `transactionCount`.
     */
    'salesByDay', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', day,
        'revenue', revenue,
        'transactions', transactions
      ) order by day)
      from (
        select
          day,
          sum(revenue) as revenue,
          sum(transactions) as transactions
        from (
          select
            to_char(created_at at time zone (
              select time_zone from business_settings
              where p_branch_id is null or branch_id = p_branch_id
              order by created_at asc
              limit 1
            ), 'YYYY-MM-DD') as day,
            total as revenue,
            1 as transactions
          from sales_transactions
          where status = 'completed'
            and created_at >= p_from and created_at <= p_to
            and (p_branch_id is null or branch_id = p_branch_id)
          union all
          select
            to_char(op.created_at at time zone (
              select time_zone from business_settings
              where p_branch_id is null or branch_id = p_branch_id
              order by created_at asc
              limit 1
            ), 'YYYY-MM-DD') as day,
            op.amount as revenue,
            1 as transactions
          from order_payments op
          join orders o on o.id = op.order_id
          where op.created_at >= p_from and op.created_at <= p_to
            and (p_branch_id is null or o.branch_id = p_branch_id)
        ) daily
        group by day
      ) daily_totals
    ), '[]'::jsonb),
    'ordersByStatus', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', status,
        'count', order_count
      ) order by status)
      from (
        select
          status,
          count(*) as order_count
        from orders
        where created_at >= p_from and created_at <= p_to
          and (p_branch_id is null or branch_id = p_branch_id)
        group by status
      ) by_status
    ), '[]'::jsonb),
    /*
     * `topItems` joins items to their parent transaction, so the branch predicate
     * lives on the *transaction* — `sales_transaction_items` deliberately has no
     * `branch_id` of its own (20261002000300_branch_scoping.sql). Scoping on the
     * joined parent is the same rule the API's list queries use.
     *
     * Walk-in items only, deliberately: custom jobs' line items live in
     * `order_items`, and folding them in would mix two price bases (till prices
     * vs quoted job prices) into one ranking. That is a product decision, not a
     * bug fix, so it stays out of this migration.
     */
    'topItems', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', name,
        'quantity', quantity,
        'revenue', revenue
      ) order by revenue desc)
      from (
        select
          sti.name as name,
          sum(sti.quantity) as quantity,
          sum(sti.quantity * sti.unit_price) as revenue
        from sales_transaction_items sti
        inner join sales_transactions st on st.id = sti.transaction_id
        where st.status = 'completed'
          and st.created_at >= p_from
          and st.created_at <= p_to
          and (p_branch_id is null or st.branch_id = p_branch_id)
        group by sti.name
        order by sum(sti.quantity * sti.unit_price) desc
        limit 10
      ) ranked
    ), '[]'::jsonb),
    'inventoryAlerts', coalesce((
      select count(*) from inventory_items
      where stock <= reorder_level
        and (p_branch_id is null or branch_id = p_branch_id)
    ), 0)
  ) into result;

  return result;
end;
$$;

revoke all on function public.get_analytics_summary(timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.get_analytics_summary(timestamptz, timestamptz, uuid) to service_role;
