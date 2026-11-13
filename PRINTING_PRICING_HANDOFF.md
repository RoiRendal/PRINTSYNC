# PRINTSYNC DTF and Sublimation Pricing Handoff

Updated: 2026-11-13

## Goal
Add POS pricing and print specifications for DTF and full sublimation. The user explicitly wants the feature implemented quickly with editable starter defaults; the rates can be revised later.

## Decisions and starter pricing

- DTF is priced per print area, with front and back areas selected independently where applicable:
  - Small chest, up to 4 × 4 in: ₱60
  - Medium, up to 6 × 8 in: ₱110
  - A4: ₱160
  - A3: ₱220
  - Oversized/full back, up to 12 × 16 in: ₱320
- Full sublimation printing: ₱250 per garment. Garment inventory price remains a separate charge.
- DTF print sides: Front only or Front + Back. Front size is selected; back size is relevant/required when Front + Back is selected.
- Calculated printing charges multiply per-print/per-garment rates by item quantity. Staff may manually override the resulting printing cost.
- These are provisional Philippine-market starter rates informed by public shop listings, not final shop-specific prices. Keep them easy to change in the pricing module.

## Implementation reported in this work

- POS item modal has DTF Front Print Size, Back Print Size, and Print Sides controls, plus simpler full-sublimation pricing.
- The calculated charge feeds the existing `printingCost` total behavior.
- DTF specifications are carried through shared order types, API validation/save/read paths, database persistence, reopening/editing, and printable job-ticket details.
- Existing order items without DTF size metadata remain readable.
- Pricing rules live in `frontend/src/features/orders/utils/printingPricing.ts`.
- Migration: `supabase/migrations/20261113131143_dtf_print_specifications.sql`.

## Current workspace state

The changes are present as uncommitted modifications in the repository and the working tree is on `main` tracking `origin/main`. Do not overwrite or discard them. The migration has now been applied to the verified live Supabase project `PRINTSYNC` (`ucpkqamnoizfpyhxywnv`); Supabase recorded it as `20261113131143`. Current changed paths:

- `backend/src/modules/orders/orders.service.ts`
- `backend/src/routes/orders.routes.ts`
- `frontend/src/features/orders/components/pos/POSCart.tsx`
- `frontend/src/features/orders/components/pos/POSItemDetails.tsx`
- `frontend/src/features/orders/components/pos/POSItemDetailsModal.tsx`
- `frontend/src/features/orders/components/pos/PrintableDocumentView.tsx`
- `frontend/src/features/orders/hooks/usePOSCart.ts`
- `frontend/src/features/orders/hooks/usePOSCheckout.ts`
- `frontend/src/features/orders/types.ts`
- `frontend/src/features/orders/types/printableDocument.ts`
- `frontend/src/features/orders/utils/printingPricing.ts` (new)
- `packages/shared-types/src/order.ts`
- `supabase/schema-functions.sql`
- `supabase/migrations/20261113131143_dtf_print_specifications.sql` (new; applied to live Supabase)

## Remaining work / constraints

1. Database RPC write acceptance passed against the local Docker stack in a rollback-only transaction. No order, payment, or inventory writes were made against production; the browser checks use synthetic API responses.
2. There is no dedicated responsive assertion for DTF rates/specification calculations yet.
3. No commit or push has been made. The working tree remains on `main`; create a `codex/` feature branch before any commit work.
4. Supabase security/performance advisors reported project-wide findings (including existing RLS/auth recommendations); none was newly introduced by this migration. Review them separately if desired.

## Useful repository guidance

See `AGENTS.md` for repository workflow, test commands, database safety, and project scope. `suppliers` and `purchase_orders` remain out of scope.
