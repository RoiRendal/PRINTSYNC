-- Page matching orders before aggregation so every offset has a result.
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

  with matching_orders as (
    select o.id, o.created_at
    from orders o
    where (p_branch_id is null or o.branch_id = p_branch_id)
      and o.archived_at is null
      and o.status <> 'Cancelled'
      and (p_status is null or o.status = p_status)
      and o.amount > coalesce((select sum(op.amount) from order_payments op where op.order_id = o.id), 0)
  ), page_orders as (
    select id, created_at
    from matching_orders
    order by created_at desc, id desc
    limit p_limit offset p_offset
  )
  select jsonb_build_object(
    'total', (select count(*) from matching_orders),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'branch_id', o.branch_id, 'customer', o.customer, 'customer_id', o.customer_id,
        'due_date', o.due_date, 'status', o.status, 'amount', o.amount, 'printing_cost', o.printing_cost,
        'vat_rate', o.vat_rate, 'cart_discount', o.cart_discount, 'notes', o.notes, 'is_custom', o.is_custom,
        'created_at', o.created_at, 'updated_at', o.updated_at
      ) order by p.created_at desc, p.id desc)
      from page_orders p
      join orders o on o.id = p.id
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function public.list_unpaid_orders(uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function public.list_unpaid_orders(uuid, integer, integer, text) to service_role;
