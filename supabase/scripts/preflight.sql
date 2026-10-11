-- =============================================================================
-- PRINTSYNC — Wave 0 pre-flight
-- =============================================================================
--
-- READ-ONLY. Every statement here is a SELECT. Nothing writes, alters or drops.
-- Safe to run against production at any time.
--
-- Run this in the Supabase SQL editor (or `supabase db execute --file`) BEFORE
-- `supabase db push` for Wave 1, and again before each later wave.
--
-- Each section returns a `verdict` column. "PASS" means go. Anything else means
-- stop and resolve — the section header says which wave it gates.
--
-- Why this exists: `supabase db push` applies migrations and does not roll them
-- back. One of the review's findings is that a migration in this set states
-- "LIVE STATE IS UNVERIFIED", and two migrations were edited in place after
-- shipping. Pushing new migrations onto a database whose shape has not been
-- confirmed is how a schema change half-applies.
--
-- Companion: docs/critical-fix-plan-2026-10-11.md
-- =============================================================================


-- ── 1. Is the database the one the migration set describes? ──────────────────
-- Gates every wave. Expect: 8 rows, every one NOT NULL.
-- If any branch_id is nullable, Wave 1's composite unique index is unsafe
-- (NULLs are distinct in a unique index, so duplicates would slip through).
select
  table_name,
  is_nullable,
  case when is_nullable = 'NO' then 'PASS' else 'FAIL — Wave 1 composite index unsafe' end as verdict
from information_schema.columns
where table_schema = 'public' and column_name = 'branch_id'
order by table_name;


-- ── 2. Branch count — what the blast radius actually is ──────────────────────
select code, name, id from public.branches order by code;


-- ── 3. The idempotency index (Wave 1) ────────────────────────────────────────
-- Expect exactly one row, a PARTIAL index on (idempotency_key) alone.
-- "ALREADY SCOPED" means Wave 1 has been pushed already.
select
  indexname,
  indexdef,
  case
    when indexdef like '%branch_id%'      then 'ALREADY SCOPED — Wave 1 looks done'
    when indexdef like '%idempotency_key%' then 'EXPECTED — global, Wave 1 replaces this'
    else 'UNEXPECTED — inspect before continuing'
  end as verdict
from pg_indexes
where schemaname = 'public'
  and tablename = 'sales_transactions'
  and indexname like '%idempotency%';


-- ── 4. Wave 1 collision pre-flight — MUST return zero rows ───────────────────
-- Any row here is a key already used by two different branches. The composite
-- index cannot be built until each one is resolved by hand.
select
  idempotency_key,
  count(distinct branch_id) as branches,
  count(*)                  as rows,
  'FAIL — resolve before Wave 1' as verdict
from public.sales_transactions
where idempotency_key is not null
group by idempotency_key
having count(distinct branch_id) > 1;


-- ── 5. Stale function overloads — the arity trap ─────────────────────────────
-- MUST return zero rows. `create or replace function` with a changed parameter
-- list creates a SECOND overload rather than replacing; the old one stays live
-- and keeps being called. Wave 3 adds a parameter to three functions, so this
-- is the check that catches a botched drop.
select
  p.proname,
  count(*) as arities,
  'FAIL — stale overload present' as verdict
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
group by p.proname
having count(*) > 1
order by p.proname;


-- ── 6. Which functions take a branch (Wave 3 baseline) ───────────────────────
-- Expect 5 with "has branch". The three that must gain one in Wave 3 are
-- adjust_inventory_stock, void_transaction and delete_order_with_items.
select
  p.proname,
  pg_get_function_identity_arguments(p.oid) as args,
  case when pg_get_function_arguments(p.oid) like '%p_branch_id%'
       then 'has branch' else 'no branch' end as branch_scoped
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
order by branch_scoped desc, p.proname;


-- ── 7. Wave 3 collision pre-flight — MUST return zero rows ───────────────────
-- A SKU used by two branches. The per-branch unique constraint cannot be built
-- until each is resolved.
select
  sku,
  count(distinct branch_id) as branches,
  count(*)                  as rows,
  'FAIL — resolve before Wave 3' as verdict
from public.inventory_items
group by sku
having count(distinct branch_id) > 1;


-- ── 8. Did the two edited migrations actually land? ──────────────────────────
-- 20260910001000_orders.sql and 20260910002100_order_due_date.sql were edited
-- in place twelve days after their timestamp prefixes. Both originally created
-- an index named `orders_customer_idx` — which is why the set stopped being
-- replayable and 20260921000000 had to repair it.
--
-- Expect: stale = 0, fts = 1, customer_id = 1.
-- A live `orders_customer_idx` means production is running the ORIGINAL bodies
-- and has diverged from the migration set. Resolve that before any push.
select
  (select count(*) from pg_indexes where schemaname='public' and indexname='orders_customer_idx')    as stale_orders_customer_idx,
  (select count(*) from pg_indexes where schemaname='public' and indexname='orders_customer_fts_idx') as fts_idx,
  (select count(*) from pg_indexes where schemaname='public' and indexname='orders_customer_id_idx')  as customer_id_idx,
  case
    when (select count(*) from pg_indexes where schemaname='public' and indexname='orders_customer_idx') = 0
     and (select count(*) from pg_indexes where schemaname='public' and indexname='orders_customer_fts_idx') = 1
     and (select count(*) from pg_indexes where schemaname='public' and indexname='orders_customer_id_idx') = 1
    then 'PASS — corrected bodies are live'
    else 'FAIL — live has diverged from the migration set'
  end as verdict;


-- ── 9. audit_logs baseline (Wave 4) ──────────────────────────────────────────
-- Expect NO branch_id column yet. Wave 4 adds it, nullable, and backfills only
-- where the branch is unambiguous. Anything not derivable stays NULL and the
-- UI must render that as "unknown" — never as a guess.
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'audit_logs'
order by ordinal_position;


-- ── 10. RLS baseline (Wave 5) ────────────────────────────────────────────────
-- Expect 21 tables with RLS on and none without.
select
  count(*) filter (where rowsecurity)     as rls_enabled,
  count(*) filter (where not rowsecurity) as rls_disabled,
  case when count(*) filter (where not rowsecurity) = 0
       then 'PASS' else 'FAIL — see Wave 5' end as verdict
from pg_tables
where schemaname = 'public';


-- ── 11. The over-broad policies Wave 5 replaces ──────────────────────────────
-- Expect 19. These are `using (true)` — dead on the API path (the backend uses
-- the service-role key) but live and cross-branch for any browser client.
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public' and qual = 'true'
order by tablename, policyname;


-- ── 12. Row counts — what each wave is about to touch ────────────────────────
select 'audit_logs'         as table_name, count(*) as rows from public.audit_logs
union all select 'inventory_items',    count(*) from public.inventory_items
union all select 'orders',             count(*) from public.orders
union all select 'sales_transactions', count(*) from public.sales_transactions
order by table_name;
