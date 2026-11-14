-- Repair an environment where the UOM catalog migration was recorded but the
-- inventory_items.uom_id column is absent. Existing text UOM values are mapped
-- to the canonical catalog rows before the reference becomes mandatory.
alter table public.inventory_items
  add column if not exists uom_id uuid;

update public.inventory_items as item
set uom_id = unit.id
from public.uoms as unit
where item.uom_id is null
  and unit.normalized_name = lower(btrim(item.uom));

do $$
begin
  if exists (select 1 from public.inventory_items where uom_id is null) then
    raise exception 'Some inventory items could not be linked to a unit of measure.';
  end if;
end;
$$;

alter table public.inventory_items alter column uom_id set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.inventory_items'::regclass
      and conname = 'inventory_items_uom_id_fkey'
  ) then
    alter table public.inventory_items
      add constraint inventory_items_uom_id_fkey
      foreign key (uom_id) references public.uoms(id) on delete restrict;
  end if;
end;
$$;

create index if not exists inventory_items_uom_id_repair_idx
  on public.inventory_items(uom_id);
