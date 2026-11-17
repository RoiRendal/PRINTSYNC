-- Customer creation date is not part of the supported customer record.
-- Keep updated_at for the existing update trigger and mutation lifecycle.
alter table public.customers
  drop column if exists created_at;
