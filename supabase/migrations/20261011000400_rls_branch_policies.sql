-- Wave 5 / D3 — make RLS actually mean something.
--
-- ## What was wrong
--
-- 19 of the 21 row-level-security policies on `public` were `using (true)`. That
-- grants every authenticated user every row of every branch-owned table. The
-- backend never noticed, because it talks to Postgres with the **service-role key**,
-- which bypasses RLS entirely — so on the API path those policies were dead code.
--
-- They were not dead for anyone else. Any `anon` or `authenticated` key that ever
-- reaches PostgREST (a browser client, a Supabase dashboard query, a stray
-- `supabase-js` import, a future mobile build) would read every branch's orders,
-- sales, customers, inventory, suppliers and expenses. Writes were never at risk —
-- there are no insert/update/delete policies, so those are default-deny.
--
-- **This migration changes nothing for the current application.** That is exactly
-- why it is easy to get wrong without noticing, and why it is verified deliberately
-- rather than by running the app.
--
-- ## The predicate
--
-- The same rule everywhere, so that RLS and the API cannot disagree about who may
-- see what:
--
--   * head office — `profiles.can_view_all_branches` — reads every branch;
--   * everyone else reads only their own branch;
--   * a caller with no branch, or no session at all, reads nothing.
--
-- This mirrors `listAuditLogs` (Wave 4) exactly. The plan's literal snippet was
-- `branch_id = (select branch_id from public.profiles where id = auth.uid())`,
-- which would have hidden other branches from head office — so a head-office
-- account using an `anon` key would have silently under-reported, which is the same
-- class of silent wrongness this whole plan exists to remove. The
-- `can_view_all_branches` disjunct is therefore deliberate, not an oversight.
--
-- ⚠ **It fails closed today, and the comparison being `=` is what keeps it that
-- way.** `p.branch_id = orders.branch_id` is NULL — not true — when either side is
-- NULL. On this schema `profiles.branch_id` is NOT NULL, so the reachable
-- fail-closed cases are a signed-out caller and a session with no profile row (a
-- deleted account holding a live token): both make the `exists` match nothing. The
-- `=` is load-bearing rather than decorative, though — `is not distinct from` would
-- make a NULL caller branch match a NULL row branch, which is exactly the hole that
-- would open the day `profiles.branch_id` becomes nullable. Do not "tidy" it.
--
-- ⚠ **The child tables join to their parent, and the parent's own RLS applies to
-- that subquery too — so the child's own condition is defence in depth, not the
-- first line.** `order_items` has no `branch_id` (its parent is the single source
-- of truth), so it asks `orders`. That subquery is itself filtered by the `orders`
-- policy above, which already means "the parent is in my branch". The explicit
-- `p.branch_id = o.branch_id` therefore adds nothing *today* — and that was proven
-- rather than assumed: stripping it from `order_items` changed no result at all,
-- which is how a vacuous check was caught in the verifier.
--
-- It is kept because it is what protects the child the day a parent policy is
-- relaxed, and because a reader should not have to reason about nested RLS to know
-- what a child table exposes. `verify-rls-branch-policies.mjs` tests it in
-- isolation by disabling the parent's RLS inside a rolled-back transaction — the
-- only way to see the child condition actually doing work.
--
-- ## The decision table
--
-- | Table | Action |
-- |---|---|
-- | 8 tables owning a `branch_id` | scoped to the caller's branch |
-- | 5 child tables with no `branch_id` | scoped through their parent |
-- | `audit_logs` | keeps its admin gate, and gains branch scoping |
-- | `branches`, `business_settings` | **left open** — legitimately cross-branch |
-- | `roles`, `permissions`, `role_permissions` | **left open** — global lookups |
-- | `profiles` | **untouched** — already `auth.uid() = id` |
--
-- Two corrections to the plan's table, both recorded because the plan's *reasons*
-- did not match the schema:
--
--   1. The plan said `roles`, `permissions` and `role_permissions` "already have
--      real predicates". They do not — all three are `using (true)`. They are left
--      open for a different and better reason: they are **global lookup tables with
--      no `branch_id` column at all**, so there is no branch to scope them by.
--   2. The plan said `business_settings` "also has a public policy" for the login
--      screen that must stay narrow. **No such policy exists**, and none ever did —
--      `grep -r "to anon" supabase/migrations` is empty. `GET /branding` serves the
--      signed-out login screen through the **service-role** client
--      (`branding.routes.ts`), which bypasses RLS. So there is no public policy to
--      preserve; `business_settings` stays open because it is read pre-session and
--      is branch-blind by design.
--
-- `branch_counters` is left open because the plan says so, but its stated reason
-- ("legitimately cross-branch") does not hold: it **is** a per-branch table. It is
-- left open because the policy is inert either way — its only writer is
-- `next_document_number`, a `security definer` function whose execute is revoked
-- from `anon`/`authenticated`, and nothing in `backend/src` or `frontend/src` reads
-- the table. Flagged to the Boss; scoping it is a one-line change if wanted.
--
-- ## Why `alter policy` and not drop-and-recreate
--
-- `alter policy … using (…)` changes only the predicate. The policy name and its
-- `to authenticated` role are left exactly as they were, so the diff is precisely
-- "the rule changed" and nothing else. For a security migration the smallest
-- possible surface is the point: a re-created policy could silently gain or lose a
-- role, and that would be invisible in review.
--
-- **Rollback:** every policy here was `using (true)` before, so reverting is
-- mechanical — re-issue each `alter policy … using (true)`. Zero data impact.

-- ── 1. Tables that own their branch ──────────────────────────────────────────
-- Eight tables carry `branch_id` directly (Wave 1/3 established it as NOT NULL on
-- all of them). The predicate reads the caller's own profile row; because
-- `profiles` is readable by its owner under its own policy, no SECURITY DEFINER
-- helper is needed, and no new public function is introduced — which would have
-- been exposed as an RPC by PostgREST.

alter policy "authenticated users can read orders"
on public.orders
using (
  exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and (p.can_view_all_branches or p.branch_id = orders.branch_id)
  )
);

alter policy "authenticated users can read transactions"
on public.sales_transactions
using (
  exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and (p.can_view_all_branches or p.branch_id = sales_transactions.branch_id)
  )
);

alter policy "authenticated users can read inventory"
on public.inventory_items
using (
  exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and (p.can_view_all_branches or p.branch_id = inventory_items.branch_id)
  )
);

alter policy "authenticated users can read designs"
on public.designs
using (
  exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and (p.can_view_all_branches or p.branch_id = designs.branch_id)
  )
);

alter policy "authenticated users can read customers"
on public.customers
using (
  exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and (p.can_view_all_branches or p.branch_id = customers.branch_id)
  )
);

alter policy "authenticated users can read suppliers"
on public.suppliers
using (
  exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and (p.can_view_all_branches or p.branch_id = suppliers.branch_id)
  )
);

alter policy "authenticated users can read purchase orders"
on public.purchase_orders
using (
  exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and (p.can_view_all_branches or p.branch_id = purchase_orders.branch_id)
  )
);

alter policy "authenticated users can read operating expenses"
on public.operating_expenses
using (
  exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and (p.can_view_all_branches or p.branch_id = operating_expenses.branch_id)
  )
);

-- ── 2. Child tables — the branch lives on the parent ─────────────────────────
-- These five have no `branch_id` of their own, by design: the parent is the single
-- source of truth, and a copy here could disagree with it. So the predicate walks
-- to the parent. The join column in each case is the NOT NULL foreign key:
--   order_items.order_id                 -> orders
--   order_payments.order_id              -> orders
--   sales_transaction_items.transaction_id -> sales_transactions
--   payments.transaction_id              -> sales_transactions
--   inventory_movements.inventory_item_id -> inventory_items

alter policy "authenticated users can read order items"
on public.order_items
using (
  exists (
    select 1
    from public.orders o
    join public.profiles p on p.id = auth.uid()
    where o.id = order_items.order_id
      and (p.can_view_all_branches or p.branch_id = o.branch_id)
  )
);

alter policy "authenticated users can read order payments"
on public.order_payments
using (
  exists (
    select 1
    from public.orders o
    join public.profiles p on p.id = auth.uid()
    where o.id = order_payments.order_id
      and (p.can_view_all_branches or p.branch_id = o.branch_id)
  )
);

alter policy "authenticated users can read transaction items"
on public.sales_transaction_items
using (
  exists (
    select 1
    from public.sales_transactions t
    join public.profiles p on p.id = auth.uid()
    where t.id = sales_transaction_items.transaction_id
      and (p.can_view_all_branches or p.branch_id = t.branch_id)
  )
);

alter policy "authenticated users can read payments"
on public.payments
using (
  exists (
    select 1
    from public.sales_transactions t
    join public.profiles p on p.id = auth.uid()
    where t.id = payments.transaction_id
      and (p.can_view_all_branches or p.branch_id = t.branch_id)
  )
);

alter policy "authenticated users can read inventory movements"
on public.inventory_movements
using (
  exists (
    select 1
    from public.inventory_items i
    join public.profiles p on p.id = auth.uid()
    where i.id = inventory_movements.inventory_item_id
      and (p.can_view_all_branches or p.branch_id = i.branch_id)
  )
);

-- ── 3. The audit log — keep the admin gate, add the branch rule ──────────────
-- `audit_logs` already had a real predicate, but only "is the caller an admin of
-- ANY branch" — so a Nasugbu admin could read Balayan's audit trail, which is the
-- exact hole Wave 4's API scoping was written to close. The two rules are now
-- enforced in the same place the API enforces them:
--
--   * still admin-only (unchanged — this is the log of everything that happened);
--   * and branch-scoped unless head office.
--
-- ⚠ `audit_logs.branch_id` is NULLABLE, and `branch_id = <caller's branch>` is
-- NULL for those rows, so a branch-scoped admin is not shown them. That is the
-- Wave 4 rule, deliberately reproduced: an unattributed row cannot be handed to a
-- branch without deciding which shop it belongs to, and guessing is the one thing
-- this work refuses to do. Head office sees them, through the
-- `can_view_all_branches` disjunct.

alter policy "admins can read audit logs"
on public.audit_logs
using (
  exists (
    select 1
    from public.profiles
    join public.roles on roles.id = profiles.role_id
    where profiles.id = auth.uid()
      and roles.name = 'admin'
  )
  and exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and (p.can_view_all_branches or p.branch_id = audit_logs.branch_id)
  )
);

-- ── 4. Deliberately NOT changed ──────────────────────────────────────────────
-- Recorded here so the absence is a decision rather than an oversight. No DDL for
-- these — they keep the policies they already have.
--
--   branches            `using (true)`. Every receipt and every branch picker needs
--                       the full list, including a shop the caller does not work at
--                       (the header shows the caller's own branch, which means
--                       resolving a branch id it already holds). Scoping this would
--                       break receipt headers.
--   business_settings   `using (true)`. Read before there is a session, and
--                       branch-blind by design — `GET /branding` serves the login
--                       screen through the service-role client. It holds no money
--                       and no customer data.
--   branch_counters     `using (true)`, per the plan. ⚠ Its `branch_id` means it is
--                       really a per-branch table; see the header note. Inert today
--                       because nothing reads it and its only writer is a
--                       SECURITY DEFINER function.
--   roles, permissions,  `using (true)`. Global lookup tables with NO `branch_id`
--   role_permissions     column — there is no branch to scope them by. The plan
--                        described these as already having real predicates; they do
--                        not, and this is the accurate reason.
--   profiles            untouched. Already `auth.uid() = id`, which is correct and
--                       is what makes the predicates above work without a helper.
--   storage.objects     untouched. Four bucket-scoped policies, not branch-owned.
