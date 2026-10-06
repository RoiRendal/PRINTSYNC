-- A month the owner assigns to a design by hand.
--
-- DEPLOY ORDER: this ADDS a column that the new `listDesigns` select list names
-- explicitly, so it must run BEFORE the API that reads it — the opposite order
-- to `20261002000100_designs_drop_tags.sql`, which had to run AFTER its API.
-- Deploying the API first makes every design read fail, because the select names
-- a column that does not exist yet; that takes the whole Designs surface down.
--
-- Why a stored column and not a value derived from `created_at`: the owner asked
-- to categorise designs by month *in addition to* the created date the app
-- already shows. A month read off `created_at` would be the same fact stated
-- twice. This one is a judgement the owner makes — a Christmas design drawn in
-- March still belongs to December — so it is stored, and it is nullable because
-- most designs have no month.
--
-- 1..12 rather than a month name: it sorts and groups chronologically, and the
-- spelling is a display concern the frontend owns. NULL means "no month set", so
-- there is no 0 and no empty string to special-case as well.

alter table public.designs
  add column month smallint check (month is null or month between 1 and 12);

create index designs_month_idx on public.designs(month);
