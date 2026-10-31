---
target: "internal app: shell, dashboard, Orders and POS"
total_score: 25
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 3
target_identity: "file:C:\\Users\\Tillo\\BSU\\PRINTSYNC\\frontend\\src\\app\\AppRouter.tsx"
target_fingerprint: "sha256:f3e7f73917861201f955e45745a436673b030d5b5d5a19e610babf345fd7d3ee"
target_path: "C:\\Users\\Tillo\\BSU\\PRINTSYNC\\frontend\\src\\app\\AppRouter.tsx"
timestamp: 2026-10-31T01-06-51Z
slug: frontend-src-app-approuter-tsx
---
Method: dual-agent (A: /root/design_review · B: /root/detector_evidence)

# PRINTSYNC internal app critique

Target: frontend/src/app/AppRouter.tsx, representing shell, dashboard, Orders, and POS.
Evidence: browser-inspected login at 1280x720; authenticated screens source-evidenced and provisional because API port 4000 was unavailable. /dashboard redirected to login.

## Design health

| Heuristic | Score / 4 | Finding |
|---|---:|---|
| System status | 3 | Useful loading/error states; success disappears quickly |
| Real-world fit | 3 | Printing jobs, artwork, due dates, branches and stock |
| User control | 2 | Working baskets can disappear without recovery |
| Consistency | 3 | Shared controls; Enter conflicts with activation |
| Error prevention | 2 | Strong transaction safeguards, weak draft protection |
| Recognition over recall | 3 | Linked worklists and customer context |
| Efficiency | 2 | Shortcuts interfere with focused controls |
| Minimalist design | 3 | Focused cart; overloaded Orders toolbar |
| Error recovery | 3 | Clear retries and reconciliation; no draft recovery |
| Help | 1 | Little contextual or shortcut guidance |
| Total | 25/40 | Acceptable, provisional |

## Design specificity and impression

Printing-specific workflows give the product a clear purpose. A restrained ERP appearance suits this internal app. Making daily interactions trustworthy matters more than decorative changes.

Detector: four overused-font warnings in frontend/src/index.css at lines 22,30,38,46, representing Geist and Geist Mono subset declarations. Four matches are not four independent usability defects. Font popularity alone does not justify changing intentional self-hosted typefaces.

## Strengths

- Dashboard prioritizes due, overdue, pickup-ready and open jobs with scoped links.
- Checkout distinguishes refusals, uncertain outcomes and recovered sales.
- Cart retains customer/due-date summaries with progressive detail disclosure.

## Priority issues

1. [P1] POS discards unfinished work. Retail/Custom immediately resets basket/edit identity; navigation remount loses local state. Name/notes can survive while customer ID clears. Preserve per-mode and interrupted drafts; explicitly confirm or undo intentional discards. Evidence: frontend/src/features/orders/hooks/usePOSCart.ts:138,437; frontend/src/features/orders/pages/POSPage.tsx:415. Command: $impeccable harden.
2. [P1] Shared dialogs lack focus entry, containment, background isolation and restoration. Declaring aria-modal is insufficient. Use an accessible dialog primitive including nested behavior. Evidence: frontend/src/shared/components/ui/Modal.tsx:75,99. Command: $impeccable harden.
3. [P1] Global Enter checkout overrides focused buttons/selects and remains enabled behind item/order-detail dialogs. Use a deliberate modified shortcut, respect defaultPrevented, exclude interactive controls and suspend during any modal. Evidence: frontend/src/features/orders/hooks/usePOSKeyboardShortcuts.ts:43-55; frontend/src/features/orders/pages/POSPage.tsx:292. Command: $impeccable harden.
4. [P2] Print Receipt/Order Summary disappears with success after 2000ms. Retain success until Next sale, or provide persistent last-transaction access. Evidence: frontend/src/features/orders/hooks/usePOSCheckout.ts:400-421; frontend/src/features/orders/components/pos/POSCheckout.tsx:220. Command: $impeccable harden.
5. [P2] Orders has 10+ simultaneous control groups for dataset/view/scope/filters/actions. Keep frequent controls visible, group secondary filters with active criteria and Clear all. Evidence: frontend/src/features/orders/components/orders/OrdersTable.tsx:228-420. Command: $impeccable distill.

## Cognitive load

Three provisional failures concentrated in Orders: chunking, one decision at a time and minimal choices. Moderate cognitive load. Grouping, working-memory support and progressive disclosure pass provisionally; authenticated visual hierarchy awaits live validation. Admin navigation has nine siblings; staff five. Dropdown contents were not counted as simultaneously exposed.

## Emotional journey

Calm login, actionable orientation, connected sale-building and reassuring payment feedback. Draft loss is the largest emotional valley; timed completion weakens the ending.

## Persona red flags

- Alex/power user: Enter conflicts with control activation; navigation loses basket.
- Sam/keyboard-screen reader: modal focus lifecycle absent; timed printing action.
- Jordan/new staff: many Orders decisions and little contextual guidance.

## Minor observations

Login Show target measured roughly 32x16px; improve hit area. Critical operational text sometimes uses 11px token; validate at counter distance and zoom. Login accessible labels and autocomplete exist. Session restore error reflects missing local API, not a demonstrated production defect. Dark/mobile/authenticated populated states and real transactions were not visually verified.

## Questions to consider

Should unfinished POS drafts survive mode changes and navigation? Should completion wait for Next sale so printing remains available? Which Orders filters do staff actually use most often?
