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

</div>

---

## Overview

PRINTSYNC is a full-stack ERP for made-to-order printing shops. It replaces
scattered spreadsheets and paper job tickets with one system: counter sales,
custom orders through their production lifecycle, stock that adjusts itself, and
an owner-facing analytics dashboard. Privileged actions land in an append-only
audit log.

Data is **branch-scoped**: staff see their branch, head office sees both, and
every write takes its branch from the session — never the request. The default
install is branded for **IC Printing Services**; name, logo, VAT rate, and
currency are editable at runtime from **Settings**.

## Features

| Area | What it does |
| --- | --- |
| **Live updates** | Every change reaches all open screens in under a second over SSE. No reload, no polling. |
| **Orders** | Custom or catalogue orders with line items, designs, due dates, partial payments, and a four-phase lifecycle (`Pending` → `In Production` → `In Transit` → `Delivered`). |
| **Point of Sale** | Walk-in checkout with live totals, discounts, VAT, per-line print charges, change, receipts, and voidable history. Every sale carries an idempotency key, so a retry cannot charge twice. |
| **Inventory** | Stock, costs, and reorder thresholds recorded as explicit movements, never silent overwrites. An oversell names the item and how many remain. |
| **Designs** | Reusable artwork in Supabase Storage, linked to orders and POS lines. |
| **Customers** | Contact details and order history; deleting a customer with history warns and reports the affected order count. |
| **Analytics** | Server-computed KPIs, sales timeline, product trends, inventory forecast, branch comparison, and optional Gemini insight reports. |
| **Admin** | Dashboard, user and role management, audit log, branding settings, XLSX export of orders, inventory, and transactions. |

> `suppliers` and `expenses` are implemented in the API and database but have no
> UI screens yet.

## Tech stack

| Layer | Technology |
| --- | --- |
| UI | React 19, React Router 7, Tailwind CSS 4, Recharts, Zustand |
| API | Express 5 (ESM), Zod 4, Helmet, CORS, express-rate-limit |
| Realtime | Server-Sent Events on the existing session cookie |
| Data | Supabase — Postgres + RLS, Auth, Storage |
| AI | Gemini (`GEMINI_API_KEY`, optional) for insight reports |
| Shared | `packages/shared-types` — compiled TypeScript contracts |

## Architecture

```
Frontend (React SPA, :3000)  ──JSON──▶  Backend (Express 5, :4000)  ──SDK──▶  Supabase
  Vite · HttpOnly cookie                 routes → modules → services           Postgres + RLS
  createListStore cache       ◀──SSE──   auth context · audit · event bus      Auth · Storage · RPCs
```

- The frontend never talks to Supabase directly; all access goes through the API.
- The backend is layered: `routes/` (HTTP + validation) → `modules/*/` (business
  logic) → `services/` (auth context, audit log, domain event bus).
- **Money and stock writes are atomic in the database.** A sale and its stock
  movements commit inside one `SECURITY DEFINER` RPC under row locks that reject
  an oversell with structured detail. The idempotency replay guard runs before
  validation; order edits are compare-and-swap on `updated_at` (`409 ORDER_CONFLICT`).
- SSE is used instead of WebSockets because traffic is one-directional, it
  self-reconnects, and the `HttpOnly` cookie authenticates it for free. Supabase
  Realtime was rejected on purpose — it would ship an anon key to the browser and
  make RLS the only boundary. The event bus is in-process, so the API runs as a
  single instance.

## Repository structure

```
backend/                  Express 5 REST API (:4000, /api/v1)
  src/routes/             HTTP layer, one file per resource
  src/modules/            Business logic per domain
  src/services/           authService, auditLogService, domainEventBus
frontend/                 React 19 SPA (:3000)
  src/app/                Router, layout, providers, stores, hooks
  src/features/           auth, orders, pos, inventory, customers, designs,
                          analytics, users, audit, settings, dashboard
  src/shared/             API client, UI kit, createListStore, realtime
packages/shared-types/    @printsync/shared-types contracts
supabase/migrations/      Timestamped SQL migrations
landing/                  Public front door at /welcome
api/router.ts             Vercel Express entry point
```

## Getting started

**Prerequisites:** Node.js 22.x and npm; a Supabase project; the Supabase CLI
(optional, for pushing migrations).

```bash
git clone https://github.com/RoiRendal/PRINTSYNC.git
cd PRINTSYNC
npm --prefix packages/shared-types install
npm --prefix backend install
npm --prefix frontend install
```

**Configure.** Copy the examples and fill in the values below.

```bash
cp backend/.env.example  backend/.env
cp frontend/.env.example frontend/.env
```

**Database.**

```bash
cd supabase
supabase login
supabase link --project-ref <your-project-ref>
supabase db push          # or paste migrations/*.sql in order into the SQL editor
cd ..
```

**First admin.**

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

**Run.**

```bash
cd backend && npm run dev    # API  → http://localhost:4000
cd frontend && npm run dev   # SPA  → http://localhost:3000
```

Open <http://localhost:3000>. The header's connection chip should settle on
**Live** within seconds.

### Environment variables

**Backend (`backend/.env`)**

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `SUPABASE_URL` | Yes | — | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | — | Server-side only — never expose to the browser |
| `NODE_ENV` | No | `development` | Controls the cookie `secure` flag |
| `PORT` | No | `4000` | HTTP port |
| `FRONTEND_ORIGIN` | No | `http://localhost:3000` | Allowed CORS origin for separate-origin local tools |
| `LOG_LEVEL` | No | `info` | `debug` shows SSE connect/disconnect |
| `FRONTEND_DIST` | No | auto-detected | Built SPA path for self-hosted deployments |
| `GEMINI_API_KEY` | No | — | Enables insight reports; without it `/analytics/insights` returns `503` |

Config is Zod-validated at boot; an invalid value stops the process with a
field-level error.

**Frontend (`frontend/.env`)**

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | No | `/api/v1` | Base URL of the REST API |

## Scripts

| Command | Description |
| --- | --- |
| `npm run check` | Build shared types, then type-check + static gates in both workspaces — no network, no credentials |
| `npm run check:full` | Everything `check` covers, plus both production builds |
| `npm run build` | Build shared types, frontend, then backend, in dependency order |
| `npm --prefix frontend run test:responsive` | Playwright layout and interaction checks against loopback fixtures |
| `npm run provision:user` (backend) | Create or repair an application user |

Shared types build first on purpose: `packages/shared-types/dist` is not
committed, and the backend resolves runtime values and types from it. The
backend's `predev` lifecycle builds contracts before `tsx watch` starts.

## API reference

All routes are mounted under `/api/v1` and require an authenticated session
unless noted. Responses are `{ "data": ... }`; errors are
`{ "error": { "code", "message", "details" } }`, where `details` carries
structured context such as which item ran short and how many remain.

| Group | Endpoints |
| --- | --- |
| **Public** | `GET /health`, `GET /ready`, `GET /branding` |
| **Auth** | `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `GET /auth/session` |
| **Events** | `GET /events` — SSE, filtered per capability |
| **Orders** | CRUD on `/orders`; `GET/POST/DELETE /order-payments` |
| **Payments** | `GET /payments/transactions` (+ `/:id`, `/by-key/:key`), `POST /payments/transactions`, `POST /:id/void` |
| **Inventory** | CRUD on `/inventory`, `POST /inventory/:id/movements` |
| **Designs** | CRUD on `/designs`, `POST /designs/assets` |
| **Customers** | CRUD on `/customers`, `GET /customers/:id/order-count` |
| **Analytics** | `GET /analytics/{summary,sales-timeline,product-trends,inventory-forecast,branch-comparison}`; `POST/GET/DELETE /analytics/insights` |
| **Admin** | `/users`, `/audit-logs`, `/settings` (+ logo upload), `/export/{orders,inventory,transactions}` |
| **Backend-only** | `/suppliers`, `/expenses`, `/branches` |

**Authentication.** Login validates against Supabase Auth and sets
`printsync_access_token` (1 h) and `printsync_refresh_token` (30 d) as
`HttpOnly`, `SameSite=Lax` cookies. The SPA sends `credentials: 'include'` and
retries once through `/auth/refresh` on a `401`. Login is rate-limited to
10 attempts / 15 min per IP; refresh to 20 / 15 min.

**Failed actions distinguish a verdict from an outage.** A 4xx means the server
validated and refused — nothing was written. A dropped connection, timeout, or
5xx is reported as *unconfirmed*, not failed, which is what stops a cashier
retrying a sale that went through.

## Roles and permissions

| | Admin | Staff |
| --- | --- | --- |
| Dashboard, Analytics, Users, Audit, Settings | ✅ | — |
| Orders, Point of Sale, Inventory, Customers, Designs | ✅ | ✅ |

Admin holds every capability. Staff gets the operational subset:
`orders.read/create/update`, `pos.read`, `inventory.read`, `designs.read`,
`customers.read`, `payments.read/create`, `order_payments.read/create`, and
`settings.read`. Navigation filtering is client-side convenience — **the
authoritative check is server-side** on every route, and the SSE stream is
filtered per capability, never per role.

## Verification

```bash
npm run check        # shared-types build + schema snapshot + type-checks + static gates
npm run check:full   # the above plus both production builds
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
uses synthetic API responses — verify order totals, checkout idempotency, branch
isolation, and screen freshness against a disposable running stack.

## Deployment

The target is one **Vercel Express project**: the static SPA, the public
`/welcome` page, and the API share a single origin, so the session cookie stays
`SameSite=Lax`. The Express app runs as a Fluid Compute Function; Postgres
counters and Supabase Realtime keep rate limits and invalidation events
consistent across instances. Apply
`supabase/migrations/20261109005047_vercel_function_support.sql` **before
deploying** — it adds the server-only tables and RPCs those features need.

Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in Vercel's Production,
Preview, and Development environments (`GEMINI_API_KEY` is optional). Deploy a
Preview first and verify login, image uploads, cross-branch event filtering, and
rate limits before attaching the production domain.

To confirm which commit is live:

```bash
curl -s https://<your-vercel-domain>/api/v1/health
```

`data.commit` is `VERCEL_GIT_COMMIT_SHA`, injected at build time — compare it
with `git rev-parse HEAD`. A frontend chunk hash only proves the SPA was
rebuilt; it says nothing about a backend-only deploy.

## Security notes

- The service-role key lives **only** in `backend/.env`. Never put it in a
  `VITE_`-prefixed variable — those ship to the browser.
- Session cookies are `HttpOnly` and, in production, `Secure`.
- All request bodies are validated with Zod before reaching business logic.
- Passwords and tokens never reach the audit log; `audit_logs` is append-only and
  written through a narrowly scoped `SECURITY DEFINER` function.
- Branch scope comes from the session, never the request body (enforced by a
  static gate on the backend source).
- Keep `.env` files, `supabase/.temp/`, and database dumps out of version
  control.
