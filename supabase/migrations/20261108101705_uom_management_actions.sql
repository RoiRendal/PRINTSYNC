-- Keep the existing text column as the public inventory/display value, while
-- adding a real reference for reliable renames, disabling and delete guards.
alter table public.inventory_items add column uom_id uuid;

update public.inventory_items as item
set uom_id = unit.id
from public.uoms as unit
where unit.normalized_name = lower(btrim(item.uom));

do $$
begin
  if exists (select 1 from public.inventory_items where uom_id is null) then
    raise exception 'Some inventory items could not be linked to a unit of measure.';
  end if;
end;
$$;

alter table public.inventory_items alter column uom_id set not null;
alter table public.inventory_items
  add constraint inventory_items_uom_id_fkey
  foreign key (uom_id) references public.uoms(id) on delete restrict;
create index inventory_items_uom_id_idx on public.inventory_items(uom_id);
grant delete on public.uoms to service_role;

create trigger uoms_set_updated_at
  before update on public.uoms
  for each row execute function public.set_updated_at();

-- Resolve the text value to its stable catalogue row on every write. SHARE
-- coordinates with catalogue rename/disable/delete while allowing concurrent
-- inventory writes that use the same unit.
create or replace function public.validate_inventory_item_uom()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  matched_id uuid;
  matched_name text;
  matched_enabled boolean;
begin
  select unit.id, unit.name, unit.enabled
    into matched_id, matched_name, matched_enabled
  from public.uoms as unit
  where unit.normalized_name = lower(btrim(new.uom))
  for share;

  if not found then
    raise exception 'Unknown unit of measure: %', new.uom
      using errcode = '23503';
  end if;

  if not matched_enabled and (tg_op = 'INSERT' or old.uom_id is distinct from matched_id) then
    raise exception 'Disabled units of measure cannot be assigned to inventory items: %', new.uom
      using errcode = '23503';
  end if;

  new.uom := matched_name;
  new.uom_id := matched_id;
  return new;
end;
$$;

drop trigger if exists inventory_items_validate_uom on public.inventory_items;
create trigger inventory_items_validate_uom
  before insert or update of uom, uom_id on public.inventory_items
  for each row execute function public.validate_inventory_item_uom();

-- Existing stock items retain the renamed display value. Their stable FK means
-- this remains valid even if the UOM is disabled before or after it is renamed.
create or replace function public.sync_inventory_item_uom_name()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.name is distinct from old.name then
    update public.inventory_items
    set uom = new.name
    where uom_id = new.id and uom is distinct from new.name;
  end if;
  return new;
end;
$$;

create trigger uoms_sync_inventory_item_name
  after update of name on public.uoms
  for each row execute function public.sync_inventory_item_uom_name();
