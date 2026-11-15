alter table public.business_settings
  add column quantity_discount_tiers jsonb not null default '[{"minQuantity":6,"maxQuantity":10,"percent":5},{"minQuantity":11,"maxQuantity":20,"percent":8},{"minQuantity":21,"maxQuantity":50,"percent":10},{"minQuantity":51,"maxQuantity":100,"percent":15}]'::jsonb,
  add column buy_x_get_one_threshold integer not null default 12
    check (buy_x_get_one_threshold between 1 and 100000);

alter table public.business_settings
  add constraint business_settings_quantity_discount_tiers_is_array
  check (jsonb_typeof(quantity_discount_tiers) = 'array');
