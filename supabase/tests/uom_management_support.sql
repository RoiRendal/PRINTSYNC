-- Verify live UOM management behavior without retaining test rows.
begin;
set local role service_role;

do $$
declare
  branch_id uuid := (select id from public.branches where code = 'BAL');
  category_id uuid := (select id from public.inventory_categories where normalized_name = 'supplies' limit 1);
  unit_id uuid;
  item_id uuid;
  displayed_uom text;
  rejected boolean := false;
begin
  if not has_table_privilege('service_role', 'public.uoms', 'DELETE') then
    raise exception 'service_role cannot delete UOMs';
  end if;

  insert into public.uoms (name) values ('U' || substr(gen_random_uuid()::text, 1, 8))
  returning id into unit_id;
  insert into public.inventory_items (sku, name, category, stock, uom, uom_id, category_id, branch_id)
  values ('UOM-ACCEPT-' || gen_random_uuid()::text, 'UOM rename acceptance', 'Supplies', 1,
          (select name from public.uoms where id = unit_id), unit_id, category_id, branch_id)
  returning id into item_id;

  update public.uoms set name = 'R' || substr(gen_random_uuid()::text, 1, 8) where id = unit_id;
  select uom into displayed_uom from public.inventory_items where id = item_id;
  if displayed_uom <> (select name from public.uoms where id = unit_id) then
    raise exception 'UOM rename did not update linked inventory display text';
  end if;

  begin
    delete from public.uoms where id = unit_id;
  exception when foreign_key_violation then
    rejected := true;
  end;
  if not rejected then raise exception 'UOM in use was deleted'; end if;

  raise notice 'PASS: UOM rename synced to linked inventory; delete privilege granted; in-use UOM remains protected by its foreign key';
end $$;

rollback;
