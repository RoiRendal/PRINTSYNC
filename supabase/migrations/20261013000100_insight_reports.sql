-- Give the insight history a database (the localStorage upgrade).
--
-- ## What was wrong
--
-- PR #141 kept each section's generated insight reports in `localStorage`, one
-- key per feature. That made the history a property of one browser: the shop PC
-- and a phone saw different histories, "Clear Insights" in one tab left the
-- other's rows in place, and nothing about the record was visible to the app
-- itself — there was no table behind "what did the insight say last week",
-- only whatever that one browser happened to have kept.
--
-- The Boss asked for the database: one history per branch, readable through the
-- application, and a real page behind "View History".
--
-- ## Why `branch_id` is NULLABLE, and stays nullable
--
-- The same doctrine as `audit_logs.branch_id` (Wave 4/D4, confirmed with
-- Grantly 2026-10-11): a row that cannot be attributed to a shop keeps a null
-- rather than a guess.
--
-- The reachable case is head office. The analytics area defaults to the
-- COMBINED view — every branch together — and a report generated there is an
-- interpretation of combined figures. Forcing a branch onto it would invent an
-- attribution the figures do not have; `not null` would force exactly that
-- guess to satisfy itself. A branch-scoped reader is filtered to their own
-- branch and never sees the combined rows; head office sees everything,
-- including the null ones, because their query carries no branch predicate at
-- all (the audit rule — filtering `in (<known ids>)` would silently drop the
-- combined rows, which is a second way of hiding the gap after the first).
--
-- ## Why `report` carries a CHECK constraint
--
-- The backend validates the model's answer before storing it
-- (`insight.service.ts` → `parseReport`), so every row written through the API
-- is well-formed. The constraint is the backstop for the path that does not go
-- through the API — a hand edit in the Supabase dashboard, a future import —
-- and it states the contract in the schema rather than only in TypeScript.
--
-- ## What is deliberately absent
--
-- No `updated_at` and no update grant: a stored report is a record of what was
-- generated at a moment. Nothing edits one; "Clear Insights" deletes. The
-- write set is therefore `insert` and `delete`, and RLS keeps both
-- service-role-only — there are no insert/update/delete policies, so those
-- are default-deny for `authenticated`, exactly like every other table here.
create table public.insight_reports (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid references public.branches(id) on delete restrict,
  feature text not null check (feature in ('sales', 'trend', 'forecast')),
  report jsonb not null check (
    jsonb_typeof(report) = 'object'
    and jsonb_typeof(report -> 'overview') = 'string'
    and jsonb_typeof(report -> 'keyFindings') = 'array'
    and jsonb_array_length(report -> 'keyFindings') = 3
    and jsonb_typeof(report -> 'riskWatchout') = 'string'
    and jsonb_typeof(report -> 'recommendedAction') = 'string'
    and jsonb_typeof(report -> 'confidence') = 'number'
  ),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- The list query's exact shape: one feature, one branch scope, newest first.
create index insight_reports_branch_feature_created_at_idx
  on public.insight_reports (branch_id, feature, created_at desc);

alter table public.insight_reports enable row level security;

-- The Wave 5 predicate, verbatim: head office reads every branch, everyone else
-- reads only their own. The service talks to Postgres with the service-role
-- key, which bypasses RLS entirely — this policy is the defence in depth for
-- any other client that ever reaches these rows, not the app's access check.
create policy "authenticated users can read insight reports"
on public.insight_reports for select
to authenticated
using (
  exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and (p.can_view_all_branches or p.branch_id = insight_reports.branch_id)
  )
);

grant select on public.insight_reports to authenticated;
grant select, insert, update, delete on public.insight_reports to service_role;
