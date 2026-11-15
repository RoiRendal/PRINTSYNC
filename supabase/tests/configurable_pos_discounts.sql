-- Run only against a disposable database with all migrations applied.
-- The settings writes below are rolled back and never touch production.
begin;
set local role service_role;

do $$
declare
  selected_branch_id uuid := (select business_settings.branch_id from public.business_settings order by business_settings.branch_id limit 1);
  tiers jsonb := '[{"minQuantity":3,"maxQuantity":7,"percent":6.5}]'::jsonb;
  stored_tiers jsonb;
  stored_threshold integer;
  rejected boolean := false;
begin
  if selected_branch_id is null then raise exception 'No business settings row is available for the acceptance check'; end if;

  if exists (
    select 1 from public.business_settings
    where buy_x_get_one_threshold <> 12 or jsonb_array_length(quantity_discount_tiers) <> 4
  ) then
    raise exception 'Existing settings rows did not receive the expected default offers';
  end if;

  update public.business_settings
  set quantity_discount_tiers = tiers,
      buy_x_get_one_threshold = 6
  where business_settings.branch_id = selected_branch_id;

  select quantity_discount_tiers, buy_x_get_one_threshold
  into stored_tiers, stored_threshold
  from public.business_settings
  where business_settings.branch_id = selected_branch_id;

  if stored_tiers <> tiers or stored_threshold <> 6 then
    raise exception 'Editable discount offers did not persist';
  end if;

  begin
    update public.business_settings set buy_x_get_one_threshold = 0 where business_settings.branch_id = selected_branch_id;
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then raise exception 'An invalid Buy X threshold was accepted'; end if;

  raise notice 'PASS: default offers backfilled, custom ranges and threshold persisted, invalid threshold rejected';
end $$;

rollback;
