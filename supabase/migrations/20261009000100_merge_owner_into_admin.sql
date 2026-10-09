-- Merge the `owner` role into `admin`. Two roles remain: `admin` and `staff`.
--
-- ## Why
--
-- `owner` was added by the two-branch rollout (`20261002000200_branches.sql`) so
-- that head office could read analytics across both shops. It was never given a
-- capability `admin` lacks — the owner role's permission set is the admin's,
-- granted by a `cross join` over the same `permissions` rows — so the two roles
-- have been identical in `role_permissions` since the day `owner` shipped. The
-- only thing that distinguished them was `profiles.can_view_all_branches`, which
-- is now what `admin` means.
--
-- It is also a deviation from the requirement the system is graded against.
-- §3.1 of the capstone document names exactly two: *"The system shall require
-- authorized login credentials for **admin and staff** users to prevent
-- unauthorized access to the system."* Collapsing the third role removes a
-- distinction the paper does not describe.
--
-- ## ⚠ ORDERING: this migration must be applied BEFORE the matching code change
--
-- The new code accepts only `'admin' | 'staff'` as a role name and refuses
-- anything else with `503 INVALID_ROLE_CONFIGURATION` (`services/authService.ts`,
-- and the same allow-list in `modules/users/users.service.ts`). A profile still
-- pointing at the `owner` role row would therefore be **unable to sign in** —
-- every request rejected at the auth context, not just the Users screen.
--
-- Running this first is safe in the other direction: the old code accepts
-- `'admin'`, so a database with no `owner` rows works for both builds. That is
-- the same rule `20260921000300` and `20261007000100` state, in reverse: a grant
-- the new code needs goes BEFORE it, a removal the new code assumes goes BEFORE
-- it too, because what breaks is the *data* the new code refuses to read.

-- ─── 1. Every owner becomes an admin, keeping the cross-branch read ──────────
--
-- `can_view_all_branches` is set explicitly rather than left alone. It is
-- already `true` for every owner (the column was derived from the role), but the
-- statement is written to be self-contained: if it ever ran against a project
-- where that derivation had been done by hand, the intent is still honoured.
update public.profiles
set role_id = (select id from public.roles where name = 'admin'),
    can_view_all_branches = true
where role_id = (select id from public.roles where name = 'owner');

-- ─── 2. Every admin now reads across branches ────────────────────────────────
--
-- This is the substance of the change: the head-office exception stops being a
-- separate grant and becomes part of what `admin` means. The column is kept
-- rather than dropped — it is what `requireHeadOffice` and
-- `resolveAnalyticsBranchFilter` read, and a single explicit column stays
-- queryable and auditable in a way a role comparison inside middleware is not.
--
-- It does NOT widen any write. Branch isolation on writes is enforced by
-- `getCallerBranch` and `assertRowBelongsToBranch`, neither of which consults
-- this column; `can_view_all_branches` widens analytics *reads* only.
update public.profiles
set can_view_all_branches = true
where role_id = (select id from public.roles where name = 'admin');

comment on column public.profiles.can_view_all_branches is
  'Read-across access for analytics, analytics only — never a cross-branch write. Since the owner role was merged into admin this is true for every admin and false for every staff account; the application keeps it in step with the role on every user write. Kept as a column so the grant stays explicit and queryable.';

-- ─── 3. Retire the role ──────────────────────────────────────────────────────
--
-- `role_permissions` rows cascade on delete. `profiles.role_id` has no
-- `on delete` clause, so it defaults to NO ACTION and this statement FAILS
-- LOUDLY if step 1 missed a profile — which is the behaviour we want: a silent
-- delete that orphaned an account would be far worse than an aborted migration.
delete from public.roles where name = 'owner';

-- ─── 4. The enum label stays, and that is deliberate ─────────────────────────
--
-- `public.app_role` keeps `'owner'` as a value. PostgreSQL has no
-- `ALTER TYPE … DROP VALUE`, and the only way to remove a label is to create a
-- replacement type, rewrite `roles.name` (which carries a UNIQUE constraint),
-- and drop the old one — a table rewrite to delete a string nothing will ever
-- match again.
--
-- So the label is inert rather than absent: no row may name it (step 3 deleted
-- the only one, and nothing recreates it), and both the API allow-list and the
-- frontend union reject it. Recreating the type is a separate, riskier change
-- and is not needed to satisfy "only staff and admin".
comment on type public.app_role is
  'The roles a PrintSync account may hold. `admin` and `staff` are the only values in use. The `owner` label is retained because PostgreSQL cannot remove an enum value; no row references it and the API rejects it.';
