---
target: "internal app: shell, dashboard, Orders and POS"
total_score: 27
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 1
target_identity: "file:C:\\Users\\Tillo\\BSU\\PRINTSYNC\\frontend\\src\\app\\AppRouter.tsx"
target_fingerprint: "sha256:f3e7f73917861201f955e45745a436673b030d5b5d5a19e610babf345fd7d3ee"
target_path: "C:\\Users\\Tillo\\BSU\\PRINTSYNC\\frontend\\src\\app\\AppRouter.tsx"
timestamp: 2026-10-31T02-36-31Z
slug: frontend-src-app-approuter-tsx
---
Method: dual-agent (A: /root/critique_latest_a · B: /root/critique_latest_b)
# PRINTSYNC critique
Authenticated findings are provisional source evidence; browser inspected login and support disclosure.
| Heuristic | Score |
|---|---:|
| Status | 3 |
| Real-world fit | 3 |
| Control | 2 |
| Consistency | 3 |
| Prevention | 3 |
| Recognition | 3 |
| Efficiency | 3 |
| Minimalism | 3 |
| Recovery | 3 |
| Help | 1 |
| Total | 27/40 Acceptable |
Specificity: print-job urgency, production versus retail, printing costs and branch scope provide product-specific behavior. Shared visual language is restrained and conventional.
Strengths: actionable dashboard; persistent checkout retry safeguards; explicit next-sale ending.
Priorities:
- [P1] Below xl the full catalog precedes the basket. POSPage.tsx:389 and POSCatalog.tsx:386. Add persistent Review basket action or catalog/cart switch. Command: adapt.
- [P2] Recovery lacks saved time, customer, items and total. POSPage.tsx:385. Add draft preview. Command: clarify.
- [P2] Recovery passes a no-op onClose while Modal renders close and Escape affordances. POSPage.tsx:385. Provide Decide later or a mandatory-choice dialog without dead dismissal. Command: harden.
- [P2] Drafts older than 24 hours silently disappear. usePOSCart.ts:149. Explain retention and provide an expired-draft notice. Command: harden.
Cognitive load: task grouping helps; narrow catalog traversal and unidentified recovery increase memory burden.
Emotional journey: dashboard orientation and checkout reassurance work; recovery ambiguity remains the low point.
Personas: cashier needs reachable basket; keyboard user encounters dead close; new staff cannot identify a draft or its lifetime.
Minor: production pipeline copy is technical; cart removal target needs touch verification; storage failure offers no durable alternative.
Detector: four overused-font warnings index.css:22,30,38,46; two intentional font families with language subsets, no demonstrated usability defect.
Questions: Should the narrow layout use a persistent basket action or a catalog/cart switch? Should expired drafts remain available for explicit recovery?
