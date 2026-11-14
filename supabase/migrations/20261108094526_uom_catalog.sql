-- Shared unit catalogue for inventory items. Keep inventory_items.uom as text
-- for compatibility with existing readers and receipts, while enforcing that
-- new values come from this global list.
create table public.uoms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  normalized_name text generated always as (lower(btrim(name))) stored,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uoms_name_not_blank check (length(btrim(name)) between 1 and 32),
  constraint uoms_normalized_name_unique unique (normalized_name)
);

insert into public.uoms (name) values
  ('pc'), ('box'), ('ream'), ('sheet'), ('set'), ('pair'), ('meter'), ('Nos')
on conflict (normalized_name) do nothing;

-- Preserve any free-text values already assigned to items before installing
-- the write guard below.
insert into public.uoms (name)
select distinct btrim(uom) from public.inventory_items
where length(btrim(uom)) between 1 and 32
on conflict (normalized_name) do nothing;

alter table public.uoms enable row level security;
create policy "authenticated users can read UOMs"
  on public.uoms for select to authenticated using (true);
grant select on public.uoms to authenticated;
grant select, insert, update on public.uoms to service_role;

create or replace function public.validate_inventory_item_uom()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.uoms
    where normalized_name = lower(btrim(new.uom)) and enabled
  ) then
    raise exception 'Unknown or disabled unit of measure: %', new.uom
      using errcode = '23503';
  end if;
  new.uom := (select name from public.uoms where normalized_name = lower(btrim(new.uom)));
  return new;
end;
$$;

create trigger inventory_items_validate_uom
  before insert or update of uom on public.inventory_items
  for each row execute function public.validate_inventory_item_uom();
