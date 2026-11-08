-- UOMs no longer have an enabled/disabled lifecycle. Keep inventory writes
-- linked by stable id and canonical text, without status-based rejection.
create or replace function public.validate_inventory_item_uom()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  matched_id uuid;
  matched_name text;
begin
  select unit.id, unit.name
    into matched_id, matched_name
  from public.uoms as unit
  where unit.normalized_name = lower(btrim(new.uom))
  for share;

  if not found then
    raise exception 'Unknown unit of measure: %', new.uom
      using errcode = '23503';
  end if;

  new.uom := matched_name;
  new.uom_id := matched_id;
  return new;
end;
$$;

alter table public.uoms drop column enabled;
