# PRINTSYNC UI/UX Improvement Plan

**Status:** Active

**Scope:** Existing PRINTSYNC web app for IC Printing Services' admin/owner and staff. Preserve current functionality, workflows, and business rules.
**Working branch:** `codex/ui-ux-improvement`

## Initial Assessment

- The product is a React 19, TypeScript, Vite, and Tailwind 4 SPA backed by an Express API and Supabase. The repo also serves a separate public `/welcome` page and contains a shared UI kit, visual-language gate, and synthetic-fixture responsive Playwright suite.
- Existing UI conventions include self-hosted Geist fonts, semantic Espresso color tokens, light/dark modes, shared buttons, forms, tables, modals, alerts, skeletons, and error/empty states. Reuse these rather than introduce a competing system.
- The authenticated shell provides a responsive sidebar/drawer, page title toolbar, connection state, and a scrolling content region. POS has a dedicated full-height layout.
- The main routes are Dashboard, Orders and Order Detail, Inventory (including Designs), Point of Sale, Customers, Analytics (summary, sales, product trends, forecast, and three histories), Users, Audit Log, Settings, Login, and `/welcome`.
- Earlier source-led UI reviews rated the general interface 27/40 and noted that page control placement and hierarchy vary between the shell, Analytics, and Inventory; minimized navigation depends on hover titles; and contextual explanations are limited. Authenticated visual coverage and full accessibility conformance were not established by those reviews.
- Current source inspection found a branch-context regression relative to the previously agreed behavior: Analytics originally stored branch scope only in React state, and sidebar links did not carry it between routes. Inventory also carried the parameter without applying it to its API request. The frontend now applies branch scope to stock reads and keeps cross-branch stock read-only; server writes remain tied to the caller's branch.
- Existing responsive coverage exercises the shell and inventory at 320, 390, 768, 1023, 1024, and 1440px; dashboard chart labels at phone widths; touch order/calendar/POS flows; an inventory form in short landscape; an analytics chart data view; and welcome/login in short landscape. It does not render every route or every major modal/table at multiple breakpoints.
- No authenticated live visual inspection was available during this initial source review. Production interactions and real data writes are outside the safe synthetic-fixture suite and must only be checked against a confirmed disposable/test stack.

## Identified Issues and Improvements

| Priority | Finding | Affected areas | Planned response |
| --- | --- | --- | --- |
| Resolved P1 | Branch scope was not URL-backed or consistently retained through Analytics and sidebar navigation. | Dashboard, Orders, Inventory, Analytics, sidebar links | Analytics is URL-backed; sidebar destinations retain scope; POS remains assigned-branch-only. Inventory applies the scope and makes cross-branch reads view-only. |
| Resolved P1 | Inventory branch context was present in the URL but ignored by its read request, and cross-branch rows had no ownership in the response contract. | Inventory API, shared inventory type, stock list/gallery | Apply the URL scope to list reads, expose branch ownership, show the branch on read-only item details, and prevent cross-branch edits. |
| Resolved P1 | Branch scope control was subtle on Dashboard, hidden in Orders filters, and placed in separate cards on Analytics and Inventory. | Dashboard, Orders, Analytics, Inventory | Place the same labeled branch scope bar ahead of page content across these four head-office views; keep POS, Retail Sales, and Archived Records behavior intact. |
| Resolved P2 | Dashboard and Inventory hid branch scope while loading or after an initial data error. | Dashboard, Inventory | Keep the scope control in the same position above loading placeholders and error feedback. |
| Resolved P2 | Inventory discarded already loaded rows and toolbar after a failed refresh, without identifying them as stale. | Inventory stock list and gallery | Keep the last successful data and controls visible; announce that the shown stock is the last loaded result. |
| Resolved P2 | Several other list pages retain rows after a failed refresh but do not visibly say those rows may be stale. | Customers, Users, Orders, Audit Log, Insight History | Show a concise stale-data warning while preserving the last loaded rows and existing initial-load error states. |
| Resolved P2 | Audit Log action and record filters had no accessible names and sat in a separate, non-wrapping toolbar group. | Audit Log toolbar | Give both filters descriptive accessible names and put search, refresh, and filters in one wrapping toolbar; verify at phone, tablet, and desktop widths. |
| Resolved P2 | Keyboard focus entered the optional image upload before the required material name in the Add Stock dialog. | Inventory create/edit form | Move initial dialog focus to the required Material Name field and verify dismissal restores focus to the trigger. |
| Resolved P2 | The Create User dialog opened with focus on its close control instead of the required identity field. | User create/edit form | Move initial focus to Staff identity; verify form action reachability, viewport fit, Escape, and focus return across phone, tablet, and desktop widths. |
| Resolved P2 | Customer create/edit dialogs allowed Escape, backdrop, or close-icon dismissal during an in-flight save, even though Cancel was disabled; a later server refusal could lose entered values and hide the recovery message. | Customer create/edit form | Keep the dialog open while saving, show save-in-progress feedback, and verify an in-flight refusal preserves the form and announces the error. |
| Resolved P2 | User create/edit dialogs allowed Escape or backdrop dismissal during an in-flight save even though Cancel was disabled, risking loss of entered values before a server refusal. | User create/edit form | Block dialog dismissal while saving and verify a refused synthetic save preserves the fields and announces the error. |
| Resolved P2 | The required Customer name field accepted whitespace-only input in the browser even though the API trims names and rejects an empty result. | Customer create/edit form | Reject whitespace-only names with an accessible native validation message before sending a request. |
| Resolved P2 | Design create and edit dialogs opened with focus on the file chooser or close control rather than the required design name. | Design Repository create/edit dialogs | Focus Design Name first and verify responsive action access and focus return. |
| Resolved P2 | A failed company identity save placed its error under the Business logo uploader, obscuring which setting failed and where to recover. | Settings business identity panel | Keep identity save/reset errors beside the identity controls and verify with a refused synthetic save. |
| Resolved P1 | Order detail listed In Production before Designing, although the shared lifecycle and backend ordering place Designing first. This could move an In Production order backward when staff chose “next phase.” | Orders phase progress and confirmation | Reuse the shared phase lifecycle for progress and movement directions; verify adjacent labels and safe keyboard dismissal without writing. |
| Resolved P2 | Order phase navigation arrows used 28px icon buttons on narrow screens, making adjacent lifecycle controls difficult to tap during shop-floor work. | Order detail phase controls | Keep compact desktop sizing and enlarge both phone targets to 44px; verify rendered dimensions at phone widths. |
| Resolved P2 | The order date-move confirmation opened on the close icon; dismissing it could restore focus to a Move control that was intentionally removed with its day dialog. | Orders calendar date-move confirmation | Focus the safe Cancel action and verify Escape returns focus to the originating calendar day. |
| Resolved P2 | The Inventory file chooser fell below 44px on phones and lacked an accessible name; its optional image preview occupied most of the first form viewport. | Inventory create/edit dialog | Associate the visible “Item Image” label with the chooser, enforce a 44px touch target, and constrain the square preview on phones while keeping the required fields and footer reachable. |
| Resolved P2 | Generated Insight detail modal passed a raw pixel value as a CSS class, so its intended 640px maximum was not applied. | Analytics Insight History detail dialog | Use the valid arbitrary max-width utility and verify rendered phone and desktop dimensions. |
| Resolved P2 | Analytics report names differed between the shell title, report card, and history return link; “Product Trend Identification” also used unnatural wording. | Analytics sales, product trends, inventory forecast, and histories | Use the same concise report name at the shell, card, and return link; keep the Inventory qualifier in Forecast titles. |
| Resolved P2 | Shared card headings rendered as `h3` directly beneath page-level `h1` titles, skipping the second heading level across Dashboard, Analytics, and Settings. | Shared CardTitle and content cards | Render shared card headings as `h2`, keep nested summaries at `h3`, and verify representative screens at phone and desktop widths. |
| Resolved P2 | Order Detail section labels used `h4` directly beneath the customer `h2`, skipping the section heading level. | Order Detail specifications, notes, visual assets, phase, payment | Render order sections as `h3` and verify the shell title, order identity, and section headings in the route scan. |
| Resolved P2 | POS checkout success feedback used an `h4` directly beneath the page `h1`, skipping the intervening section levels. | POS checkout completion state | Render the success title as `h2` and assert its level inside the live status region in the synthetic payment flow. |
| Resolved P2 | The post-phase customer contact prompt opened with focus on the redundant close icon instead of its completion action. | Order Detail contact prompt | Focus the existing Done action and verify the no-contact recovery state after a successful synthetic phase update. |
| Resolved P2 | The Job Ticket could be printed before payment history loaded, and a failed read silently omitted payment method/change detail; its action was also labeled “Print Order Summary.” | Order Detail Job Ticket dialog and shared printable document | Show loading and retry states, mark unavailable payment detail on a ticket printed after a failed read, and label the action “Print Job Ticket.” |
| Resolved P2 | A populated calendar day dialog opened with focus on its close icon, making keyboard users tab before reaching the first job. | Calendar day workload dialog | Focus the first job row on open and verify keyboard entry before its existing move action. |
| Resolved P2 | POS item details opened on the close icon, and the first quantity stepper action was Decrease, which removes a one-item cart line. The quantity value also lacked a visible keyboard focus ring. | Shared Stepper in POS item details | Focus the neutral quantity value on open, add the shared focus-ring treatment, and verify Escape returns to the cart line trigger. |
| Resolved P2 | The Users Image View opened edit forms through a pointer-only profile-details container, leaving keyboard users unable to edit a card. | Users Image View | Make the existing edit action a native button with visible focus and verify Enter activation and Escape focus return. |
| Resolved P2 | Design Repository Image View opened edit forms through a pointer-only details container, leaving keyboard users unable to edit a design. | Design Repository Image View | Reuse a shared image-card action button and verify focus, Enter activation, and Escape focus return. |
| Resolved P2 | The shared DateField's day, month/year, and navigation targets rendered below the 44px phone touch standard, and switching its month/year view could drop keyboard focus so Escape closed the enclosing order dialog. | Shared DateField used by POS, Orders filters, and calendar rescheduling | Enlarge phone controls while keeping the popup inside the viewport; move focus to the selected month/year and return to the input on Escape. |
| Resolved P2 | Sales comparison showed Difference and Growth but did not say which timeline was the baseline or how to read the change. | Analytics Sales Performance | Explain that Timeline A is the baseline and the two change measures compare Timeline B against it. |
| Resolved P2 | Responsive browser coverage did not confirm page identity, page overflow, or runtime exceptions across all admin routes. | Dashboard, Orders variants/detail, Inventory/Designs, POS, Analytics and histories, Customers, Users, Audit Log, Settings | Add a synthetic route scan at phone, tablet, and desktop widths; keep separate focused checks for individual interactions and layout modes. |
| Resolved P2 | Dashboard refresh was represented only by an icon beside date/update context, making its routine action visually easy to miss. | Dashboard context line | Show a compact icon and visible “Refresh” label while retaining the accessible name and existing refresh behavior. |
| Resolved P2 | Orders list controls were only 26–29px high on phones, below the 44px touch target used in the responsive review. | Custom Orders, Retail Sales, Archived Records toolbars | Increase the existing view, search, filter, refresh, list-switch, and new-order targets to at least 44px on small screens; retain compact desktop sizing. |
| Resolved P2 | Customer and stock/design toolbars and Customer form controls used 28px fields or icon buttons on phone layouts. | Customers, Inventory list/gallery, Design Repository, Customer create/edit form | Apply 44px minimum touch dimensions on small screens and verify both list shapes and form actions without changing the workflows. |
| Resolved P2 | Inventory and Design Repository actions depended on hover titles for their visible meaning; phone users saw only refresh, delete, and add icons. | Inventory stock list/gallery and Design Repository toolbars | Preserve compact desktop icon controls and show short action labels on narrow screens; verify labels, touch size, and page width across all three surfaces. |
| P1 | Page hierarchy and control placement differ across modules; Inventory has several competing surface/view/filter/action controls. | Dashboard, Orders, Inventory, Analytics, Customers, Users, Audit, Settings | Inspect page headers and action rows, then standardize the location and spacing of context, filters, primary actions, and content without weakening task-specific workflows. |
| Resolved P2 | Minimized desktop navigation relied on native hover titles, which did not reliably expose labels to keyboard users. | App shell/sidebar | Use the shared portal tooltip for both hover and keyboard focus; keep accessible link names and the labeled mobile drawer. |
| P2 | Analytics measures and consequential settings choices have limited contextual help. | Analytics, POS, Settings | Add short explanations where they reduce uncertainty, after inspecting current labels and workflows. VAT and currency defaults are now explained; Analytics/POS guidance remains to review. |
| P2 | Existing responsive checks cover important flows but not all routes, long content, tables, dialogs, and page controls across device classes. | All routed pages and shared components | Expand or reuse targeted synthetic-fixture checks as implementation work exposes gaps; avoid real-data or production writes. |
| P2 | User-visible state and keyboard behavior have not been comprehensively verified across all pages and roles. | Shared feedback, forms, tables, dialogs, menus | Review loading, empty, error, disabled, focus, and recovery states; repair concrete defects and verify through source and browser tests. |
| P2 | Customers, Users, and Audit Log reported “no matches” even with no active search; Users' table and gallery also used different empty-state detail. | Customers, Users table/gallery, Audit Log | Distinguish a genuinely empty list from a filtered no-match state and keep both user views consistent. |

## Pages, Modules, and Reusable Components

- **Application shell:** `AppRouter`, `AppLayout`, `AppSidebar`, page toolbar, branch context, connection status, notifications, account menu.
- **Daily work:** Dashboard, Orders list/calendar/detail, POS, Inventory and its stock/design surfaces, Customers.
- **Oversight:** Analytics summary, sales performance, product trends, forecast, insight histories, Audit Log.
- **Administration:** Users and Settings.
- **Entry surfaces:** Login and `/welcome`.
- **Shared UI:** buttons/links, form controls, dropdowns, tables, cards, stat tiles, badges, pagination, modals, skeletons, alerts, empty/error states, icons, and responsive navigation drawer.

## Responsiveness Review Matrix

| Range | Main checks |
| --- | --- |
| 320–390px phone | No page-level horizontal overflow; drawer and touch targets; table/list alternatives; readable long names and IDs; forms and dialogs; POS basket/catalog transitions. |
| 768–1023px tablet | Navigation transition; multi-column cards and charts; dense toolbars; calendar and modal reachability; portrait and short landscape. |
| 1024–1279px compact desktop | Sidebar/content balance; analytics controls; table and card widths; POS transition near its breakpoint. |
| 1280–1440px+ desktop | Full information hierarchy; data density; chart/table scanability; consistent page gutters and action placement. |

Avoid merely shrinking desktop layouts. Keep long identifiers, names, labels, and amounts understandable, and ensure keyboard focus remains visible and reachable.

## Design and Accessibility Direction

- Retain the product's existing theme, semantic tokens, Geist typography, component library, and familiar shop-floor patterns.
- Establish consistent page-level hierarchy: screen title, scope/context, filters, primary action, then content. Keep dedicated POS behavior appropriate to a cashier's till.
- Use shared controls and feedback patterns instead of duplicating module-specific variants.
- Preserve visible focus, keyboard access, meaningful labels, sufficient target sizes, and understandable status/error messaging. Evaluate contrast and zoom during rendered review; no formal conformance claim is made without a complete audit.

## Phases and Tasks

### Phase 0 — Baseline and plan

- [x] Confirm clean starting tree and create a `codex/` feature branch.
- [x] Inspect repository structure, routes, roles, shared UI conventions, product docs, prior critique findings, and current responsive coverage.
- [x] Record product context in `PRODUCT.md` from repository facts and user confirmation.
- [x] Create this persistent plan and identify the current branch-scope regression.
- [ ] Continue source and rendered inspection of page toolbars, forms, tables, dialogs, and feedback components before each implementation group.

### Phase 1 — Preserve scope and navigation context

- [x] Make Analytics branch scope URL-backed and preserve it in nested screens/history navigation.
- [x] Preserve branch scope through sidebar navigation for Dashboard, Orders, Inventory, and Analytics.
- [x] Apply Inventory branch scope to reads, expose row ownership, and keep combined/other-branch inventory read-only.
- [x] Keep POS fixed to the signed-in cashier's assigned branch; verify its sidebar destination remains `/pos` without a branch query.
- [x] Add synthetic-fixture browser checks for dashboard order links, sidebar navigation, selected-branch API requests, analytics picker changes, and report return paths.

**Phase 1 verification (November 7, 2026):** `npm --prefix frontend run test:responsive` passed 20/20; `npm run check:full` passed; `impeccable detect --json` returned no findings. A synthetic browser check verifies combined/other-branch read-only behavior, displays row ownership, and confirms the caller's own branch retains management actions. POS remains fixed to the cashier's assigned branch. No real database writes were exercised.

### Phase 2 — Shared hierarchy and navigation usability

- [x] Compare branch-scope placement across Dashboard, Orders, Inventory, and Analytics.
- [x] Align Analytics report card headings, toolbar titles, and history return links.
- [x] Keep shared content-card headings in the correct semantic order beneath the shell page title.
- [x] Explain the baseline direction of Sales Performance Difference and Growth measures.
- [x] Use one shared, visible branch-scope bar across those views while retaining their page-specific filters and actions.
- [x] Keep branch scope available through Dashboard loading and Inventory loading/error feedback.
- [x] Preserve loaded Inventory rows and actions after refresh errors, with a clear stale-data message.
- [x] Review compact navigation keyboard and touch discoverability; expose minimized link labels on hover and focus.
- [ ] Compare page title, other context, filter, and primary-action rows across daily work, oversight, and administration pages.
- [ ] Implement further reusable refinements that establish predictable placement and spacing.

**Phase 2 progress (November 7, 2026):** Head-office branch scope now sits in a consistently labeled row above page content on Dashboard, custom Orders, Inventory, and Analytics. It is not rendered for POS, Retail Sales, Archived Records, or staff. Synthetic responsive checks verify the control and visible label at 320, 768, and 1280px across the four views, confirm no horizontal overflow, confirm staff do not see the control, and confirm Dashboard and Inventory preserve it during loading/error states. Inventory and five additional list pages retain loaded rows and label them as last loaded after refresh errors. The suite subsequently grew to 31 checks with Audit Log toolbar coverage.

**Analytics report naming (November 7, 2026):** Sales Performance, Product Trends, and Inventory Forecast now use the same concise name in the shell title and report card; history return links and the Inventory Forecast history title use that same naming. The synthetic admin route scan checks card-to-shell title agreement for all three reports at phone, tablet, and desktop widths. All 66 responsive Chromium checks and `npm run check:full` pass; the Impeccable detector reports no findings in the changed UI targets.

**Shared card heading order (November 7, 2026):** `CardTitle` now renders an `h2`, placing Dashboard, Analytics, and Settings section headings directly below the shell's page-level `h1`. The nested Settings “Current Defaults” heading remains `h3`. Synthetic checks verify the sequence at 320px and 1280px; all 67 responsive Chromium checks and `npm run check:full` pass. Impeccable reports no findings for the changed component.

**Sales comparison guidance (November 7, 2026):** The Sales Comparison Chart description now identifies Timeline A as the baseline and says Difference and Growth measure Timeline B against it. The admin route scan verifies the explanation appears with its report at phone, tablet, and desktop widths. All 67 responsive Chromium checks and `npm run check:full` pass; Impeccable reports no findings in the changed UI targets.

**Order Detail heading order (November 7, 2026):** The customer name remains the record's `h2`; Job Specifications, Production Notes, Visual Assets, Work Phase, and Payment History now use `h3` section headings instead of jumping to `h4`. The admin route scan verifies the section hierarchy at phone, tablet, and desktop widths. All 67 responsive Chromium checks and `npm run check:full` pass; Impeccable reports no findings in the changed components.

**POS completion heading order (November 7, 2026):** Checkout completion now uses an `h2` success title beneath the POS page title, within its existing live status region. The synthetic payment-refusal-and-retry flow verifies the heading level and status announcement; all 67 responsive Chromium checks and `npm run check:full` pass, and Impeccable reports no findings for the changed targets. Payment and retry behavior remain unchanged.

**Order contact prompt focus (November 7, 2026):** After a successful phase change, the Contact the Customer prompt now focuses its existing Done action rather than the close icon. The synthetic phase flow verifies focus, the explicit no-contact recovery message, and Escape dismissal without backend writes. All 67 responsive Chromium checks and `npm run check:full` pass; Impeccable reports no findings for the changed targets.

**Job Ticket payment-read recovery (November 7, 2026):** The ticket now waits for payment history before presenting printable content. A failed read shows a retry action and warns that payment method details are unavailable; if staff print anyway to keep production moving, the printed ticket carries that warning. Its action now says “Print Job Ticket.” Synthetic coverage exercises the pending read, failure, print-with-warning state, and successful retry. All 68 responsive Chromium checks and `npm run check:full` pass; Impeccable reports no findings for the changed targets.

**Calendar day keyboard entry (November 7, 2026):** A populated day dialog now focuses its first job row when opened, so staff can inspect or open the work without tabbing past the close icon. Empty days keep focus on the close control. The synthetic touch-rescheduling flow verifies both focus states before proceeding through the same move action. All 68 responsive Chromium checks and `npm run check:full` pass; Impeccable reports no findings for the changed targets.

**POS item details keyboard entry (November 7, 2026):** Item details now opens on the quantity value, so keyboard entry does not land on the decrement control that can remove a line at quantity one. The Stepper value button carries the shared visible focus ring. Synthetic coverage verifies initial focus, keyboard focus indication, viewport fit, and Escape focus return without changing the cart. All 69 responsive Chromium checks and `npm run check:full` pass; Impeccable reports no findings for the changed targets.

**Users Image View keyboard access (November 7, 2026):** Profile details now use a native edit button with a visible focus ring, preserving the existing edit workflow while exposing it to keyboard users. The focused synthetic check verifies phone-width fit, focus indication, Enter activation, initial form focus, and Escape focus return. All 70 responsive Chromium checks and `npm run check:full` pass; Impeccable reports no findings for the changed targets.

**Gallery edit keyboard access (November 7, 2026):** Users and Design Image Views now use the same shared image-card action button, with a visible keyboard focus ring and existing edit dialogs. Synthetic browser checks verify phone-width fit, Enter activation, initial form focus, and Escape focus return for both galleries. All 71 responsive Chromium checks and `npm run check:full` pass; Impeccable reports no findings for the changed targets.

**Shared DateField phone access (November 7, 2026):** Phone layouts now give the date input, day cells, month/year tiles, month navigation, and Today action 44px targets. The wider phone popup fits 320px and 390px viewports; selecting month/year views moves focus onto the selected tile, and Escape closes only the picker and returns focus to the date field. All 72 responsive Chromium checks and `npm run check:full` pass; Impeccable reports no findings for the changed targets.

**User save recovery (November 7, 2026):** The User create/edit dialog now blocks Escape, backdrop, and header dismissal while a save is pending, matching the existing disabled Cancel control. A deferred synthetic 409 check verifies the pending dialog stays open and staff name, email, and phone remain available after refusal, with the error announced; Escape then dismisses normally and restores focus. The focused check and all 73 responsive Chromium checks pass, as does `npm run check:full`; the suite uses synthetic responses and makes no user write.

**Inventory and Design touch action labels (November 7, 2026):** Refresh, Delete, Add Stock, and Upload Design now show text beside their icons at phone widths, while the compact desktop icon treatment and accessible names remain. Synthetic checks cover stock table, stock image grid, and Design Repository toolbars at 320px and 390px, including 44px targets and page overflow. All 67 responsive Chromium checks and `npm run check:full` pass; Impeccable reports no findings in the changed UI targets.

**Navigation progress (November 7, 2026):** Minimized links now use the shared portal tooltip on hover and keyboard focus. The browser test verifies both triggers and Enter navigation. Mobile continues to use the labeled drawer rather than the minimized rail. The full 22-check suite, npm run check:full, and Impeccable detector all passed after that change.

**Stale-list feedback progress (November 7, 2026):** Customers, Users, Orders, Audit Log, and Insight History now retain their last loaded rows and show an inline stale-data warning after refresh failures. Existing blocking errors remain for pages without loaded data. A synthetic browser test covers all five modules; the full 25-check suite and `npm run check:full` passed, and Impeccable detection returned no findings. The checks use synthetic data and do not exercise backend writes.

**Audit toolbar progress (November 7, 2026):** Audit filters now have programmatic names and share a wrapping toolbar with search and refresh. Synthetic Chromium checks select both filters and confirm no page overflow at 320, 390, 768, 1023, 1024, and 1280px. After this change, the complete 31-check suite, full repository checks, production build, and Impeccable detection pass.

**Inventory form keyboard progress (November 7, 2026):** The Add Stock dialog now moves initial focus to the required Material Name field rather than the optional image upload. A browser check verifies focus entry, Escape dismissal, and focus restoration to the trigger on a phone viewport. All 32 responsive checks, `npm run check:full`, and Impeccable detection pass.

**Insight detail dialog progress (November 7, 2026):** Corrected the malformed `maxWidth="640px"` class to `max-w-[640px]`. Focused synthetic browser checks verify the dialog is responsive at 390px and capped near 640px on desktop. All 34 responsive checks, `npm run check:full`, and Impeccable detection pass.

**Admin route scan progress (November 7, 2026):** Added synthetic Chromium coverage for 20 administrative routes and view variants at 320px, 390px, 768px, 1024px, 1280px, and 1440px. Each route must expose its expected page title, avoid page-level horizontal overflow, and produce no uncaught page errors. Scans run as separate phone, tablet, and desktop tests to keep per-test execution within its timeout. Login/welcome, staff workflows, and specific modal interactions remain covered by separate focused checks.

**Staff route and access scan (November 7, 2026):** The existing route scan covered admins, while staff checks focused on individual workflows. Added a synthetic scan of all six staff-accessible routes at 320px, 390px, 768px, and 1280px, checking page identity, no horizontal overflow, hidden admin-only navigation, and no uncaught runtime errors. Direct Analytics, Users, Audit Log, and Settings URLs return to the staff account's first permitted page, Orders. The focused scan and all 62 responsive Chromium checks pass; `npm run check:full` passes.

**Customer form focus (November 7, 2026):** Customer create and edit dialogs now focus the required Full name field rather than the shared close control. Synthetic coverage checks dialog bounds at 320px, 768px, and 1280px, then verifies Escape closes each dialog and restores focus to the Add Customer trigger or the customer record that opened it. The focused check and all 63 responsive Chromium checks pass, `npm run check:full` passes, and Impeccable reports no findings for the changed page.

**POS customer-detail focus (November 7, 2026):** The counter's Customer details dialog now opens with its customer search/type field focused, so staff can immediately find an existing contact or enter a walk-in name. The existing selector behavior opens its suggestions on focus. Synthetic coverage checks responsive bounds and page width at 320px, 390px, 768px, and 1280px, then verifies Escape closes the dialog and restores focus to the basket trigger. The focused check and all 64 responsive Chromium checks pass, `npm run check:full` passes, and Impeccable reports no findings for the selector.

**Calendar month-jump focus (November 7, 2026):** The month picker now initially focuses the currently displayed month instead of the previous-year arrow. Its current-month button retains `aria-current`, and the month remains the first keyboard choice. Synthetic coverage checks the dialog at 320px, 768px, and 1280px, plus Escape focus return to the calendar title. The focused check and all 65 responsive Chromium checks pass; `npm run check:full` passes, and Impeccable reports no findings for the dialog. The first full run had one transient minimized-navigation tooltip failure; it passed in isolation and in the clean full rerun.

**POS design selection focus (November 7, 2026):** When reusable templates are available, the Select Design Template dialog now focuses the first card instead of the close control; with no templates, the modal continues to use its default close focus alongside the existing empty state. Synthetic coverage follows the cashier flow into a custom order and checks the first template, responsive bounds, Escape, and focus return at 320px, 768px, and 1280px. The focused check and all 66 responsive Chromium checks pass; `npm run check:full` passes, and Impeccable reports no findings.

**Dashboard action hierarchy progress (November 7, 2026):** Dashboard refresh now pairs its existing icon with a visible “Refresh” label, visually separating the action from the date and last-updated context. The existing accessible name and refresh callback remain unchanged. The 35-check responsive suite and `npm run check:full` pass; Impeccable detection reports no findings for the changed component. Device-level and live-data visual checks remain part of the broader review.

**Customer form recovery (November 7, 2026):** Synthetic phone-width checks delay the create response to verify Escape cannot dismiss the dialog while saving, the “Saving customer…” status appears, and a refused response preserves name and phone values. A separate edit refusal returns an API error while retaining the edited name and phone for correction. Whitespace-only names now fail native constraint validation with a clear message before a create/update request is sent, matching the API’s trimmed-name requirement. The modal hides its close button and disables all dismissal paths while the write is pending; after it resolves, normal dismissal returns. Focused checks and the full 59-check responsive suite pass; `npm run check:full` passes, and Impeccable finds no issues in the Customer page.

**Calendar date-move recovery coverage (November 7, 2026):** Added a synthetic phone-width case for a refused order-date `PATCH`. It verifies the server error is announced, the attempted date remains editable, and a corrected retry closes the confirmation dialog on success. The focused test passes; no business-rule or implementation change was needed. Other order mutation and confirmation failures remain in scope.

**Mobile calendar day coverage (November 7, 2026):** At 320px and 390px, synthetic browser checks confirm day cells meet the 44px minimum target, a populated day exposes its order, an empty day explains that no orders are present, and both dialogs fit the viewport. The rendered targets pass, so the grid layout needed no adjustment. Other mobile tables, forms, and dialog paths remain to be reviewed.

**Theme focus-ring coverage (November 7, 2026):** Synthetic browser checks focus the Inventory refresh control and confirm `:focus-visible` plus a computed ring in explicit light and dark themes. Both pass; this verifies the ring is rendered, not full contrast conformance. Focus visibility across every control and theme still needs broader review.

**POS checkout recovery coverage (November 7, 2026):** Synthetic touch-workflow checks cover a declined payment, a committed sale whose response was lost, an unresolved payment status followed by retry, and an insufficient-stock refusal. They confirm staff are warned not to ring up an already committed sale, an unconfirmed retry preserves the same idempotency key and item payload, and stock shortfalls identify the affected line and refresh the catalogue. These checks use intercepted API responses and make no real writes. Other forms, dialogs, tables, and staff workflows remain to be reviewed.

**Orders mobile toolbar targets (November 7, 2026):** Source and rendered review found the list switch and toolbar controls were 26–29px high on phones. At 320px and 390px, the switch options, view picker, search, status filter, More filters, refresh, and New order now render with at least 44px target height and no page overflow. A 390px browser capture confirmed the four-row wrapping remains readable; desktop sizing is unchanged. Both focused checks and all 49 responsive checks pass; `npm run check:full` passes and Impeccable detection reports no findings on the changed controls. Other order dialogs, calendar controls, and mobile surfaces remain to be reviewed.

**Customer and Inventory phone targets (November 7, 2026):** The Customers toolbar buttons and form controls, Inventory table/gallery toolbars, Design Repository toolbar, and shared Stocks/Designs switch now use 44px minimum control dimensions on phones. At 320px and 390px, synthetic browser checks cover every listed field/action, switching between stock table and image views, the Designs repository toolbar, and page overflow. Rendered 390px captures confirm the customer form and inventory toolbar remain readable. All 51 responsive checks pass, `npm run check:full` passes, and Impeccable detection returns no findings on the changed UI. These checks use synthetic API fixtures.

**Inventory form phone layout (November 7, 2026):** Rendered review showed the optional image placeholder and file chooser consumed much of the first viewport. The square preview is now capped to `min(60vw, 220px)` on phones and remains unchanged at wider widths. The visible Item Image label now names the file input, which also receives the shared 44px minimum for coarse pointers and narrow viewports. At 320px and 390px, checks verify preview bounds, accessible name, chooser size, Material Name focus, reachable submit action, Escape dismissal, and trigger focus restoration; the existing short-landscape save test still passes. All 52 responsive checks and `npm run check:full` pass. Impeccable reports only existing overused-font warnings on untouched Geist declarations in `index.css`; Geist remains the established product font.

**Settings defaults guidance (November 7, 2026):** Added concise help explaining that the VAT default seeds new POS carts and staff can adjust a cart's rate, while the currency symbol changes displayed labels without converting values. Synthetic browser checks confirm both descriptions remain visible without horizontal overflow at 320px, 390px, and 1280px. The focused check, clean full 53-check responsive rerun, and `npm run check:full` pass. The first full run transiently showed the application error screen in both focus-ring cases; both passed on isolated and clean full reruns.

**Settings identity save recovery (November 7, 2026):** Source inspection found the company name/address save and reset handlers wrote their failures into the logo-upload error state, so a branding update refusal appeared beside the logo picker. Identity actions now keep their own error state beside Save identity/Reset default; logo upload feedback remains with the upload control. A synthetic 409 check at 390px confirms the error is associated with identity controls, absent from the logo area, and leaves both draft values intact. The full 58-check responsive suite and `npm run check:full` pass; Impeccable reports no findings for Settings.

**User form keyboard and responsive coverage (November 7, 2026):** The Create User dialog now focuses the required Staff identity field rather than its close button. Synthetic browser checks confirm the dialog fits at 320px, 768px, and 1280px, the Staff Page Access section is present, Create User can be brought fully into view, Escape closes the dialog, and focus returns to Add User. All 54 responsive checks pass when run after the repository build has completed; `npm run check:full` passes, and Impeccable detection reports no findings. Running the browser suite concurrently with `check:full` can race on the shared frontend build artifacts, so those commands were verified in separate runs.

**Design Repository dialog focus and reachability (November 7, 2026):** Both Upload New Design and Edit Design now place initial focus on the required Design Name field. Synthetic browser coverage checks panel bounds, visible submission actions, Escape dismissal, and focus restoration at 320px, 768px, and 1280px. All 55 responsive checks and `npm run check:full` pass; the browser suite runs after, and separately from, the production build to avoid a shared-artifact race.

**Order date-move confirmation focus (November 7, 2026):** The confirmation now opens on Cancel, the safe action. Escape closes it and restores focus to the calendar day that opened the workflow; the same synthetic test still verifies server refusal feedback, correction, and successful retry. The 55-check responsive suite and `npm run check:full` pass.

**Work-phase confirmation and ordering (November 7, 2026):** The shared order-detail fixture omitted `/order-payments/:id`, so its generic paginated fallback triggered the error boundary. Added the correct empty-array fixture response. The detail phase component also kept a local phase list that disagreed with shared `PHASE_LIFECYCLE`: In Production appeared before Designing and Delivered before Completed. It now reuses the shared order, so next/previous directions match the existing lifecycle and backend ordering. The confirmation opens on Cancel and Escape returns focus to the appropriate phase control. A focused check and all 56 responsive Chromium checks pass, as does `npm run check:full`; Impeccable reports no findings on either changed component. Synthetic API fixtures only; no phase write was made.

**Order phase touch targets (November 7, 2026):** Source inspection found both direction buttons inherited the shared 28px icon size. They now use 44px square targets below 640px while retaining desktop sizing. The phase browser check measures both controls at 320px and 390px and continues to verify the adjacent phase labels and focus return. The focused browser test passes at 320px, 390px, and 1280px; `npm run check:full` passes, and Impeccable reports no findings for the changed control.

**Profile-photo crop keyboard flow (November 7, 2026):** The nested crop dialog previously took initial focus on its header close button. It now focuses Cancel, the safe action that discards the pending selection without uploading. Responsive browser coverage at 320px, 390px, 768px, and 1280px checks crop panel bounds, keyboard zoom, Escape closing only the crop step, focus restoration to Choose photo, and no upload request on cancellation. The focused check and all 60 responsive Chromium checks pass; `npm run check:full` passes. Impeccable detection returns no findings for the changed component.

**Shared destructive-confirmation behavior (November 7, 2026):** Shared delete, archive, void, and undo confirmations now focus Cancel. While an action is pending, the dialog blocks Escape, backdrop dismissal, and the header close control along with disabling Cancel; if the server refuses the operation, the dialog remains open for a deliberate retry or dismissal. Synthetic coverage exercises a customer delete at 390px, including focus restoration and refusal recovery. The focused check and all 61 responsive Chromium checks pass; `npm run check:full` passes, and Impeccable reports no findings for the shared component.

### Phase 3 — Forms, tables, dialogs, and feedback

- [ ] Inspect representative create/edit forms, data tables, confirmations, menus, and responsive dialogs across modules.
- [x] Fix misleading empty-state copy on Customers, Users, and Audit Log; keep Users table and image view consistent.
- [x] Add synthetic browser coverage for empty and search-no-match states on those pages.
- [x] Ensure Inventory distinguishes branch scope and prevents cross-branch stock writes in the interface.
- [ ] Fix concrete inconsistencies in labels, validation, state feedback, focus handling, and error recovery.
- [x] Verify POS payment refusal keeps the checkout available and retries the same idempotent sale payload.
- [x] Focus customer search when the POS order details dialog opens; verify responsive bounds, no overflow, and trigger focus restoration.
- [x] Focus the first available template in the POS design selector and restore focus to its trigger after Escape.
- [x] Verify POS reconciles a committed sale after its response is lost and retains the same checkout for an unresolved retry.
- [x] Verify an insufficient-stock refusal identifies the short line and refreshes the catalogue.
- [x] Verify Customer create save failures announce the API error and preserve entered values for recovery in the open dialog.
- [x] Reject Customer names containing only whitespace before sending a create or edit request, matching the existing API constraint.
- [x] Verify calendar promise-date refusal is announced and can be corrected and retried from the same confirmation dialog.
- [x] Verify mobile calendar day targets and populated/empty day dialogs at 320px and 390px.
- [x] Focus the displayed month in the calendar's month-jump dialog and restore focus to its title trigger after Escape.
- [x] Focus the required Material Name field when Add Stock opens, then restore focus to its trigger when dismissed by Escape.
- [x] Focus the required Staff identity field when Create User opens; verify action reachability, Escape, and trigger focus restoration across phone, tablet, and desktop widths.
- [x] Focus the required Full name field in Customer create/edit dialogs and restore focus to each opener after Escape.
- [x] Focus Cancel in the profile-photo crop step; verify keyboard zoom, responsive bounds, Escape dismissal, trigger focus restoration, and no upload on cancellation.
- [x] Focus Cancel in shared destructive confirmations and prevent dismissal while a delete or undo is in flight; verify refusal recovery and focus restoration.
- [x] Focus Design Name in create and edit dialogs; verify action reachability, Escape, and trigger focus restoration across phone, tablet, and desktop widths.
- [x] Focus Cancel in the order date-move confirmation and restore focus to the originating calendar day when dismissed by Escape.
- [x] Use the shared order phase lifecycle for progress and next/previous movement; verify adjacent phase labels, Cancel focus, and Escape focus restoration.
- [x] Focus Done in the post-phase customer contact prompt; verify the no-contact fallback and Escape dismissal after a synthetic successful phase change.
- [x] Keep Job Ticket payment details accurate through loading, read failure, retry, and print fallback; use a task-specific print action label.
- [x] Focus the first job row in a populated calendar day dialog; keep empty-day dialogs on their close control.
- [x] Focus the neutral quantity control in POS item details and preserve a visible keyboard focus ring.
- [x] Make each Users Image View edit action keyboard-operable with visible focus and restore focus after Escape.
- [x] Reuse the image-card action for Design Image View edit access and verify its keyboard flow.
- [x] Make shared DateField controls touch-sized on phones and keep keyboard focus within the picker during view changes.
- [x] Keep the order phase direction buttons at least 44px on phone layouts without changing desktop sizing.
- [x] Keep the Inventory image chooser labeled and touch-sized and reduce the optional preview footprint on phones without hiding form actions.
- [x] Name the Audit Log filters for assistive technology and keep them operable in a wrapping toolbar at phone, tablet, and desktop widths.
- [x] Preserve stock-list access after a failed refresh and identify the retained data as last loaded.
- [x] Preserve loaded rows and show stale-data warnings after refresh failures on Customers, Users, Orders, Audit Log, and Insight History.
- [ ] Keep business rules and backend contracts unchanged.
- [x] Keep Orders list toolbar controls at least 44px high on phone layouts while preserving desktop sizing and actions.
- [x] Keep Customer create/edit fields and actions, plus Customers and stock/design toolbar controls, at least 44px high on phone layouts.
- [x] Show visible Refresh, Delete, and Add/Upload labels for stock and design toolbar actions on touch layouts.
- [x] Verify shared content-card heading levels below the shell page title on Dashboard, Analytics, and Settings.
- [x] Verify Order Detail uses the shell h1, customer h2, and h3 section headings.
- [x] Verify POS checkout completion uses a level-2 heading in the live status region.

### Phase 4 — Responsive and accessibility validation

- [ ] Review all routed surfaces at phone, tablet, compact desktop, and standard desktop widths using synthetic data where possible.
- [x] Scan all main admin routes and their primary view variants for correct page identity, page-level overflow, and runtime exceptions at 320px, 768px, and 1280px.
- [x] Extend the admin route scan through 390px, the 1024px navigation transition, and 1440px desktop.
- [x] Scan staff-accessible routes at phone, tablet, and desktop widths; verify admin-only navigation and deep-link guards.
- [ ] Check page-level horizontal overflow, text wrapping, touch targets, focus order, and keyboard operation.
- [x] Verify the shared toolbar button's keyboard focus ring is rendered in light and dark themes.
- [x] Verify Orders list toolbar control visibility, 44px touch target height, and page width at 320px and 390px.
- [x] Verify order phase direction labels and confirmation focus at 320px and 1280px using synthetic fixtures.
- [x] Verify order phase navigation touch targets at 320px and 390px.
- [x] Verify Customer and Inventory/Design controls at 320px and 390px, including list/gallery views and Customer form controls.
- [x] Verify shared DateField touch targets, popup bounds, and keyboard focus at 320px and 390px.
- [x] Verify Inventory form preview size, image-input name and touch height, save action reachability, and focus recovery at 320px and 390px.
- [ ] Extend the existing responsive suite for material gaps and run the relevant checks.
- [x] Add Audit Log responsive checks at 320, 390, 768, 1023, 1024, and 1280px for filter access, filtering behavior, and horizontal overflow.
- [x] Run `npm run check:full` and the responsive suite for the completed implementation slice(s).

### Phase 5 — Deployment readiness and handoff

- [x] Run the Impeccable detector once on the changed web UI targets and review its findings in context.
- [x] Confirm production builds and relevant checks pass; document any remaining visual or environment limitations.
- [ ] Inspect the final diff and working tree, commit coherent slices, and report the remaining scoped work.

## Validation Requirements

- Use the existing `npm run check:full`, `npm --prefix frontend run test:responsive`, and `impeccable detect --json` commands when their scope is relevant.
- Browser fixtures must stay on the dedicated loopback origins and use synthetic API responses. Test discovery is not a passing execution.
- Do not test mutating order, payment, inventory, or authentication flows against production. Any real write acceptance check requires a confirmed disposable local/test Supabase stack.
- Inspect keyboard behavior, visible focus, dialog reachability, responsive overflow, and loading/error states in the surfaces changed.
- Do not claim complete visual/accessibility coverage when authenticated rendering, supported devices, or a formal audit were unavailable.

## Deployment-Readiness Checklist

- [ ] High-priority findings addressed or explicitly documented with a reason.
- [ ] Shared patterns consistent across modules while task-specific POS behavior remains intact.
- [ ] No unintended horizontal overflow across target widths.
- [ ] Navigation, forms, dialogs, tables, and feedback work with keyboard and touch.
- [ ] Existing workflows and role/branch rules are preserved.
- [ ] Relevant static checks, browser checks, and production builds pass.
- [ ] Final plan lists all unresolved tasks and validation limitations.

## Remaining Scope

Phases 2–5 remain open. Synthetic admin route scans cover 20 routes and variants, and staff route scans cover six permitted routes plus four guarded admin-only deep links at representative phone, tablet, and desktop widths; screenshots and visual comparison remain incomplete. Analytics report headings, shell titles, and history return links now use matching concise names. Main card heading semantics follow the shell title on Dashboard, Analytics, and Settings, Order Detail follows the shell h1 with the customer's h2 and h3 section headings, and POS completion uses a level-2 success heading; hierarchy and action placement still need review across other modules. The Orders, Customers, and Inventory/Design list toolbars now meet 44px touch height at phone widths, and the stock/design refresh, delete, and add/upload actions now carry visible phone labels. Customer/Inventory form layouts have focused mobile checks. Customer create/edit, POS order details and item details, POS design selection, User create, Design create/edit, photo-crop, and calendar month-jump dialogs now have tested initial focus, responsive bounds, action reachability where applicable, Escape, and trigger focus restoration; populated calendar day dialogs focus the first job row. Shared destructive confirmations focus Cancel and block dismissal while busy. The order date-move confirmation focuses Cancel and returns focus to the originating calendar day; work-phase confirmation uses the shared lifecycle, focuses Cancel, and restores focus to its originating direction control; the post-phase contact prompt focuses Done and verifies its no-contact recovery message. The Job Ticket now waits for payment details, supports retry, and visibly marks omitted payment details on an explicitly permitted print fallback. Other forms/modals, remaining responsive surfaces, and complete accessibility conformance still need dedicated review. Existing npm/Vite configuration warnings about global-ignore-file and Vite's __dirname native loader remain outside this UI slice. Impeccable flags the existing Geist declarations as overused-font warnings; they remain unchanged as part of the established type system. No real-data write checks were run for this UI slice.
