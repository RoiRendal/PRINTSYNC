<div align="center">

# PRINTSYNC

**ERP and point-of-sale platform for custom printing businesses.**

Orders · Production Tracking · Inventory · Point of Sale · Analytics · Multi-Branch · Audit

![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-3FCF8E?logo=supabase&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-yellow.svg)

</div>

---

## Overview

PRINTSYNC is a full-stack ERP for made-to-order printing businesses — shops that
juggle custom designs, stock consumables, walk-in sales, and production deadlines
at once. It replaces scattered spreadsheets and paper job tickets with one system:
staff ring up sales at the counter, track custom orders through their production
lifecycle, watch stock adjust automatically, and the owner reads profitability and
demand trends off a live analytics dashboard. Every privileged action is written
to an append-only audit log.

The system runs two shop locations with **branch-scoped data** — staff see their
own branch, head office sees both, and every write takes its branch from the
session rather than the request. The default installation is branded for
**IC Printing Services**; business name, logo, VAT rate, and currency are
configurable at runtime from **Settings**.

## Features

| Area | What it does |
| --- | --- |
| **Live updates** | Every change — inventory, orders, customers, designs, payments, settings — is pushed to all open screens in under a second over a server-sent event stream. No reload, no polling wait. |
| **Orders** | Custom or catalogue orders with line items, attached designs, due dates, and a four-phase lifecycle (`Pending` → `In Production` → `In Transit` → `Delivered`) with partial payments. |
| **Point of Sale** | Walk-in checkout: catalogue, design picker, live cart totals, discounts, VAT, per-line printing charges, tendered amount and change, receipt modal, and transaction history with void. Every checkout carries an idempotency key, so a retry after a lost response cannot charge twice. |
| **Inventory** | Stock levels, costs, and reorder thresholds. Changes are recorded as explicit **movements** (never silent overwrites), and an overselling checkout names the item and how many are left. |
| **Designs** | Reusable customer artwork in Supabase Storage, linked to orders and POS lines. Reached from within Orders and POS. |
| **Customers** | Contact details and order history; selecting during order/POS creation. Deleting a customer with history warns and reports the affected order count. |
| **Analytics** | Server-computed KPIs, sales timeline, product trends, inventory forecast, branch comparison (Balayan vs Nasugbu), and on-demand **AI insight reports** (Gemini) saved to a per-feature history. |
| **Dashboard** | Admin-only overview of KPIs, recent activity, and low stock. |
| **Users & roles** | Admin-managed accounts with role-based access (`admin`, `staff`). |
| **Audit log** | Append-only record of auth events, user management, and order changes — admin-readable only. |
| **Settings** | Business branding, logo upload, VAT rate, currency. |
| **Export** | Excel (XLSX) export of orders, inventory, transactions. |

> **Backend-only modules.** `suppliers` and `expenses` are fully implemented in
> the API and database but have no dedicated UI screens yet.

## Tech stack

| Layer | Technology |
| --- | --- |
| UI | React 19, React Router 7, Tailwind CSS 4, Recharts |
| State | Zustand stores over a shared `createListStore` factory (freshness windows + optimistic overlay) |
| API | Express 5 (ESM), Zod 4, Helmet, CORS, express-rate-limit |
| Realtime | Server-Sent Events (`GET /api/v1/events`) on the existing session cookie |
| Data | Supabase (Postgres + Auth + Storage) via `@supabase/supabase-js` |
| AI | Gemini (`GEMINI_API_KEY`, optional) for analytics insight reports |
| Shared | `packages/shared-types` — compiled TypeScript contracts |
| Verification | TypeScript strict type-check, static source gates, schema snapshot, production builds |
| CI | GitHub Actions — type-check, static gates and builds on every pull request and every push to `main` |

## Architecture

```
┌──────────────────────────┐   JSON    ┌──────────────────────┐    SDK    ┌────────────────────┐
│   Frontend (React SPA)   │ ────────▶ │  Backend (Express 5) │ ────────▶ │      Supabase      │
│  Vite + React 19 + TW4   │ ◀──────── │ routes → modules →   │ ◀──────── │ Postgres + RLS     │
│  HttpOnly cookie session │   SSE     │ services (auth/audit)│  Zod-valid│ Auth · Storage     │
│  createListStore cache   │ ◀════════ │ domainEventBus       │           │ RPCs (atomic money │
└──────────────────────────┘           └──────────────────────┘           │ + stock)           │
       :3000                                 :4000                        └────────────────────┘
```

- **Frontend** never talks to Supabase directly; all access goes through the
  backend using `VITE_API_BASE_URL`.
- **Backend** is layered: `routes/` (HTTP + validation) → `modules/*/` (business
  logic) → `services/` (auth context, audit log, domain event bus).
- **Supabase** is the only persistence layer. RLS protects browser clients; the
  backend uses the service-role key server-side and never exposes it.
- **Money-moving writes are atomic in the database, not the API.** A sale and its
  stock movements commit inside one `SECURITY DEFINER` RPC under row locks that
  rejects an oversell with structured detail.
- **Every checkout carries an idempotency key**; the RPC's replay guard runs
  before validation, so a retry of a committed sale replays it instead of
  charging twice. Order edits are compare-and-swap on `updated_at` (stale edits
  get `409 ORDER_CONFLICT`).
- **Keeping screens current:** mutations and SSE pushes call `forceRevalidate()`
  (authoritative); time-based triggers call `revalidate()` under a 15-second
  freshness window. SSE beats WebSockets because traffic is one-directional,
  it self-reconnects, and the `HttpOnly` cookie session authenticates it for
  free. Supabase Realtime was rejected deliberately — it would ship an anon key
  to the browser and make RLS the security boundary. The bus is in-process, so
  the API must run as a single instance until it moves to Postgres
  `LISTEN`/`NOTIFY`.

## Repository structure

```
PRINTSYNC/
├── api/router.ts             # Vercel Express entry point
├── backend/                 # Express 5 REST API (:4000, /api/v1)
│   ├── src/routes/          # HTTP layer, one file per resource
│   ├── src/modules/         # Business logic per domain
│   ├── src/services/        # authService, auditLogService, domainEventBus
│   └── src/scripts/         # provisionUser, seedDemoData, verification gates
├── frontend/                # React 19 SPA (:3000)
│   └── src/
│       ├── app/             # Router, layout, providers, stores, hooks
│       ├── features/        # auth, orders (POS + orders), inventory, customers,
│       │                    # designs, analytics, users, audit, settings, dashboard
│       └── shared/          # api client, UI kit, createListStore, realtime
├── packages/shared-types/   # @printsync/shared-types contracts
├── supabase/migrations/     # Timestamped SQL migrations
├── landing/                 # Public front-door page served at /welcome (no build)
├── scripts/                 # Deployment output preparation
├── LICENSE                  # MIT license
├── Dockerfile               # Optional self-hosted container build
└── vercel.json              # Vercel Functions, build and SPA routing
```

## Getting started

### Prerequisites

- Node.js 22.x and npm
- A Supabase project (free tier is fine)
- Supabase CLI (optional, for pushing migrations)

### 1. Install

```bash
git clone https://github.com/RoiRendal/PRINTSYNC.git
cd PRINTSYNC

npm --prefix packages/shared-types install
npm --prefix backend install
npm --prefix frontend install
```

### 2. Configure

```bash
cp backend/.env.example  backend/.env
cp frontend/.env.example frontend/.env
```

Fill in the values below.

### 3. Database

```bash
cd supabase
supabase login
supabase link --project-ref <your-project-ref>
supabase db push          # or paste migrations/*.sql in order into the SQL editor
cd ..
```

### 4. First admin user

```bash
cd backend
PROVISION_EMAIL=admin@printsync.com \
PROVISION_PASSWORD='<at least 8 characters>' \
PROVISION_NAME='System Administrator' \
PROVISION_ROLE=admin \
npm run provision:user
```

Re-run with `PROVISION_ROLE=staff` for staff accounts. Existing accounts keep
their password unless `PROVISION_RESET_PASSWORD=true`.

### 5. Run

```bash
cd backend && npm run dev    # API  → http://localhost:4000
cd frontend && npm run dev   # SPA  → http://localhost:3000
```

Open <http://localhost:3000> and sign in. The header's connection chip should
settle on **Live** within seconds.

### Environment variables

**Backend (`backend/.env`)**

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | Controls the cookie `secure` flag |
| `PORT` | No | `4000` | HTTP port |
| `FRONTEND_ORIGIN` | No | `http://localhost:3000` | Allowed CORS origin for separate-origin local tools; production uses one origin |
| `SUPABASE_URL` | Yes | — | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | — | Server-side only — never expose to the browser |
| `LOG_LEVEL` | No | `info` | `debug` shows SSE connect/disconnect |
| `FRONTEND_DIST` | No | auto-detected | Path to the built SPA for self-hosted deployments |
| `GEMINI_API_KEY` | No | — | Enables AI insight reports; without it `/analytics/insights` answers `503` |

The Vercel project uses the repository root and the settings in `vercel.json`.
Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in Vercel's Production,
Preview, and Development environments. `GEMINI_API_KEY` is optional. Vercel's
`VERCEL_GIT_COMMIT_SHA` is reported by `/api/v1/health` automatically.

The build puts the SPA and the `/welcome` page in Vercel's root `public/`
directory. Vercel serves those assets from its CDN and runs the Express app as a
Fluid Compute Function on the same origin, preserving the `SameSite=Lax`
session cookie. Do not split the frontend and API onto different default domains.

Image uploads use a scoped Supabase Storage signed URL: the authenticated API
authorizes an upload and later validates the stored bytes before returning a
public image URL. Image bytes therefore do not pass through Vercel's 4.5 MB
Function request limit. The generated static Content Security Policy allows
connections only to the app origin and configured Supabase origin for Storage.
Rate counters and change events are stored in Postgres;
Supabase Realtime fans changes out across function instances. EventSource
reconnects when Vercel ends its five-minute Function invocation.

**Frontend (`frontend/.env`)**

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | No | `/api/v1` | Base URL of the REST API |

Backend config is Zod-validated at boot; an invalid value stops the process with
a field-level error.

## Scripts

Run from the repo root, or inside a workspace:

| Command | Description |
| --- | --- |
| `npm run check` | Build shared types, then type-check + static gates in both workspaces — no network, no credentials |
| `npm run check:full` | Everything `check` covers, plus both production builds |
| `npm --prefix frontend run test:responsive` | Browser layout and interaction checks using loopback fixtures |
| `npm run build` | Build shared types, frontend, then backend, in dependency order |
| `npm run dev` (backend / frontend) | Backend builds shared types before API watch; frontend starts Vite |
| `npm run build` (per workspace) | Production build |
| `npm run provision:user` (backend) | Create or repair an application user |

Shared types build first on purpose: `packages/shared-types/dist` isn't
committed, and the backend resolves runtime values and types from it. The
backend's `predev` lifecycle builds contracts before `tsx watch` starts, so its
`npm run dev` works from a fresh clone and picks up current exports. The frontend
uses shared-types as a type-only dependency and keeps runtime values in frontend
source. Root checks and builds compile contracts first. The root
`build:contracts` script calls the backend's own `tsc` binary, because the
contracts workspace does not install one locally.

## API reference

All routes are mounted under `/api/v1` and require an authenticated session
unless noted. Responses are wrapped in `{ "data": ... }`; errors are
`{ "error": { "code", "message", "details" } }`, where `details` carries
structured context (e.g. which item ran short and how many remain).

| Group | Endpoints |
| --- | --- |
| **Health** | `GET /health`, `GET /ready` — public |
| **Branding** | `GET /branding` — public |
| **Auth** | `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `GET /auth/session` |
| **Events** | `GET /events` — SSE stream (auth by session cookie, filtered per capability) |
| **Orders** | `GET /orders`, `GET /orders/:id`, `POST /orders`, `PATCH /orders/:id`, `DELETE /orders/:id` |
| **Order payments** | `GET /order-payments/:orderId`, `POST /order-payments`, `DELETE /order-payments/:id` |
| **Payments** | `GET /payments/transactions`, `GET /payments/transactions/:id`, `GET /payments/transactions/by-key/:key`, `POST /payments/transactions`, `POST /payments/transactions/:id/void` |
| **Inventory** | `GET /inventory`, `POST /inventory`, `PATCH /inventory/:id`, `DELETE /inventory/:id`, `POST /inventory/:id/movements` |
| **Designs** | `GET /designs`, `POST /designs`, `PATCH /designs/:id`, `DELETE /designs/:id`, `POST /designs/assets` |
| **Customers** | `GET /customers`, `GET /customers/:id`, `GET /customers/:id/order-count`, `POST /customers`, `PATCH /customers/:id`, `DELETE /customers/:id` |
| **Suppliers / Expenses** | Full CRUD for both (backend-only) |
| **Branches** | Branch read for head-office selectors |
| **Analytics** | `GET /analytics/summary`, `/sales-timeline`, `/product-trends`, `/inventory-forecast`, `/branch-comparison`; `POST /analytics/insights`, `GET /analytics/insights`, `DELETE /analytics/insights/:id` |
| **Users** | `GET /users`, `POST /users`, `PATCH /users/:id`, `DELETE /users/:id` (`users.manage`) |
| **Audit** | `GET /audit-logs` (`audit.read`) |
| **Settings** | `GET /settings`, `PATCH /settings`, `POST /settings/logo`, `DELETE /settings/logo` |
| **Export** | `GET /export/orders`, `/export/inventory`, `/export/transactions` (XLSX) |

**Authentication.** Login validates against Supabase Auth and sets
`printsync_access_token` (1 h) and `printsync_refresh_token` (30 d) as
`HttpOnly`, `SameSite=Lax` cookies. The SPA sends `credentials: 'include'` and
retries once through `/auth/refresh` on a `401`. Login is rate-limited to
10 attempts / 15 min per IP; refresh to 20 / 15 min.

**Live updates.** `GET /events` emits `connected` (the domains this session may
watch), `data-change` (per domain, after a write commits), and a named
`heartbeat` every 25 seconds — named deliberately, because `EventSource` never
surfaces `: ping` comments to script, so a comment-only keep-alive would be
invisible to the silence watchdog. `/payments/transactions/by-key/:key` is the
checkout reconciliation lookup: the sale committed under an idempotency key, or
`200` with `data: null`.

**Failed actions distinguish a verdict from an outage.** A 4xx means the server
validated and refused — nothing was written. A dropped connection, timeout, or
5xx is reported as *unconfirmed*, not failed, which is what stops a cashier
retrying a sale that went through.

## Roles and permissions

| | Admin | Staff |
| --- | --- | --- |
| Dashboard, Analytics, Users, Audit, Settings, Suppliers, Expenses | ✅ | — |
| Orders, Point of Sale, Inventory, Customers, Designs | ✅ | ✅ |

Admin is granted every capability. Staff receives the operational subset:
`orders.read/create/update`, `pos.read`, `inventory.read`, `designs.read`,
`customers.read`, `payments.read/create`, `order_payments.read/create`, and
`settings.read`. Navigation filtering is client-side convenience — **the
authoritative check is server-side** on every route, and the SSE stream is
filtered per capability, never per role, so drifting grants cannot leak
admin-only activity.

## Verification

CI runs type checks, static gates, production builds, and a focused browser
suite for responsive layouts on pull requests and pushes to `main`.

```bash
npm run check        # shared-types build + schema snapshot + type-checks + static gates
npm run check:full   # the above plus both production builds
npm run build        # builds only, in dependency order
npm --prefix frontend run test:responsive
```

| Gate | What it refuses |
| --- | --- |
| `tsc --noEmit` in each workspace | Type errors in source (Vite transpiles without checking them) |
| `check:visual-language` | Banned CSS — glass, gradients, un-tokened elevation or motion |
| `check:shared-types` | A frontend file redeclaring a type the shared package owns |
| `check:image-formats` | A shipped image whose bytes disagree with its extension |
| `check:branch-source` | A request's branch being read from a query string, body or header |
| `check:schema-snapshot` | A stale `supabase/schema-functions.sql` |
| migration replay (`--strict`) | A migration set that cannot replay from empty |

`npm run check:full` is the recommended pre-commit command. The responsive suite
uses synthetic API responses. Verify order totals, checkout idempotency, branch
isolation, and screen freshness against a disposable running stack. See
[TEST_INVENTORY.md](TEST_INVENTORY.md) for browser setup and coverage.

## Deployment

The deployment target is one **Vercel Express project**. Its static SPA, public
`/welcome` page, and API share a single origin, so the session cookie remains
`SameSite=Lax`. Vercel runs the Express app as a Fluid Compute Function; shared
Postgres counters and Supabase Realtime keep rate limits and invalidation events
consistent across function instances. SSE connections are time bounded and the
browser's `EventSource` reconnects automatically.

Apply the migration in `supabase/migrations/20261109005047_vercel_function_support.sql`
to the intended Supabase project **before deploying the Vercel application**.
It adds server-only tables and RPCs for shared request limits and Realtime
notifications. The migration is committed to this repository; it does not change
any hosted database until applied.

For the first Vercel deployment, connect the repository, keep the root directory
at the repository root, and set the environment variables above. Deploy a Preview
first, verify login, image uploads, cross-branch event filtering, and rate limits,
then attach the production domain and make the Vercel deployment primary. Keep the
existing Render deployment available until that cutover is verified.

To confirm which commit is actually live, read the health endpoint:

```bash
curl -s https://<your-vercel-domain>/api/v1/health
```

`data.commit` is `VERCEL_GIT_COMMIT_SHA`, injected by Vercel at build time — compare
it with `git rev-parse HEAD` for the deployed revision. A frontend chunk hash only proves the SPA
was rebuilt; it says nothing about a backend-only deploy.

## Security notes

- The service-role key lives **only** in `backend/.env`. Never put it in
  `frontend/.env` or any `VITE_`-prefixed variable — those ship to the browser.
- Session cookies are `HttpOnly` and, in production, `Secure`.
- All request bodies are validated with Zod before reaching business logic.
- Passwords and tokens are never written to the audit log; `audit_logs` is
  append-only and written through a narrowly scoped `SECURITY DEFINER` function.
- Branch scope comes from the session, never the request body (enforced by a
  static gate on the backend source).
- Keep `.env` files, `supabase/.temp/`, and database dumps out of version
  control; `.dockerignore` keeps `.env` out of the image, which is readable by
  anyone who can pull it.

## Contributing

1. Branch off `main`; merge back once verified.
2. Keep changes inside the relevant workspace; shared contracts belong in
   `packages/shared-types`.
3. Run `npm run check:full` from the repo root before opening a PR.
4. Schema changes get a **new** migration under `supabase/migrations/` — never
   edit a pushed one.
5. Keep money and stock paths pessimistic. Optimistic UI is fine for cheap-to-
   correct state; it is not allowed anywhere a customer can be charged or stock
   can be misstated.

## License

Released under the **MIT License** — see [`LICENSE`](LICENSE).

Copyright (c) 2026 Roi Rendal.
