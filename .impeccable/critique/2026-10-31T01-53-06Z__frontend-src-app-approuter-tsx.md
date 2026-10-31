---
target: "internal app: shell, dashboard, Orders and POS"
total_score: 26
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 0
target_identity: "file:C:\\Users\\Tillo\\BSU\\PRINTSYNC\\frontend\\src\\app\\AppRouter.tsx"
target_fingerprint: "sha256:f3e7f73917861201f955e45745a436673b030d5b5d5a19e610babf345fd7d3ee"
target_path: "C:\\Users\\Tillo\\BSU\\PRINTSYNC\\frontend\\src\\app\\AppRouter.tsx"
timestamp: 2026-10-31T01-53-06Z
slug: frontend-src-app-approuter-tsx
---
Method: dual-agent (A: /root/fresh_design · B: /root/fresh_detector)

# PRINTSYNC internal app critique

Target: frontend/src/app/AppRouter.tsx, representing the internal shell, dashboard, Orders and POS. Login was browser-inspected; authenticated screens are source-evidenced and provisional because the API was unavailable.

## Design health

| # | Heuristic | Score | Key issue |
|---|---|---:|---|
| 1 | Visibility of system status | 3/4 | Loading and error states are explicit |
| 2 | Match with real world | 3/4 | Print jobs, deadlines, branches, stock and payments shape flows |
| 3 | User control and freedom | 3/4 | Better checkout and modal control; draft cannot survive abrupt reload |
| 4 | Consistency and standards | 3/4 | Shared controls and vocabulary |
| 5 | Error prevention | 3/4 | Confirmation and transaction safeguards |
| 6 | Recognition rather than recall | 2/4 | Nine equal-level admin navigation choices |
| 7 | Flexibility and efficiency | 3/4 | Useful filters and deliberate POS shortcut |
| 8 | Aesthetic and minimalist design | 3/4 | Cleaner Orders toolbar; generic visual identity |
| 9 | Error recovery | 2/4 | Crash screen offers Reload and exposes a raw error |
| 10 | Help and documentation | 1/4 | No clear in-app help route found |
| **Total** | | **26/40 — Acceptable** | |

## Design specificity

The daily-work structure is grounded in IC Printing Services: due and overdue jobs, pickup, custom orders, branch scope, artwork and payment reconciliation. The visible login is generic. Four overused-font detector warnings in frontend/src/index.css (22, 30, 38, 46) represent two deliberately self-hosted families and language subsets, not four independent defects. The browser overlay flagged the bordered login error alert as nested-cards; its alert role makes this a likely contextual false positive. The overlay was verified in a fresh Zen tab, though no dedicated Human tab was available.

## Overall impression

The operational workflows have improved since the last critique. Mode switching confirms before discarding, dialogs manage focus, checkout uses Ctrl/Cmd+Enter without taking over focused controls, the success panel remains until Next sale, and Orders puts secondary filters behind More filters. The next opportunity is staff orientation and recovery from interrupted work or application failure.

## What's working

- Dashboard source leads with actionable due-today, overdue, pickup and open-job work.
- POS protects an in-progress basket on mode change and keeps success and printing available until the cashier moves on.
- Orders keeps search and status visible while disclosing secondary filters and selected-order actions only when needed.

## Priority issues

1. **[P2] Nine flat admin navigation peers.** Daily counter work, reporting and configuration compete at one level (frontend/src/shared/constants/navigation.ts:48). Group by task, keeping Orders and POS immediately reachable. Suggested command: $impeccable layout.
2. **[P2] POS draft lives only in memory.** Draft map and beforeunload warning (frontend/src/features/orders/hooks/usePOSCart.ts:138) cannot recover work after a crash or forced refresh. Persist unfinished drafts per user and branch and offer explicit restore or discard. Suggested command: $impeccable harden.
3. **[P2] Crash screen exposes raw exception and promises Reload will restore a clean state.** Persistent faults can recur (frontend/src/shared/components/feedback/ErrorBoundary.tsx:96). Give plain recovery guidance, disclose diagnostics on demand, and avoid an unfounded recovery promise. Suggested command: $impeccable harden.
4. **[P2] Authenticated page title is a span.** Use an h1 with the same styling for screen-reader heading navigation (frontend/src/app/layout/AppLayout.tsx:479). Suggested command: $impeccable audit.

## Cognitive load

Login has one clear task and the Orders toolbar now uses progressive disclosure. The remaining failure is chunking/minimal choices in the nine-item admin rail: daily tasks and occasional administration have equal prominence. The authenticated layout is source-only evidence.

## Emotional journey

Login is calm but a session-check error can appear before sign-in. Dashboard source promises a strong first-shift orientation. Checkout's persistent receipt action gives a clear ending. The crash screen creates the remaining recovery valley by presenting a technical message and one Reload button.

## Persona red flags

- Alex, frequent cashier: nine equal rail choices slow navigation between Orders and POS; forced refresh can destroy an unfinished basket.
- Sam, screen-reader user: the authenticated page title is not a heading; crash diagnostics are exposed as primary content.
- Jordan, new staff member: generic login and no visible help route give little confirmation this is the right shop system.

## Minor observations

- A short IC Printing Services cue on login would ground the generic initials/welcome treatment.
- The session error already advises staff to try signing in, but has no direct help contact.
- Four font warnings and the nested-alert overlay should not drive cosmetic changes alone.
- Authenticated layouts, focus behavior and populated transaction states need live verification with a working API.

## Questions to consider

- Could the rail follow the print-job lifecycle, with administration separated from daily work?
- What should staff do when Reload fails again?
- Should a forced refresh offer to restore an unfinished sale?
