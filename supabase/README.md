# Supabase Database

Migrations for the PRINTSYNC database live in `supabase/migrations`.

## Local stack — for development and the integration suite

`supabase start` runs the whole stack in Docker on this machine: Postgres, Auth,
Storage, PostgREST and Studio. It is disposable, it cannot be confused with the
project in production, and it is what the integration suite is meant to run
against.

```text
supabase start            # first run pulls images; later runs are quick
supabase db reset         # applies every migration, then supabase/seed.sql
supabase status -o env    # the URL and keys, in a copy-pasteable form
```

The migrations create everything a working database needs — both branches, the
business settings, roles and permissions, and both Storage buckets. What they do
not create is an application user, so provision one:

```text
cd backend
DOTENV_CONFIG_PATH=.env.test PROVISION_EMAIL=admin@printsync.local \
  PROVISION_PASSWORD='<at least 8 characters>' PROVISION_NAME='Local Admin' \
  PROVISION_PHONE='09171234567' PROVISION_POSITION='System Administrator' \
  PROVISION_ROLE=admin PROVISION_BRANCH=BAL npm run provision:user
```

`backend/.env.test` holds the local URL and secret key; it is gitignored, and its
values come from `supabase status -o env`. Note that `src/config/env.ts` reads
`.env` with `override: true`, so a shell variable **cannot** override that file —
`DOTENV_CONFIG_PATH` is the supported way to select a different one:

```text
cd backend && DOTENV_CONFIG_PATH=.env.test npm run dev
```

Then the acceptance suite, with writes enabled because the target is a throwaway:

```text
cd backend
PRINTSYNC_TEST_BASE_URL=http://127.0.0.1:4000/api/v1 \
PRINTSYNC_TEST_EMAIL=admin@printsync.local \
PRINTSYNC_TEST_PASSWORD='<the password above>' \
PRINTSYNC_TEST_ALLOW_WRITES=true \
PRINTSYNC_TEST_REQUIRE_AUTH_TESTS=true \
npm run test:integration
```

Two things to know before a repeat run:

- **The login limiter allows 10 attempts per 15 minutes** and lives in the API's
  memory, so a run that exhausts it keeps failing until the window expires — or
  until the API restarts, which clears it.
- **A clean run still leaves traces.** Voided transactions stay in the ledger (four,
  after the current suite) and audit rows are append-only (105, after the current
  suite). That is by design, and it is precisely why the suite must never run
  against production — see `backend/tests/integration/target.ts`.

## Before you push — read this first

`supabase db push` **applies migrations and does not roll them back.** There is no down-migration in
this project and no `supabase db undo`. Two consequences:

1. **Take a snapshot first.** On a plan without PITR, dump the schema before every push:
   ```text
   pg_dump "$DATABASE_URL" --schema=public --no-owner --no-acl -Fc -f printsync-pre-<wave>.dump
   ```
   Keep the dump outside the repository.

2. **Confirm the live database matches the migration set.** Run
   `supabase/scripts/preflight.sql` in the SQL editor before each push. It is read-only and every
   section returns a `verdict` column — anything other than `PASS` means stop and resolve.

Two things make step 2 necessary rather than optional:

- **Supabase tracks applied migrations by filename, not by content.** Editing a migration after it
  has been applied means already-applied environments never receive the correction. That happened
  here: `20260910001000_orders.sql` and `20260910002100_order_due_date.sql` were both edited in
  place twelve days after their timestamps, and one migration in the set states outright
  `LIVE STATE IS UNVERIFIED`. Section 8 of the pre-flight checks whether the corrected bodies
  actually reached production.
- **Stale function overloads.** Postgres overloads on name *and* argument types, so
  `create or replace function` with a changed parameter list creates a second overload instead of
  replacing — the old one stays callable forever unless it is explicitly dropped. Section 5 of the
  pre-flight reports any function with more than one live arity.

## Replay gate

```text
node supabase/scripts/replay-migrations.mjs            # static scan
node supabase/scripts/replay-migrations.mjs --strict    # exit non-zero on ERROR
node supabase/scripts/replay-migrations.mjs --apply <scratch-url>   # real replay, needs psql
```

This file had gone missing from the repository while `20260921000700_index_foreign_keys.sql` was
still citing it as the authority for its own correctness. It is restored, and it now reports two
severities deliberately:

- **ERROR** — a from-empty replay breaks, or a stale overload survives: a duplicate object name with
  an unguarded site, or a new function arity introduced without dropping the one it replaces.
- **NOTE** — unguarded DDL such as `create table` without `if not exists`. Not a hazard for a single
  forward pass (`supabase db push` runs each file once); it only breaks on a re-run. Excluded from
  `--strict`.

The split matters: an earlier version of this gate reported 96 findings against a set that replays
cleanly, 85 of them noise. A gate that cries wolf gets ignored.

**Current baseline: 0 ERRORs, 93 NOTEs.** `--strict` exits 0, and it now runs in CI as
the `migrations` job — so a set that cannot replay from empty fails a pull request
rather than being discovered at push time.

**Correction — 2026-10-11.** An earlier version of this gate reported 3 ERRORs and this file said
"expect stale overloads to be present in the live database". That was wrong, and `preflight.sql`
section 5 disproved it against the live project: **every function has exactly one arity.** The
three flagged sites are *transient* overloads — `20260910002400_update_order_rpc.sql` and
`20260916000001_optimistic_order_updates.sql` introduce new arities without dropping the old one,
but later migrations drop them, so the set finishes clean.

The gate was checking at the moment of each `create` instead of at the end of the set, which is the
wrong question: a mid-set overload that gets dropped again harms nothing. It now reports the state
at the end, so those three moved to NOTEs (`transient-overload`). No migration was needed to clear
them, and none should be written — dropping arities that no longer exist is a no-op.

Negative-tested again after the change: a probe migration carrying a surviving-overload and a
duplicate index name still trips `--strict` and exits 1.

A real `--apply` replay needs `psql`, which is not installed on every machine. The equivalent with
the Supabase CLI is a local reset, which needs Docker running:

```text
supabase start && supabase db reset
```

## Function snapshot — what each function does *today*

```text
npm run schema:snapshot          # regenerate supabase/schema-functions.sql
npm run check:schema-snapshot    # fail if it is stale (runs first in test:full)
```

Because a pushed migration is never edited, a function's live definition is the
**last** of however many copies across the migration directory. `create_order_with_items`
has been defined **eleven** times; before this file, answering "what does it do now?"
meant knowing to read `20261018000100` and not the ten earlier ones. That is not a
reviewable state for the code that moves the money.

`schema-functions.sql` is generated, and its header lists every function rewritten
more than once. Regenerate it in the same commit as any migration that changes a
function body — `check:schema-snapshot` is the first step of `npm run test:full`,
so a stale snapshot fails the gate rather than sitting there quietly.

It is a **static** extractor: it reproduces the text `db push` would have applied.
It does not connect to a database, so it cannot tell you whether that text is
valid — `replay-migrations.mjs` below remains the authority on that. Tables,
indexes, policies and grants are out of scope; functions are the things rewritten
over and over.

## ⚠ `get_analytics_summary` has a JavaScript twin

`salesByDay` — and the `revenue` / `transactionCount` figures beside it — are
computed **twice**: by this function, and by `getSalesTimeline` in
`backend/src/modules/analytics/analytics.service.ts`, which aggregates the raw
rows in JavaScript.

The analytics page renders both on one screen: the revenue **tile** comes from the
function, the **chart** beneath it comes from the JavaScript. Two implementations
of one money figure, side by side, and no test can compare them because the SQL
only runs in the database.

**If you change any of the following in a new migration, change the JavaScript in
the same commit** — and vice versa:

| Rule | Both sides must |
| --- | --- |
| Revenue | sum **both** money sources: completed `sales_transactions.total` **plus** `order_payments.amount` |
| `transactionCount` | count **money events**, so a custom-job payment increments it |
| Day bucket | use the **shop-local** calendar day, never the UTC one |

They agree today. They were left as two implementations on purpose: the SQL has no
unit test, while the JavaScript is the only side the unit suite can reach and is
what pins the payment-on-its-own-day behaviour that came out of a reported bug.
Consolidating them means moving those rules into an integration test in the same
change — otherwise the money semantics end up untested.

## Apply the migration

After installing the Supabase CLI and linking this repository to the Supabase project, run:

```text
supabase db push
```

The first migration creates the identity and authorization foundation:

- `profiles`, linked to `auth.users`
- normalized `roles`
- capability-based `permissions`
- `role_permissions`
- row-level security policies

The backend service role can manage these tables server-side, while browser clients remain subject to RLS. Do not put `SUPABASE_SERVICE_ROLE_KEY` in frontend environment variables.

This migration does not create application users. Users should be created through Supabase Auth and provisioned with a profile by a later backend workflow.

The next migration adds the `pos.read` permission and an append-only `audit_logs` table. Audit records capture authentication and user-management events, while passwords, access tokens, and refresh tokens are never stored. Audit logs are readable only by admins through database row-level security; the backend writes them with its service role.

The grants migration explicitly gives the backend service role access to the application tables. This is required for provisioning and user management when database role grants have been restricted on the project.

Audit writes use a narrowly scoped `SECURITY DEFINER` function so the backend does not need direct table-write privileges for `audit_logs`. Only the service role can execute that function.

## Provision an application user

After applying both migrations, create the first admin or repair a user's profile through the backend provisioning command. The command requires the service-role key and reads credentials only from local environment variables; it does not use the frontend mock users or commit passwords.

From the `backend` directory in PowerShell:

```powershell
$env:PROVISION_EMAIL = 'admin@printsync.com'
$env:PROVISION_PASSWORD = '<local-password-at-least-8-characters>'
$env:PROVISION_NAME = 'Admin'
$env:PROVISION_PHONE = '09171234567'
$env:PROVISION_POSITION = 'System Administrator'
$env:PROVISION_ROLE = 'admin'
npm run provision:user
```

Run the command again for the staff users by changing the identity fields and setting `PROVISION_ROLE` to `staff`. Existing accounts preserve their passwords unless `PROVISION_RESET_PASSWORD=true` is explicitly set. Clear the `PROVISION_*` variables after each run.
