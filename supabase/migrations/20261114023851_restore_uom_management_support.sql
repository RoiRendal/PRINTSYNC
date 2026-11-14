-- Restore the UOM catalogue write behaviors required by inventory management.
-- This is a forward-compatible replacement for the local-only
-- uom_management_actions migration; it deliberately has no enabled-state logic.
grant delete on public.uoms to service_role;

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

drop trigger if exists uoms_set_updated_at on public.uoms;
create trigger uoms_set_updated_at
  before update on public.uoms
  for each row execute function public.set_updated_at();

drop trigger if exists uoms_sync_inventory_item_name on public.uoms;
create trigger uoms_sync_inventory_item_name
  after update of name on public.uoms
  for each row execute function public.sync_inventory_item_uom_name();
