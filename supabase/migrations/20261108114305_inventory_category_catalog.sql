-- Give inventory categories a shared catalogue and stable identity while
-- retaining inventory_items.category as the canonical display value used by
-- existing API clients, POS, and exports.
create table public.inventory_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  normalized_name text generated always as (lower(btrim(name))) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_categories_name_not_blank check (length(btrim(name)) between 1 and 64),
  constraint inventory_categories_normalized_name_unique unique (normalized_name)
);

-- Preserve the inventory form's existing category suggestions, including
-- categories that have not been used by an item yet.
insert into public.inventory_categories (name) values
  ('Apparel'), ('Outerwear'), ('Accessories'), ('Consumables'),
  ('Supplies'), ('Equipment'), ('Packaging'), ('Tarpaulin'),
  ('Large Format'), ('Stickers & Decals'), ('Photo & Paper'),
  ('Cards & Stationery'), ('Toner & Ink'), ('Giveaways'), ('Finishing')
on conflict (normalized_name) do nothing;

insert into public.inventory_categories (name)
select distinct btrim(category)
from public.inventory_items
where length(btrim(category)) between 1 and 64
on conflict (normalized_name) do nothing;

-- Give any legacy rows with an empty category an explicit catalogue value so
-- every inventory row can participate in the new reference safely.
do $$
begin
  if exists (select 1 from public.inventory_items where length(btrim(category)) = 0) then
    insert into public.inventory_categories (name) values ('Uncategorized')
    on conflict (normalized_name) do nothing;
    update public.inventory_items set category = 'Uncategorized'
    where length(btrim(category)) = 0;
  end if;
end;
$$;

alter table public.inventory_items add column category_id uuid;

update public.inventory_items as item
set category = category_catalog.name,
    category_id = category_catalog.id
from public.inventory_categories as category_catalog
where category_catalog.normalized_name = lower(btrim(item.category));

do $$
begin
  if exists (select 1 from public.inventory_items where category_id is null) then
    raise exception 'Some inventory items could not be linked to an inventory category.';
  end if;
end;
$$;

alter table public.inventory_items alter column category_id set not null;
alter table public.inventory_items
  add constraint inventory_items_category_id_fkey
  foreign key (category_id) references public.inventory_categories(id) on delete restrict;
create index inventory_items_category_id_idx on public.inventory_items(category_id);

alter table public.inventory_categories enable row level security;
create policy "authenticated users can read inventory categories"
  on public.inventory_categories for select to authenticated using (true);
grant select on public.inventory_categories to authenticated;
grant select, insert, update, delete on public.inventory_categories to service_role;

create trigger inventory_categories_set_updated_at
  before update on public.inventory_categories
  for each row execute function public.set_updated_at();

create or replace function public.validate_inventory_item_category()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  matched_id uuid;
  matched_name text;
begin
  select category_catalog.id, category_catalog.name
    into matched_id, matched_name
  from public.inventory_categories as category_catalog
  where category_catalog.normalized_name = lower(btrim(new.category))
  for share;

  if not found then
    raise exception 'Unknown inventory category: %', new.category
      using errcode = '23503';
  end if;

  new.category := matched_name;
  new.category_id := matched_id;
  return new;
end;
$$;

create trigger inventory_items_validate_category
  before insert or update of category, category_id on public.inventory_items
  for each row execute function public.validate_inventory_item_category();

create or replace function public.sync_inventory_item_category_name()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.name is distinct from old.name then
    update public.inventory_items
    set category = new.name
    where category_id = new.id and category is distinct from new.name;
  end if;
  return new;
end;
$$;

create trigger inventory_categories_sync_inventory_item_name
  after update of name on public.inventory_categories
  for each row execute function public.sync_inventory_item_category_name();
