# PRINTSYNC

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

PRINTSYNC is primarily the internal system for IC Printing Services' Balayan and Nasugbu branches, as confirmed by the project owner. It is not currently positioned as a product marketed to other printing businesses.

The existing implementation supports staff handling counter sales and custom orders, and administrators managing business operations and branch oversight. Staff work within their assigned branch; head-office access spans branches according to permissions.

## Product Purpose

Bring made-to-order printing operations into one system: customer orders, artwork, production progress, payments, walk-in sales, inventory, and business reporting. Replace scattered spreadsheets and paper job tickets with connected records that support daily shop work.

## Operating Context

IC Printing Services operates in Balayan and Nasugbu, Batangas. Work includes custom designs, printing consumables, walk-in transactions, partial payments, and production deadlines.

The repository contains an authenticated React application in `frontend/` and a public customer-facing shop page in `landing/`, served at `/welcome`. The internal application is the primary product scope; the public page supports customers learning about printing services and contacting the shop.

## Capabilities and Constraints

The following baseline comes from the current repository and README, rather than new feature commitments:

- Orders support line items, linked designs, due dates, production statuses, and partial payments. Orders and POS provide access to reusable artwork and customer records.
- POS supports catalogue selection, printing charges, discounts, VAT, payment methods, receipts, transaction history, and voiding.
- Inventory tracks explicit stock movements and reorder thresholds. Money and stock writes use atomic database operations; checkout retries use idempotency keys. Preserve these guarantees in interface changes.
- Dashboard and analytics support operational summaries, sales and product trends, inventory forecasts, branch comparisons, and optional AI insight reports. AI reports depend on backend configuration.
- Admin and staff access differs. Backend authorization and session-derived branch scope are authoritative; navigation visibility does not grant access.
- Settings support business name, logo, VAT rate, and currency. Configurability supports the internal installation and does not imply a commercial SaaS offering.
- Changes propagate to open application screens through authenticated server-sent events. Distinguish rejected actions from unconfirmed outcomes after a connection failure, especially for payments.
- Suppliers and expenses have backend implementations but no dedicated UI screens. Do not represent them as available screens.
- The existing stack is React, TypeScript, Vite, and Tailwind CSS with an Express API and Supabase persistence. The frontend accesses data through the backend.

## Brand Commitments

The software name is PRINTSYNC. The business identity is IC Printing Services. Preserve the distinction between software identity and shop branding; use the configured business identity where the application already supports it.

Existing assets include `backend/assets/brand-logo.jpg` and the shop content and assets under `landing/`. No new visual direction or voice requirements were established during initialization.

## Evidence on Hand

- `README.md`: product scope, workflows, roles, architecture, and deployment documentation. Treat claims as repository documentation, not independently verified performance evidence.
- `frontend/src/app/AppRouter.tsx`: implemented application routes and access boundaries.
- `frontend/src/features/`: implemented operational and administrative interfaces.
- `landing/index.html`: existing shop service copy, branch information, and contact content.
- `TEST_INVENTORY.md`: documented verification coverage and limits.

No customer testimonials, adoption figures, comparative benchmarks, or new commercial claims were confirmed in this initialization. Do not invent them for future design work.

## Product Principles

- Support the real daily operations of IC Printing Services and its two branches.
- Keep payment outcomes, stock changes, and production progress understandable and trustworthy.
- Preserve permission and branch boundaries throughout workflows.
- Reuse connected customer, order, artwork, and transaction records to reduce repeated entry.

## Open Decisions

- The relative priority of counter speed, production deadlines, and owner reporting remains unconfirmed.
- Product-specific accessibility requirements, device priorities, and additional binding constraints have not been specified. Do not assume a particular compliance standard or device restriction.
