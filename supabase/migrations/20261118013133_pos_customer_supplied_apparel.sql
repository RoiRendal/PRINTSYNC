-- Preserve whether a custom-order garment belongs to the customer. Existing
-- order lines are shop supplied unless explicitly marked otherwise.
alter table public.order_items
  add column if not exists customer_supplied boolean not null default false;

-- Existing order RPCs insert order_items without naming the new column. Infer
-- the marker from an explicit line prefix, then enforce the print-only invariant
-- at the database boundary as well as in the API.
create or replace function public.mark_customer_supplied_apparel()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.customer_supplied := coalesce(new.name like 'Customer supplied: %', false);
  if new.customer_supplied and (
    new.inventory_item_id is not null or new.unit_price <> 0 or new.line_discount <> 0
    or new.print_type is null or new.printing_cost <= 0
  ) then
    raise exception 'Customer-supplied apparel must have zero garment price and discount, no inventory item, and a positive printing charge';
  end if;
  return new;
end;
$$;

drop trigger if exists order_items_mark_customer_supplied on public.order_items;
create trigger order_items_mark_customer_supplied
before insert or update of name, inventory_item_id, unit_price, line_discount, print_type, printing_cost
on public.order_items
for each row execute function public.mark_customer_supplied_apparel();
