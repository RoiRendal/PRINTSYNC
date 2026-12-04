# PRINTSYNC verification inventory

## December 4, 2026 — restore administrator Audit Log access

- The Audit Log is an admin-only navigation item again. The existing page is
  mounted behind the shared page-access guard, and the `audit` permission key is
  granted only to the admin page list. Staff still have no link, are redirected
  from `/audit`, and never read the audit API.
- Responsive coverage checks the admin link and direct route, continued staff
  denial, and the page's identity and fit at phone, tablet and desktop widths.
  `npm run check:full`, all 11 backend tests, strict replay of all 104
  migrations, and all 146 Chromium responsive checks passed. Browser API
  responses were synthetic; no database writes were made.

## November 30, 2026 — repository cleanup

- Removed the duplicate backend copy of the brand logo; the frontend-bundled
  logo remains the source used by the app. The image-format gate now scans the
  frontend's committed image directories. Removed empty `tmp/` and
  `supabase/snippets/` directories, corrected the repository map and Node version
  in the README, and restored the MIT license referenced by the README.
- `npm run check:full`, `npm run build:vercel`, all 11 backend tests, strict
  replay of all 104 migrations, and all 145 Chromium responsive checks passed.
  Browser API responses were synthetic; no database writes were made.

## November 30, 2026 — dependency maintenance

- Updated workspace lockfiles to the latest versions allowed by the declared
  ranges, advanced Playwright to 1.65.1, and overrode ExcelJS's vulnerable
  `uuid` 8 dependency with `uuid` 11.1.1. The remaining `@types/node` 26 releases
  are outside the repository's Node 22 runtime; Node 22 typings are current.
- `npm run check:full`, all 11 backend tests, strict replay of all 104
  migrations, and all 145 Chromium responsive checks passed. npm audit reports
  no vulnerabilities in the frontend or backend. Browser API responses were
  synthetic; no database writes were made.

## November 29, 2026 — adjust Product Trends and Sales Performance chart colors

- Product Trends no longer uses neutral grey for its first product series; it
  uses teal. Sales Performance uses one blue fill for bars from both timelines.
- Responsive checks assert both chart color behaviors at 390px and 1280px.
  `npm run check:full` and all 145 Chromium responsive checks passed using
  synthetic API responses; no database writes were made.

## November 29, 2026 — clarify Inventory Forecast series colors

- The Inventory Forecast chart uses blue for In stock, amber for Reorder level,
  and green for Projected need. These colors identify each quantity consistently
  across the chart and its legend.
- `npm run check:full` passed. All 145 Chromium responsive checks passed using
  synthetic API responses; no database writes were made.

## November 27, 2026 — restore Fit in Inventory Reorder Recommendations

- Restored the Fit column to the Inventory Forecast recommendations table. It
  shows the trend-line R² percentage, adds a `thin` marker when fewer than three
  selling periods support the fit, and explains the score in the cell tooltip.
- `npm run check:full` and all 145 Chromium responsive checks passed. The new
  browser regression verifies scored, thin, unscored, and thin-without-score
  values at 320px, 390px, and 1280px using synthetic API data.

## November 27, 2026 — remove Inventory access for staff

- Inventory is no longer part of staff page access. Staff sessions are redirected
  from `/inventory`, the Inventory navigation link is absent, and the staff role
  loses the backend `inventory.read` grant through a forward migration. Admin
  Inventory access remains available.
- `npm run check:full`, the strict migration replay, and all 144 Chromium
  responsive checks passed. Browser API responses were synthetic; no database
  writes were made.

## November 27, 2026 — replace the Orders phase dropdown with tabs

- Replaced the status dropdown in the Orders list and calendar with a six-tab
  work-phase switcher directly below the Custom Orders / Retail Sales / Archived
  switcher. Tabs are All, Pending, In Production, In Transit, Delivered and
  Cancelled. Selection remains in the URL and filters both views.
- Responsive checks verify all six tabs, their position, filtering in list and
  calendar views, absence of the old dropdown, and touch sizing at phone widths.
  `npm run check:full` and all 144 responsive browser checks passed. Browser API
  responses were synthetic; no database writes were needed.

## November 27, 2026 — lock POS VAT to branch settings

- POS carts display the configured VAT rate without a cart-level editor. New
  carts and restored new-sale drafts use the branch setting; existing order
  edits keep their recorded rate. Administrators can change the branch rate in
  Settings, where the help text now describes that restriction.
- Responsive checks verify the POS rate display and calculation, absence of an
  editable POS field, and administrator setting controls. `npm run check:full`
  and all 143 responsive browser checks passed. Browser API responses were
  synthetic; no database writes were needed.

## November 27, 2026 — place delivered orders last

- The Orders table keeps the existing order among active work and displays
  Delivered rows after it. A responsive regression feeds the table a Delivered
  order before an active order and verifies the rendered row order.
- `npm run check:full` and all 142 responsive browser checks passed. Browser API
  responses were synthetic; no database writes were needed.

## November 27, 2026 — remove underlines from table values

- Table record actions no longer show an underline inside any labeled table
  value cell. Other uses of the shared action style remain unchanged.
- `npm run check:full` passed. All 141 responsive browser checks passed after
  rerunning one case that initially hit a transient `ERR_NO_BUFFER_SPACE` on
  navigation to `/pos`. Browser API responses were synthetic; no database
  writes were needed.

## November 23, 2026 — quantity discount across POS cart items

- The configured quantity tiers now apply to the combined quantity of priced
  items in the cart. The resulting cart discount is included in totals and
  checkout. A responsive test combines two different three-unit lines to qualify
  for the six-unit tier and checks the discount in the submitted sale. The
  cashier can turn the cart discount off and back on; item details no longer
  offer per-line percentage discounts.
- `npm run check:full` and all 141 responsive browser checks passed. The
  cross-item test verifies both toggle states and the submitted checkout amount.
  Browser API responses were synthetic; no database writes were needed.

## November 23, 2026 — remove the Retail POS item preview row

- Retail Item Details displays the item name once in the dialog title. The
  browser regression checks that the placeholder is absent and that quantity
  control focus and focus restoration still work.
- `npm run check:full` and all 140 responsive browser checks passed with
  synthetic API responses.

## November 22, 2026 — remove Buy X, Get 1 free from retail POS

- Retail POS lines no longer expose the free-unit option or include bonus units
  in their total, stock quantity, or sale payload. Custom order lines retain the
  offer; restored retail drafts have any legacy free-unit discount removed.
- Browser checks cover retail checkout, custom-order preservation and legacy
  draft restoration. `npm run check:full` and all 140 responsive browser checks
  passed. Browser API responses were synthetic; no database writes were needed.

## November 22, 2026 — temporarily disable Audit Log access

- Removed Audit Log from the signed-in navigation and administrator page-access
  choices. Direct `/audit` visits now redirect admins and staff to their first
  allowed page; responsive coverage confirms neither role reads the audit API.
- Audit Log page-interaction checks are excluded while the page is disabled.
  `npm run check:full` and all 139 responsive browser checks passed. Browser API
  responses were synthetic; no database writes were needed.

## November 22, 2026 — hide Method from Retail Sales

- The Retail Sales table now shows Ref ID, Date, Items and Total. The payment
  method remains available in the transaction details view.
- Responsive checks confirm the Method heading and Card value are absent from
  the table at 320px and 1280px. `npm run check:full` and all 148 responsive
  browser checks passed. API responses were synthetic; no database writes were
  needed.

## November 22, 2026 — hide system details in the Audit entry modal

- The Audit entry modal hides Source values, raw action codes, database IDs and
  Request Id metadata. A responsive regression supplies each value and verifies
  they stay hidden while readable event, record, person and branch labels remain.
- `npm run check:full` and all 148 responsive browser checks passed. Responses
  were synthetic; no database changes were needed.

## November 22, 2026 — audit-log deletion lowers the stored count

- The `delete_audit_log` function now removes the selected row without inserting
  an `audit_log.deleted` replacement. Its branch check and service-role-only
  execute grant remain in place.
- Migration `20261122034154` is applied to the connected Supabase project. A
  rolled-back local database check verified an out-of-branch delete is denied,
  an in-branch delete removes one fixture row, and no replacement row is added.
  No production audit rows were deleted during verification.
- `npm run check:full`, all 11 backend tests, strict replay of all 103
  migrations, and all 147 responsive browser checks passed. Browser API
  responses were synthetic.

## November 22, 2026 — bulk delete audit log entries

- The Audit Log now follows the shared list-table pattern: an optional leftmost
  select column, select-all, a selected count in the header, and one toolbar
  delete button. It has no Actions column. Only users with `audit.delete` can
  select rows; API deletion remains branch-scoped unless the profile permits
  all branches.
- The confirmation names every selected event. Deletes run through the existing
  single-event API. Deletions remove rows without creating replacement audit
  entries, so the total log count decreases by the number successfully deleted.
  Failed events are named so they can be retried.
- The browser regression covers select-all, cancel, partial failure, retry,
  audit-event creation, read-only visibility, and absence of an Actions column.
  `npm run check:full` and all 147 responsive browser checks passed. Browser API
  responses were synthetic; no database writes were performed for this UI change.

## November 22, 2026 — persist analytics periods with Weekly defaults

- Sales Performance, Product Trends and Inventory Forecast now start on Weekly.
  Each page saves its own period choice per signed-in user through the shared
  persistent-view hook, so changing one page does not change the others.
- Responsive browser coverage verifies weekly charts load on first visit and
  each page's selection survives reloads and remains isolated between users.
- `npm run check:full` and all 145 responsive Chromium checks passed. Browser
  API responses were synthetic; no migration or database writes were needed.

## November 22, 2026 — prevent signed-in landing-page flash

- The public landing route now stays on an accessible session-check state while
  the cookie-backed session is restored. Signed-out visitors still get the
  public page; signed-in staff go directly to their first permitted workspace
  page.
- A responsive browser regression delays session restoration and verifies the
  public heading never appears before the signed-in user reaches the dashboard.
- `npm run check:full` passed, including both workspace checks, schema snapshot,
  and frontend/backend production builds. The 144-check responsive run passed
  142 checks; two unrelated POS touch cases timed out waiting for the Custom
  radio under parallel load and both passed on a single-worker rerun. No
  migration or database writes were needed; browser API responses were synthetic.

## November 22, 2026 — All branches AI insight history

- The three analytics insight-history pages request all records when the
  authorized All branches scope is selected and show a Branch column that
  labels branch reports and reports generated from combined figures.
- The backend keeps single-branch reads and deletes pinned to that branch.
  All-branches deletes retain the selected report id predicate. Four backend
  regressions cover the two list scopes and the two delete scopes.
- A browser regression checks that Balayan, Nasugbu, and combined reports all
  appear in the Sales Performance history. The same shared page renders the
  Product Trends and Inventory Forecast histories.
- No migration was needed. `npm run check:full` passed, all eight backend tests
  passed, and all 143 responsive Chromium checks passed. The 143 checks
  include the All branches history regression and branch scoped history on all
  three analytics sections; responses were synthetic.

## November 22, 2026 — refresh Branch Comparison after order payments

- Analytics overview uses the shop calendar for its year-to-date dates. A
  backend regression covers the Manila midnight boundary at New Year.
- The browser check simulates a Balayan payment and undo, verifies the
  comparison refresh on focus and on its visible-tab timer, and checks the
  exact Balayan, Nasugbu, and combined revenue amounts.
- A local Supabase check verified branch attribution at midnight in a rolled
  back transaction. A separate authenticated local API check recorded and
  undid a payment, checked the overview and comparison, and removed its
  fixture order and account. No migration was needed.
- `npm run check:full` and all four backend tests passed. The 142 Chromium
  checks completed with 140 first-attempt passes and two heading checks that
  passed on retry.

## November 22, 2026 — soften login home icon color

- The icon-only Back to home link uses the muted `ink-gray-5` color in light
  and dark themes; hover and keyboard focus treatments remain distinct.
- Two responsive browser checks verify the icon-only link and its computed
  theme color. `npm run check:full` passed. The 141-check responsive run had
  140 passes and one unrelated legacy POS reload timeout; that case passed on
  a single-worker retry. No migration or database writes were needed.

## November 22, 2026 — expand DTF print sizes

- Front and back size selectors now include 2×2, 3×3, 5×5, and 10×12 inch
  print areas. Back sizes retain the existing 12×16 option; front sizes stop at
  A3.
- Print-only per-piece rates follow Mister Printer's published 3–20 piece
  ladder for 2×2 (₱40), 3×3 (₱50), 4×4 (₱60), 5×5 (₱75), 6×8 (₱110), A4
  (₱160), 10×12 (₱190), and A3 (₱220). The existing 12×16 back rate remains
  ₱320.
- Shared types, API validation, order RPC validation, and database constraints
  accept the expanded selections. A responsive browser check verifies the
  option counts, sample prices, and quantity-scaled front/back charges.
- `npm run check:full`, all three backend tests, and strict replay of all 101
  migrations passed. The 139 responsive Chromium checks passed (137 in the
  initial full run and the two load-timeout cases on a single-worker retry).
  Browser requests were synthetic. The local Supabase migration was applied,
  then create and replace RPCs accepted and persisted the expanded sizes inside
  a transaction that was rolled back. The disposable local database had zero
  orders afterward; no remote database was targeted.

## November 21, 2026 — hide inventory taxonomy management

- Removed the Inventory tab and catalog preview from Settings. Inventory item
  forms still list and allow selection of existing UOMs and categories, while
  their create options and management links are gone.
- Removed the in-form taxonomy creation dialogs and the UOM/category routes.
  Direct visits now follow the normal first-allowed-page redirect. The API and
  backend support remain available for future re-enabling.
- Browser checks verify the hidden controls, existing catalog selection, and
  route redirects. `npm run check:full` and all 139 responsive Chromium checks
  passed. Browser requests used synthetic API responses; no migration or
  database writes were needed.

## November 21, 2026 — simplify public order tracking

- Removed the Payment receipts list and its payment PDF download action from
  landing-page tracking, plus the duplicate status pill beside Clear. The order
  status heading, payment summary, order receipt, and Clear action remain.
- The responsive tracking check verifies the removed elements stay absent and
  that the order receipt and Clear flow still work at phone, tablet, and desktop
  widths.
- `npm run check:full` and all 140 responsive Chromium checks passed. Browser
  requests used synthetic API responses; no migration or database writes were
  needed.

## November 21, 2026 — fix order edits with linked customers

- Custom-order checkout validates a newly entered phone number only when no
  customer record is linked. Order hydration intentionally leaves that draft
  phone blank for linked customers; the server remains authoritative for the
  customer record.
- A responsive browser regression edits a Pending order with a linked customer
  and verifies the update request is sent without the phone-number error.
- `npm run check:full`, all three backend tests, and all 140 responsive
  Chromium checks passed. Browser requests used synthetic API responses; no
  migration or database writes were needed.

## November 21, 2026 — hide Confidence across AI insights

- Inventory Forecast, Sales Performance, and Product Trends omit Confidence
  from saved-report dialogs and from new and previous insights on each section.
- Browser fixtures include numeric confidence scores to verify that the report
  content still appears and the labels and scores are absent.
- `npm run check:full`, all three backend tests, strict replay of all 100
  migrations, and all 139 Chromium checks passed. The browser suite used
  synthetic insights. No database migration was needed.

## November 21, 2026 — simplify AI Insights History columns

- Inventory Forecast, Sales Performance, and Product Trends history tables
  show Generated and Overview. The history API no longer looks up or returns
  the creator's display name.
- Three responsive checks verify each route at 390px and 1280px, including
  loading, row selection, report details, and the empty search result.
- `npm run check:full`, all three backend tests, strict replay of all 100
  migrations, and all 136 Chromium checks passed. A fixture-based service
  check verified saving and listing all three report types without a
  profile query. No database migration was needed.

## November 21, 2026 — make Dashboard admin-only

- Staff sign in to Orders. The Dashboard link is hidden, and direct Dashboard
  URLs redirect to Orders without requesting its summary. Admins still sign in
  to Dashboard.
- The Dashboard summary API requires `dashboard.read`. Migration
  `20261121083133_revoke_staff_dashboard_access` removes the staff grant.
  The auth service also drops the old grant during rollout.
- `npm run check:full`, all three backend tests, strict replay of all 100
  migrations, and all 133 responsive Chromium checks passed.
- A disposable Supabase stack replayed all migrations. Real local sign-ins
  verified that staff can load Orders but receive HTTP 403 for the summary,
  even with the old grant restored. Admins received the summary for both
  their own branch and All branches. The test stack was removed afterward.

## November 21, 2026 — remove the payment method from Retail POS

- Retail checkout drops the Cash/Card selector and its saved preference. It
  shows Amount tendered and calculates change. New retail sales use Cash for the
  existing API field. New and historical retail receipts show Amount Paid.
- Updated existing browser checks for short tender, change, safe retry,
  restoring a pending legacy Card sale after reload, and reprinting a
  historical Card receipt at 320px and 1280px.
- A rollback-only check on local Supabase verified a Cash sale and its replay
  recorded one payment and decremented stock once. No migration was needed.
- `npm run check:full`, all three backend tests, strict replay of all 99
  migrations, and all 130 responsive Chromium checks passed. Browser responses
  were synthetic.

## November 21, 2026 — remove the payment method from Order Production Detail

- Payment History omits the method selector, row badges, and method text in
  undo labels. The recording form sends the existing Cash default to the API.
- The browser regression uses synthetic payments to verify the display of a
  legacy Card payment, recording with change, and undoing the new payment.
  No database migration is needed.
- `npm run check:full`, all three backend tests, and all 130 responsive
  Chromium checks passed. The browser suite made no live database writes.

## November 20, 2026 — omit production notes from Job Tickets

- The printable document no longer carries or renders order production notes.
  The Job Ticket browser regression supplies a saved internal note and verifies
  it is absent from the ticket.
- `npm run check:full`, all three backend tests, and all 128 responsive
  Chromium checks passed. Browser requests used synthetic API responses; no
  database writes or migrations were needed.

## November 20, 2026 — remove business services copy from the login page

- The login page no longer displays the full sublimation and custom-uniforms
  description. A desktop Chromium regression verifies the sign-in form remains
  visible and the removed copy is absent.
- `npm run check:full` and all 128 responsive Chromium checks passed. Browser
  requests used synthetic API responses; no database writes or migrations were
  needed.

## November 20, 2026 — show only custom design in Order Production Detail

- Visual Assets now shows a single Custom design tile for the selected order
  line; product images and product fallbacks are removed. The responsive
  regression verifies the design image is shown and the Product label is absent.
- `npm run check:full` and all 127 responsive Chromium checks passed. Browser
  requests used synthetic API responses; no database writes or migrations were
  needed.

## November 20, 2026 — show weekly date ranges in Analytics

- Chromium verifies Monday–Sunday labels in Sales Performance and Product
  Trends at 390px and 1280px, including month and year boundaries and the
  current-period notice. A backend fixture verifies that sales and product
  quantities from the same shop-local ISO week stay together across New Year.
- `npm run check:full`, all three backend tests, strict migration replay (99
  migrations, zero errors), and all 126 responsive Chromium checks passed.
  The backend test and browser suite used synthetic data.

## November 20, 2026 — return to the POS cart after switching modes

- Chromium verifies both mode-switch directions at 390px and 1280px, keeps
  checkout open when the switch is cancelled, and clears the previous basket
  and checkout state after a confirmed switch. It also verifies that an
  unresolved retail payment or custom order keeps the original request
  retryable with its saved idempotency key.
- `npm run check:full`, both backend tests, strict migration replay (99
  migrations, zero errors), and all 124 responsive Chromium checks passed.
  The browser suite used synthetic API responses.

## November 20, 2026 — show only Grand Total in the custom-order checkout totals strip

- Existing Chromium checkout checks verify the custom-order totals strip shows
  Grand Total and the retail checkout still shows Paid Amount and Change.
- `npm run check:full`, both backend tests, strict migration replay (99
  migrations, zero errors), and all 121 responsive Chromium checks passed.
  The browser suite used synthetic API responses.

## November 20, 2026 — remove the Retail Sales calendar

- Legacy Retail Sales Month and Week links open the sales table with receipt
  details available from each row. Chromium verifies this at 320px and 1280px,
  including switching to the corresponding Custom Orders calendar.
- `npm run check:full`, both backend tests, strict migration replay (99
  migrations, zero errors), and all 121 responsive Chromium checks passed.
  The browser suite used synthetic API responses.

## November 20, 2026 — default Inventory Designs and the POS catalog to List View

- Existing Chromium checks verify that both screens start in List View with
  no saved preference and retain a selection of Image View after refresh.
- `npm run check:full`, both backend tests, strict migration replay (99
  migrations, zero errors), and all 124 responsive Chromium checks passed.
  The browser suite used synthetic API responses.

## November 19, 2026 — fill today's date circle in Orders calendars

- Two Chromium checks verify the circle geometry, black fill with white text
  in light mode, and white fill with black text in dark mode. They cover Custom
  Orders and Retail Sales in month and week views at 320px and 1280px.
- `npm run check:full`, both backend tests, strict migration replay (99
  migrations, zero errors), and all 124 responsive Chromium checks passed.
  The browser suite used synthetic API responses.

## November 19, 2026 — place customer-supplied apparel below sale details in POS

- The existing POS apparel check now verifies that the apparel button appears
  below the customer, notes and due date button before opening the apparel dialog.
- `npm run check:full`, both backend tests, strict migration replay (99
  migrations, zero errors), and all 122 responsive Chromium checks passed. The
  browser suite used synthetic API responses.

## November 19, 2026 — search table toolbars across pages

- Table searches can reach records past the first API page while keeping the
  active branch and list filters. The pager counts the matching rows. Nine
  Chromium regressions cover later pages, result paging, clearing a query and
  recovering from a failed request with synthetic API responses.
- `npm run check:full`, backend tests (2/2), strict migration replay (99
  migrations, zero errors), and all 122 responsive Chromium checks passed.
  The final revision passed an 18-check focused Chromium rerun.
- A rollback-only check on the local Supabase stack verified that 101 unpaid
  orders split into stable 100-row and one-row pages, respect branch and status
  filters, and retain service-role-only access. The production migration is
  pending.

## November 19, 2026 — allow admins to edit designs across branches

- Head-office admins can now edit a design from a specifically selected branch,
  regardless of their own assigned branch. The design editor still respects
  read-only scopes and permissions. Responsive checks cover edits in both
  Balayan-to-Nasugbu and Nasugbu-to-Balayan directions and verify the write is
  sent to the selected branch.
- `npm run check:full`, backend tests (2/2), strict migration replay (98
  migrations, zero errors), and all 113 responsive Chromium checks passed.
  Browser requests used synthetic API responses; no migration or database
  writes were needed.

## November 19, 2026 — improve the customer form

- The Add/Edit Customer modal now stacks Full name, Phone number, Email address,
  and Notes in one column. Notes uses a three-row resizable textarea, and Phone
  is required when editing as well as creating a customer. Responsive coverage
  checks the field order, Notes resizing, and that an empty edit phone blocks
  saving.
- `npm run check:full`, backend tests (2/2), strict migration replay (98
  migrations, zero errors), and all 111 responsive Chromium checks passed.
  Browser requests used synthetic API responses; no migration or database
  writes were needed.

## November 19, 2026 — keep POS inventory on the assigned branch

- POS now filters the app-wide catalogue to the signed-in user's assigned
  branch, so an `All branches` inventory view or URL cannot show another
  branch's stock in the till. Opening POS from `branch=all` remains usable and
  uses the assigned branch. Added responsive coverage with both Balayan and
  Nasugbu items in the catalogue.
- `npm run check:full`, both backend tests, strict migration replay (98
  migrations), and all 111 responsive Chromium checks passed. Browser API data
  was synthetic; no database writes or migrations were needed.

## November 19, 2026 — reorder sidebar daily work pages

- The sidebar now lists Dashboard, Inventory, Point of Sale, Orders and
  Customers in that order. Added a responsive regression that checks the five
  rendered page links in sequence.
- `npm run check:full` passed, and all 110 responsive Chromium checks passed.

## November 18, 2026 — accept 10-digit customer phones in POS custom orders

- POS custom orders now accept selected customer records and newly entered
  customer details with 10-digit local phone numbers, while keeping 11-digit
  numbers valid and rejecting shorter numbers. The resolver migration mirrors
  the Customers page/API rule; public order lookup continues to use the order ID
  prefix. Added responsive checks for selected and newly entered customers plus
  rollback-only local database acceptance for both valid lengths and invalid
  shorter input.
- `npm run check:full`, both backend tests, strict migration replay (98
  migrations), local SQL acceptance, and all 109 responsive Chromium checks
  passed.

## November 18, 2026 — accept 10- and 11-digit customer phone numbers

- Customer creation accepts either 10 or 11 digits in the Customers page form
  and API validation. Responsive coverage submits both lengths.
- `npm run check:full`, both backend tests, strict migration replay (97 migrations),
  and all 107 responsive Chromium checks passed. No migration was needed.

## November 18, 2026 — calculate order unit price from item lines

- Job Specifications now derives Unit Price from stored line rates, so printing
  charges, discounts and VAT do not inflate the garment price. Orders without
  stored lines retain the legacy amount-per-unit estimate. Browser coverage
  checks both a regular priced line and customer supplied apparel with a zero
  garment price, ₱5,000 printing cost and ₱5,600 order total.
- `npm run check:full`, both backend tests, strict migration replay (97 migrations),
  and all 106 responsive Chromium checks passed. No migration was needed.

## November 18, 2026 — clarify customer supplied apparel details

- Customer supplied cart lines now use the shorter “Customer supplied” label,
  and their details modal omits the inapplicable garment rate. The POS apparel
  regression check verifies both changes.
- `npm run check:full`, both backend tests, strict migration replay (97 migrations),
  and all 105 responsive Chromium checks passed. The focused POS apparel check
  passed too. No migration was needed.

## November 18, 2026 — remove duplicate apparel name in item details

- Customer supplied apparel details now rely on the dialog title for the garment
  name. The responsive check confirms the title remains while the duplicate body
  heading and empty preview are absent. The focused browser check,
  `npm run check:full`, both backend tests, and strict migration replay
  (97 migrations) passed.

## November 18, 2026 — simplify customer supplied apparel dialogs

- The apparel item details modal omits the empty image tile, and the add apparel
  modal calls the field “Garment name”. The existing POS apparel browser check
  verifies both behaviors.
- `npm run check:full`, both backend tests, strict migration replay (97 migrations),
  and all 105 responsive Chromium checks passed. The focused apparel browser check
  passed as well. No migration was needed.

## November 18, 2026 — simplify receipt details in Settings

- The Business tab now labels the address section “Receipt details” and shows
  only the branch address. Responsive coverage verifies the heading, helper copy,
  absence of company-name content, and retained address after a failed save.
- `npm run check:full`, both backend tests, strict migration replay (97 migrations),
  and all 105 responsive Chromium checks passed. The focused Settings and heading
  checks also passed. No migration was needed.

## November 18, 2026 — show design names in Job Specifications

- Added a phone-width browser check for per-item design names, multiple printing
  processes, and items missing a design or a process. All 105 responsive
  Chromium checks passed on a rerun with no concurrent frontend build.
- `npm run check:full`, both backend tests, and strict migration replay
  (97 migrations) passed. The public receipt test verifies that design names
  stay internal. A disposable local Supabase check verified same-branch
  design names, renames, deleted and unlinked designs, and cross-branch exclusion.
  No migration was needed.

## November 18, 2026 — edit production notes from Order Production Detail

- Added one responsive check for adding multiline notes during production,
  reading them after reload, clearing them, and hiding the edit control on
  delivered orders. The responsive suite now discovers 104 checks.
- `npm run check:full`, both backend tests, strict migration replay (97 migrations),
  and all 104 responsive Chromium checks passed. The first full browser run
  found an ambiguous Settings branding assertion, which now targets the Business
  panel. Browser responses were synthetic. A separate
  local Supabase service check verified persistence, clearing, version conflicts,
  branch scoping, the mixed-edit phase lock, and the delivered lock. The synthetic
  local order was removed after verification. No migration was needed.

## November 18, 2026 — hide inapplicable discounts on customer-supplied apparel

- Customer-supplied apparel Item Details no longer shows the Buy 12, Get 1
  free or quantity discount section. The quantity stepper and printing fields
  remain available. Regression coverage configures an active quantity discount
  tier to prove the quantity discount control is hidden for supplied garments,
  and confirms both discount controls remain visible for inventory-backed items.
- `npm run check:full` passed. Both focused POS responsive checks passed. Browser
  API responses were synthetic; no database writes were used.

## November 18, 2026 — include printing charges in POS line totals

- POS cart rows and Item Details now show the merchandise line total after its
  discounts plus that line's printing charge. A shared calculation keeps both
  displays consistent; order subtotal and printing-charge breakdowns remain
  separately itemized.
- Extended the customer-supplied apparel responsive regression to confirm the
  line total follows the printing charge from details through the cart. The
  focused browser check passed, `npm run check:full` passed, and all 103
  responsive Chromium checks passed. Browser requests used synthetic API data;
  no database writes were used.

## November 18, 2026 — customer-supplied apparel quantity

- Customer-supplied apparel quantities now change through both stepper and
  typed-entry controls without requiring an inventory record. The line's
  printing charge continues to scale with quantity. Added a responsive browser
  regression covering stepper increments, typed quantity, cart quantity, and
  the resulting printing charge.
- `npm run check:full` passed. The 103-check responsive run had 101 passes and
  two timeouts in existing public order tracking and light-theme keyboard-focus
  checks; both passed when rerun together. The focused customer-supplied apparel
  quantity check passed. Browser API responses were synthetic; no database
  writes were used.

## November 18, 2026 — customer-supplied apparel in POS

- Added a custom-order cart path for customer-supplied garments. The line is
  zero-priced, carries the printing charge, skips inventory reservation and is
  labeled on printable order documents. The order API and database trigger
  enforce the print-only line rules. Migration replay passed with zero strict
  errors.
- `npm run check:full` and backend tests (2/2) passed. The 102-check responsive
  suite had 101 passes and one timeout in the POS item-details test. That test
  passed when rerun alone. Two focused POS printing and order-document browser
  checks also passed. Added rollback-only database acceptance coverage in
  `supabase/tests/customer_supplied_apparel.sql`. The acceptance SQL passed on
  local Supabase and rolled back its synthetic order and stock changes. Migration
  `20261118013133_pos_customer_supplied_apparel` was applied to live PRINTSYNC,
  and a read-only schema check confirmed the new column. Browser checks use
  synthetic API responses. Production order writes were not used for testing.

## November 17, 2026 — fixed branch branding and settings

- Updated the responsive checks for the fixed company name, bundled brand,
  removed logo and currency controls, branch address error state, canonical
  receipt name, and peso formatting when a legacy settings response contains `$`.
- `npm run check:full` passed; backend tests passed (2/2); strict migration replay
  passed across 96 migrations with zero errors; all 102 responsive Chromium
  checks passed with one worker. Browser requests used synthetic API responses;
  no database writes or migrations were needed.

## November 17, 2026 — remove customer creation date

- Removed `customers.created_at` through migration
  `20261117123359_remove_customer_created_date`, applied to live Supabase
  project PRINTSYNC. A live schema query confirms the column is absent and
  `updated_at` remains. The customer API mapper and shared `Customer` type no
  longer expose `createdAt`; the Customers table no longer displays Date Created.
- Added rollback-only database acceptance coverage for customer insert and
  update after the column removal. The checks use only local Supabase test data;
  browser API fixtures remain synthetic.

## November 17, 2026 — Dashboard All branches summary

- The route correctly resolved an authorized `branch=all` request to a null
  branch id, but the latest lifecycle migration had reintroduced a SQL guard that
  rejected null and returned “Order counts could not be generated.” The same
  function also looked up a timezone only for a concrete branch. Migration
  `20261117120539_dashboard_orders_summary_all_branches` restores the combined
  timezone lookup and lets the existing null-aware count, worklist and inventory
  queries aggregate all branches. It was applied to live Supabase and verified
  with a read-only RPC call; no live test records were written.
- Added rollback-only SQL coverage comparing combined totals with the database
  and confirming single-branch totals remain scoped, plus a browser regression
  that selects All branches from the Dashboard picker and checks the summary
  request and rendered workspace. All five SQL acceptance scripts passed on
  local Docker Supabase.
- `npm run check:full`, backend tests (2/2), strict migration replay (95
  migrations, zero errors), and all 102 responsive Chromium checks passed.

## November 17, 2026 — cancelled-order deletion

- The live `delete_order_with_items` RPC still rejected cancelled orders even
  though the repository already contained the no-restock deletion fix. Applied
  and verified live migration `20261117113608_delete_cancelled_order_without_restock`.
  Cancelled orders now delete with payment/refund cascades and an audit record,
  without releasing their already-restored stock again. The existing
  `20261116130643` definition remains in the migration history; the new file
  matches the version recorded by the live project.
- Updated the rollback-only custom-order cancellation acceptance script to
  assert that direct payment deletion remains blocked, cancelled-order deletion
  cascades payments and refunds, restored stock and movements remain unchanged,
  and the deletion audit survives. All four SQL acceptance scripts passed on
  local Docker Supabase; none wrote test data to the live database.
- `npm run check:full`, backend tests (2/2), strict migration replay (94
  migrations, zero errors), and all 101 responsive Chromium checks passed. The
  local Docker stack applied its three pending migrations, including the
  cancelled-order deletion migration.

## November 17, 2026 — design dates and inventory labels

- Removed the designs `created_at` column and its two indexes through migration
  `20261117092520_remove_design_created_date`, applied to live Supabase project
  PRINTSYNC. Read-only verification confirmed `created_at` and both indexes are
  absent. The design list, cards and edit modal no longer expose the added date;
  inventory now labels the item column “Item Name” and places the image-card
  category pill below the SKU.
- Responsive assertions cover the Item Name header, category pill position, and
  absence of design date labels. `npm run check:full` passed, backend tests
  passed 2/2, strict migration replay passed across 93 migrations with zero
  errors, and all 101 responsive Chromium checks passed. Browser API responses
  were synthetic; no browser test wrote to the database.

## November 17, 2026 — remove customer identities from retail sales

- Retail checkout no longer offers customer details or sends customer identity.
  Custom orders keep their customer workflow. Migration
  `20261117074933_remove_retail_sale_customer_names` was applied to live
  Supabase project PRINTSYNC. It cleared customer names and links from all
  1,469 existing retail sale records; read-only verification found 0 named
  sales and 0 linked sales afterward. The live sale RPC now ignores customer
  fields from older clients and creates anonymous receipts.
- The rollback-only `pos_customer_transactions.sql` acceptance script passed
  against local Docker Supabase, including assertions that retail sale creation
  and idempotent replay cannot store customer identities. `npm run check:full`,
  backend tests (2/2), strict migration replay (92 migrations, zero errors), and
  all 101 responsive Chromium checks passed. Browser responses were synthetic;
  no browser test wrote to the database. Supabase advisors reported existing
  project-wide security/performance notices unrelated to this migration.

## November 16, 2026 — add designs from the POS selector

- Users with `designs.manage` can upload a design inside the POS template
  selector. The form previews the selected image, validates the accepted file
  types and size, creates the design through the existing API, and selects it
  for the active cart line. No migration was needed.
- Added one responsive browser regression for the preview, upload bytes,
  persisted design response, and cart selection. `npm run check:full`, backend
  tests (2/2), strict migration replay (91 migrations, zero errors), and all
  101 responsive Chromium checks passed. The browser used synthetic API/upload
  fixtures; no database records were written.

## November 16, 2026 — user directory and deletion policy

- Removed Position from user create/edit, table and image views, search, auth
  payloads, and provisioning. Migration `20261116031622_remove_user_position`
  removes `profiles.position`. Cherie Mae Castillo and Irene Mae Saquian are
  protected from deletion; Roi Rendal is the one allowed self-delete exception,
  with logout after a successful self-delete. Backend dev now builds shared
  types before starting so runtime exports cannot be stale.
- `npm run check:full` passed, including schema snapshot, both workspaces' type
  and static checks, and production builds. Backend tests passed 2/2. Strict
  migration replay passed across 90 migrations with zero errors. All 100
  responsive Chromium checks passed. API responses were synthetic; no test
  database writes were made.

## November 16, 2026 — business branding and landing-page gallery

- Enlarged the sidebar mark, replaced the cold-load initials with the logo,
  updated the landing header to use the logo, and added the business Facebook
  link. Replaced the landing shirt images with the supplied product photos and
  made the hero and product images open in a full-size viewer without a hover
  zoom effect. The logo bytes are PNG, so the canonical asset, frontend imports,
  splash image, and demo seed content type now use the `.png` / `image/png`
  format consistently. No migration was needed.
- `npm run check:full` passed, including schema snapshot, both workspaces' type
  and static checks, and production builds. Backend tests passed 2/2. All 100
  responsive Chromium checks passed, including the new image viewer and no-zoom
  check. Browser API responses were synthetic; no database writes were made.

## November 16, 2026 — profile photos during user creation

- Create User can select and crop a profile photo before saving. The account is
  created first, then its photo uploads through the existing profile-photo API.
  If the photo upload cannot be confirmed, the modal switches to Edit User and
  offers retry without creating a duplicate account. No migration was needed.
- Two new responsive browser checks cover successful create-and-upload ordering
  and retry after a failed upload. All 99 responsive Chromium checks passed;
  `npm run check:full` passed; backend tests passed 2/2. Browser API responses
  used synthetic fixtures and a local upload interception; no database writes
  were made.

## November 15, 2026 — configurable POS discount offers

- Branch settings now persist editable quantity-discount ranges and percentages,
  plus the qualifying quantity for Buy X, Get 1 Free. The POS checkout uses the
  configured values for line totals, free-unit counts, stock quantities and
  discounts. Migration `20261115052726` was applied to live Supabase project
  PRINTSYNC; read-only verification confirmed both branch settings rows retained
  the default offers and both constraints are present.
- The rollback-only local SQL acceptance check passed for defaults, custom offer
  persistence and rejection of an out-of-range free-item threshold. The existing
  POS transaction acceptance script also passed locally and rolled back.
- `npm run check:full`, backend tests (2/2), strict migration replay (zero errors),
  and all 97 responsive Chromium checks passed. One full responsive run had a
  timeout in an unrelated POS printing test; it passed in isolation and in the
  following complete run. Browser API responses are synthetic; no transactional
  test data was written to live Supabase.

## November 15, 2026 — Order Production Detail phase conflict toast

- Stale work-phase conflicts now show an assertive error toast in addition to
  the existing inline explanation. No migration was needed.
- The focused scrolled-page conflict check passed. `npm run check:full` and all
  91 responsive browser checks passed. Browser API responses were synthetic;
  no database writes were made.

## November 15, 2026 — Bulk-operation error toasts

- Added assertive error toasts for failures in bulk order deletion and archive,
  retail sale void/archive/delete, archived-record restore/delete, inventory
  deletion, and insight-history deletion. Existing inline alerts still identify
  the affected records for retry.
- Five focused Chromium checks cover order deletion, sale void, archive restore,
  inventory deletion, and insight-history deletion. All use synthetic API
  responses and make no database writes. All 96 responsive Chromium checks and
  `npm run check:full` passed.

## November 15, 2026 — Order Production Detail refresh and payment labels

- Added a labeled Payment method selector and Notes field to payment history,
  plus an icon-only Refresh button that reloads the current order and reports
  read failures inline. No migration was needed.
- The refresh browser check confirms a second order read updates the displayed
  customer and the button has no visible text. `npm run check:full`, strict
  migration replay across 88 migrations, and all 90 responsive browser checks
  passed. Browser API responses were synthetic; no database writes were made.

## November 15, 2026 — inventory restock success and failure toasts

- Restock success and failure now use the shared toast host; failures are
  assertive and also remain beside the restock form for recovery. The new
  responsive check verifies the refused adjustment appears in both places.
- `npm run check:full` passed. Strict migration replay passed with zero errors
  across 88 migrations. The full responsive suite passed 88 of 89 checks; the
  existing minimized-navigation tooltip check timed out once and passed on an
  isolated rerun. All browser API responses were synthetic; no database writes
  were made.

## November 15, 2026 — admin cross-branch orders and retail sales

- Admins can select and manage custom orders and retail receipts in the combined
  branch view. Record branch IDs now travel through the order and payment read
  models, so archive, delete, restore, cancel, phase, due-date, payment, and sale
  mutations can target the owning branch. New orders opened from the combined
  view use the admin's assigned branch. No migration was needed.
- `npm run check:full` passed. The focused browser check passed, confirming
  combined-view selection, custom-order archive/delete, retail-sale void, and
  branch-specific request targets using synthetic API responses.
- The full responsive run reported 86 passed and 2 timeouts in existing audit
  filter checks; both pages showed only the loading shell. Rerunning all six
  audit-filter viewport checks in isolation passed. No database records were
  written.

## November 15, 2026 — POS Buy 12, Get 1 free

- POS cart lines now earn one free unit per twelve paid units by default, with a
  per-line toggle. The free units are included in sale/order quantities, stock
  deductions, gross totals and line discounts. No migration was needed; the
  existing quantity and monetary line-discount fields carry the sale. Existing
  custom orders reopen with this offer off because their stored quantity already
  includes supplied units and does not identify which were free.
- `npm run check:full` passed. The pre-feature full responsive run passed all 86
  checks; the new focused Chromium checkout check also passed and verified the
  default-on toggle, disabling/re-enabling it, and a 19-unit sale for 18 paid
  items with the expected line discount. API responses were synthetic; no
  database records were written.

## November 15, 2026 — admin all-branches customer management

- Verified the existing backend grants admins `customers.manage` and resolves
  customer writes through `writeBranchFromRequest`: admins may target one
  branch, while the combined `all` scope is refused as a write target. The
  customer page now enables editing and selection for admins in the combined
  view. Edit and delete requests use each record's branch; creates there use the
  admin's assigned branch. Staff remain unable to manage customers. No migration
  was needed.
- `npm run check:full` passed. All 86 Chromium responsive checks passed,
  including new coverage for all-branches customer editing, selection, create,
  and delete branch targets. Browser API responses were synthetic; no database
  records were written.

## November 14, 2026 — admin cross-branch inventory management

- Admins with `inventory.manage` can manage stock while viewing all branches or
  any selected branch. Existing item edits, restocks, and deletes carry the
  item's branch to the API; staff remain restricted to their assigned branch.
  Creating an item with a specific branch selected targets that branch, while
  creating from the combined view targets the admin's assigned branch. No
  migration was needed.
- `npm run check:full`, the strict migration replay gate, and the branch-source
  gate passed. All 85 Chromium responsive checks passed, including the updated
  admin cross-branch inventory check. A separate disposable Supabase project
  applied all 88 migrations and passed real API write acceptance for both
  branches: item create/edit/restock/count correction/delete, catalog create and
  rename with reference protection, movement ledger actors and quantities,
  branch-scoped audit/change events, combined-scope write refusals, and staff
  read/write boundaries. A temporary `inventory.manage` grant on the staff role
  in that isolated database proved staff branch restrictions independently of
  route permission checks. The acceptance project and its data volumes were
  destroyed afterward; the pre-existing local Supabase project and production
  were untouched. No migration was needed.

## November 14, 2026 — customer order receipt and clear result

- Public order tracking now opens the same `ReceiptModal` and
  `PrintableDocumentView` used by staff Job Tickets. Receipt data is built with
  the shared `documentFromOrder` mapper and uses the order's own branch branding,
  currency, line specifications, totals, and payment history. The public API
  allowlist explicitly leaves out internal production notes and payment actors.
- Customers can clear the visible order-status result; the entered prefix stays
  in place so it can be reused. No database migration was needed.
- Both backend unit tests passed, including a check that internal notes and
  payment actors stay private. The focused receipt-and-clear browser test passed,
  all 85 responsive checks passed, and `npm run check:full` passed. Browser API
  data was synthetic; production records were not changed.

## November 14, 2026 — public order tracking UUID range fix

- Production Supabase logs showed valid tracking requests were rejected because
  the API built malformed six-group UUID bounds. The lookup now constructs the
  correct inclusive `8-4-4-4-12` UUID range.
- The backend UUID-range regression test passed. It checks valid bound formats
  and confirms the supplied `ce579737-723b-4823-b28f-51ed46b06f34` ID is inside
  its range. A read-only query against live Supabase confirmed that order exists
  and is the single match for the corrected prefix range.
- `npm run check:full` passed. All 85 Chromium responsive checks passed; their
  API responses remain synthetic. No production writes or schema changes were
  made.

## November 14, 2026 — public customer order tracking

- `npm run check:full` passed, including the generated function snapshot,
  shared types, backend and frontend static checks, and both production builds.
- `node supabase/scripts/replay-migrations.mjs --strict` passed with zero replay
  errors across 88 migrations. The new migration adds the tracking rate-limit
  scope and requires an 11-digit phone when POS creates a customer record.
- All 85 Chromium responsive checks passed. New coverage verifies the public
  8-character-plus-4-character order ID prefix and generic mismatch response,
  keeps the prefix out of the URL, responsive
  landing layout, and direct order-summary/payment-receipt PDF downloads. Customer
  form checks also confirm phone is required on create while legacy records can
  still be edited without it. Browser API responses were synthetic; no database
  writes were made.
- The public endpoint returns only order status, customer-facing item/price and
  balance details, and payment/refund receipt fields. It excludes production
  notes, contact details, branch identifiers, and staff identity. Lookup requires
  order ID prefix and uses a separate distributed IP limit.
- Follow-up requested by the business owner: removed the phone-digit check and
  switched lookup to the first 8 hexadecimal characters, a dash, and the next 4
  characters of the order ID. `npm run check:full` and all 85 responsive checks
  passed again; the browser check verifies format rejection, case normalization,
  generic mismatches, and that no lookup value is added to the URL.
- On November 14, the live Supabase project `PRINTSYNC` (`ucpkqamnoizfpyhxywnv`)
  received migration `20261114101500` after a dry run showed it was the only
  pending migration. Read-only checks confirmed the migration record, 11-digit
  phone rule, and `order_tracking` rate-limit scope. No test data was written to
  production. On the loopback Docker stack, the migration and all three
  rollback-only SQL acceptance scripts passed as `service_role`: POS/customer
  phone validation, custom-order cancellation/refunds, and UOM management. A
  post-test query confirmed no synthetic test branch remained.

## November 14, 2026 — custom-order cancellation

- `npm run check:full` passed, including the schema function snapshot, shared
  types, backend and frontend static checks, and both production builds.
- `node supabase/scripts/replay-migrations.mjs --strict` passed with zero replay
  errors across 87 migrations.
- All 84 Chromium responsive checks passed. The new cancellation check verifies
  the admin-only Pending-order action, confirmation modal, successful Cancelled
  status, and locked controls. Browser requests used synthetic API responses;
  no database writes were made.
- The cancellation and refund-actor-index migrations were applied to the verified
  live Supabase project `PRINTSYNC` and to the local Docker stack. Supabase
  recorded live versions `20261114021703` and `20261114021812`; read-only checks
  confirmed the Cancelled status constraint, RPC, refund table, payment guard,
  and admin-only permission. The post-migration advisor findings for the new
  refund table were resolved by indexing its `created_by` foreign key.
- The linked migration list still shows six pre-existing local/remote timestamp
  mismatches from November 7–9 (the migration names correspond, but the version
  ids differ). They were left unchanged; review/reconcile that history before a
  future CLI `db push` that includes other pending migrations.
- `supabase/tests/custom_order_cancellation.sql` passed against the local Docker
  database in a rollback-only transaction as `service_role`: stock restoration,
  full refunds with original payments retained, balanced inventory movements,
  payment mutation/deletion protection, Pending-only behavior, and retail-order
  rejection. No acceptance data was committed to the local or live database.

## November 14, 2026 — Supabase migration history reconciliation

- Five local migration filenames now use the exact versions already recorded in
  the live project. The obsolete local-only UOM management migration, which
  depended on the later-removed `uoms.enabled` column, was replaced by a
  forward-compatible UOM support migration.
- The replacement migration was applied to the live PRINTSYNC project and local
  Docker database as version `20261114023851`. Read-only live checks confirmed
  the `service_role` UOM delete grant and the UOM timestamp and inventory-name
  synchronization triggers.
- `supabase/tests/uom_management_support.sql` passed locally in a rollback-only
  transaction, verifying UOM rename synchronization, deletion permission, and
  foreign-key protection for a UOM assigned to inventory.
- `supabase migration list` reports no local/remote version mismatches, and
  `supabase db push --dry-run --skip-vault` reports the remote database is up to
  date with no pending migrations.
- `npm run check:full` and `node supabase/scripts/replay-migrations.mjs
  --strict` passed; the strict gate reported 87 migrations and zero errors.

## November 13, 2026 — DTF and sublimation printing specifications

- `npm run check:full` passed, including the generated function snapshot, shared
  types, backend and frontend static checks, and both production builds.
- `node supabase/scripts/replay-migrations.mjs --strict` passed with zero replay
  errors across 85 migrations. The 112 informational replay notes are existing
  non-blocking notes.
- On November 14, 2026, all 84 Chromium responsive checks and `npm run
  check:full` passed after adding Order Production Detail printing-cost and VAT
  coverage. The Job Specifications test checks aggregate printing cost, VAT rate,
  and VAT amount using synthetic order data. DTF pricing coverage verifies
  quantity multiplication, front-only/front-and-back size rates, sublimation
  pricing, manual override, and the cart breakdown.
  Browser requests use synthetic API responses; no test data was written to the
  live database.
- The DTF migration was applied to the verified live Supabase project
  `PRINTSYNC`; the columns, constraints, order RPC signatures, and service-role
  grants were confirmed with read-only SQL. Supabase recorded migration version
  `20261113131143`.
- The same migration was applied to the unlinked local Docker Supabase stack.
  Rollback-only `psql` acceptance transactions passed both as the local database
  owner and as `service_role`: DTF order creation, replacement with front/back
  specs, legacy DTF payloads with absent size metadata, RPC rejection of
  incomplete specs, and table-constraint rejection of invalid specs. Follow-up
  queries confirmed the transactions left no acceptance orders behind.
- Supabase advisors showed no health findings; security and performance findings
  were existing project-wide items, not newly introduced by this migration.
- `git diff --check` passed. No live order/payment/inventory write acceptance
  check was run; those checks must use disposable local/test Supabase.

## Responsive browser suite

- On November 13, 2026, all 81 Chromium checks and `npm run check:full`
  passed. A rerun first exposed that branch-scoped design reads may omit
  `branchId`; the ownership check now treats those rows as belonging to the
  selected branch while still restricting explicitly foreign-branch designs.
  Browser requests used synthetic data and made no database writes.
- On November 12, 2026, all 81 Chromium checks and `npm run check:full`
  passed after the Settings layout update. Settings coverage verified tab
  navigation, panel width, and draft retention using synthetic responses.
- On November 9, 2026, all 81 Chromium checks passed after stacking the sidebar
  logo, business name, and parenthesized branch suffix. Shell checks verified
  the centered three-line identity at drawer and desktop widths from 320 through
  1440px. Responses were synthetic; no database writes were made.
- On November 9, 2026, all six shell checks passed at 320, 390, 768, 1023,
  1024, and 1440px, including header labels, sidebar brand placement, navigation
  toggle, drawer behavior, and toolbar removal. An initial 81-check run found
  that staff session restoration sent `/inventory/categories` to Orders because
  the nested path was missing from the login return allowlist. After adding it,
  the focused staff test and the full 81-check Chromium suite passed. The
  minimized navigation tooltip also passed on a focused rerun. Browser requests
  used synthetic data and made no database writes.
- On November 8, 2026, the four-phase order lifecycle check passed after updating
  its legacy phase assertions and summary fixture. The full 76-check Chromium run
  completed with 74 passes and the same two known inventory failures: missing SKU
  text in Stock Item Details and missing branch name after opening an inventory
  row. Browser requests used synthetic data and made no live database writes.
- A disposable local Supabase stack and local API verified order creation, every
  forward and backward transition among the four phases, stale/retired status
  rejection at the API and database constraint, status filters, and summary counts.
  The stack was reset afterward, removing the test user and order.

Install Chromium once with `cd frontend && npx playwright install chromium`.
Run the suite from the repository root with `npm --prefix frontend run test:responsive`.
For a local WebKit run, install `webkit` the same way and append `-- --browser=webkit`.
CI runs the Chromium suite in the frontend job.

The 145 checks use two loopback servers for the production build and the static
welcome page. The browser supplies synthetic admin, staff, and signed-out
sessions, intercepts API requests, and blocks traffic outside the test origins.
No backend credentials or database are required.

| Checks | Coverage |
| --- | --- |
| 6 | Shell and stock list at 320, 390, 768, 1023, 1024, and 1440px. Drawer focus, Escape, touch targets, header panel bounds, and page width. |
| 1 | Inventory UOM quick-create selection, catalog navigation/search, row-click edit, multi-select delete, and protection for units still referenced by inventory. API responses are synthetic. |
| 1 | Inventory category quick-create selection, catalog navigation, row-click rename, multi-select deletion, and protection for categories assigned to inventory. API responses are synthetic. |
| 1 | Staff can read the inventory category catalog but cannot see management actions or select rows for deletion. API responses are synthetic. |
| 2 | Dashboard intake chart date labels at 320px and 390px. |
| 1 | Staff are redirected from Inventory, cannot see its navigation link, and can open an order through touch navigation. |
| 1 | Phone calendar day counts, focus on the first job in a populated day dialog, keyboard focus inside the date picker, and rescheduling through the existing confirmation. |
| 1 | Calendar month jump focuses the displayed month, fits at 320, 768, and 1280px, avoids overflow, and restores focus to its title trigger after Escape. |
| 1 | POS basket and checkout action through rotation, the 1279/1280px transition, and explicit draft restore. |
| 1 | POS customer lookup beyond page one, readonly linked contact details, strict phone digits/length, and contact preservation while editing a new customer's name. |
| 1 | POS customer details focuses search, fits at 320, 390, 768, and 1280px, has no page overflow, and restores focus to its basket trigger after Escape. |
| 1 | POS design selection focuses the first available template, fits at 320, 768, and 1280px, avoids overflow, and restores focus to the cart control after Escape. |
| 1 | Dashboard, Analytics, and Settings headings follow the shell h1 with h2 sections and a nested h3, at phone and desktop widths. Settings also checks keyboard tab selection, focus, panel visibility, and page width across all tabs. |
| 1 | Short landscape stock form, numeric input, reachable actions, and focus restoration. |
| 1 | Sales chart data disclosure at phone width. |
| 2 | Sales Performance and Product Trends display weekly date ranges in the charts and chart data at 390px and 1280px, including across months and years. Sales timeline pickers and both current-period notices are also covered. |
| 1 | Public welcome sign-in link and short-landscape sign-in validation. |
| 1 | Public order lookup requires the first 8 characters plus dash and next 4 characters of the order ID, shows a generic mismatch response, keeps the prefix out of the URL, fits at 320/390/768/1440px, and downloads an order summary plus payment receipt PDFs. API responses are synthetic. |
| 4 | Branch context on dashboard order links, supported sidebar destinations, Analytics picker changes, API requests, report return links, and consistent labeled scope control across Dashboard, Orders, Inventory, and Analytics; verifies the POS sidebar destination drops shared branch scope. |
| 1 | Customers, Users (table and image views), and Audit Log empty states with and without a search query. |
| 9 | Table search across API pages for stock, design repository, users, custom orders with Unpaid enabled, audit log, customers, retail sales, archived records, and Insight History. Cases cover active branch and low-stock filters, multiple result pages, clearing the query, and recovery after a failed search-page request. |
| 3 | Inventory Forecast, Sales Performance, and Product Trends Insight History show Generated and Overview at phone and desktop widths. Covers loading, empty results, selection, and an opened saved report without Confidence. |
| 1 | Inventory Reorder Recommendations shows R², thin-history, and no-score Fit values with explanatory tooltips at 320px, 390px, and 1280px. |
| 3 | Inventory Forecast, Sales Performance, and Product Trends show prior and newly generated insights without Confidence, including selection from the history picker. |
| 1 | Inventory branch scope request, read-only controls for combined/other-branch stock, row ownership detail, and own-branch management action. |
| 1 | Refused restock adjustment displays an assertive error toast and retains the inline recovery message in the open modal. API response is synthetic. |
| 5 | Bulk order, retail sale, archived record, inventory, and insight-history failures display assertive toasts while retaining page-level inline recovery messages. API responses are synthetic. |
| 1 | A stale work-phase conflict on Order Production Detail appears in an assertive toast while its inline explanation is outside the scrolled viewport. API response is synthetic. |
| 1 | Minimized sidebar tooltip appears on hover and keyboard focus; Enter activates the focused link. |
| 2 | Inventory toolbar keyboard focus matches `:focus-visible` and has a computed focus ring in explicit light and dark themes. |
| 1 | Branch scope remains visible during Dashboard loading and Inventory load-error states. |
| 1 | Inventory retains loaded stock and management actions after a refresh error and labels the data as last loaded. |
| 1 | Customers, Users, Orders, Audit Log, and Insight History retain loaded rows and show stale-data warnings after refresh failures. |
| 6 | Audit Log action and record filters remain named, usable, and free of page overflow at 320, 390, 768, 1023, 1024, and 1280px. |
| 2 | Add Stock focuses its required Material Name field, labels and sizes the image chooser, fits the preview to phone widths, keeps submit reachable, dismisses by Escape, and restores focus to the trigger at 320px and 390px. |
| 2 | Generated insight detail dialog stays within 640px on phone and desktop, and has no page overflow. |
| 3 | The same twenty admin routes and view variants preserve title, overflow, and runtime-error expectations at 320/390px, 768/1024px, and 1280/1440px, split into phone/tablet/desktop runs; Order Detail checks its section heading hierarchy. |
| 2 | Legacy Retail Sales Month and Week links open the sales table at 320px and 1280px. A historical Card receipt reprints with Amount Paid and no method label. Switching to Custom Orders shows its calendar. API responses are synthetic. |
| 1 | Custom Orders highlights today's date with a filled circle in both themes and in Month and Week views at 320px and 1280px. |
| 1 | Custom Orders month cells show nine event chips before +N more; the overflow dialog retains the full day list. API responses are synthetic. |
| 1 | Staff routes retain page identity and avoid horizontal overflow at 320, 390, 768, and 1280px. Inventory and admin-only deep links, including alternate Dashboard URLs, redirect to Orders. Inventory and Dashboard stay out of staff navigation, and no summary request is sent. |
| 3 | Staff sign-in from the login page or a Dashboard bookmark lands on Orders even with an old Dashboard grant. Admin sign-in opens Dashboard and loads the summary. |
| 1 | Customer create save remains open during the pending request, rejects Escape dismissal, announces saving and refusal states, and preserves entered values. |
| 1 | Customer edit refusal announces the server error and preserves edited values for correction. |
| 1 | Customer name validation rejects whitespace-only input with a native message before any request is sent. |
| 1 | Customer create/edit dialogs focus the required Full name field, fit at 320, 768, and 1280px, and restore focus to their opener after Escape. |
| 1 | Calendar due-date confirmation starts on Cancel, Escape returns to its originating day cell, and a refused move stays announced and allows a corrected retry. |
| 2 | Mobile calendar day buttons meet 44px targets and populated/empty day dialogs fit and show the expected content at 320px and 390px. |
| 1 | Retail POS checkout at phone width omits method selection, ignores a saved Card preference on a new sale, validates tender, preserves the request after refusal, and shows Amount Paid on the receipt. |
| 1 | POS reconciles a committed sale after its payment response is lost, warns staff not to ring it up again, and does not repost. |
| 1 | POS locks mode switching during an unresolved retail payment and retries a pending legacy Card checkout after reload with its exact saved payload and key. |
| 2 | Switching between Retail and Custom during checkout returns to an empty cart at 390px and 1280px. Cancelling the switch preserves checkout and the cash amount. A fresh retail checkout starts with a clean cash field and error state. |
| 1 | POS locks mode switching and Back during an unresolved custom order, retries the same keyed payload, and allows switching after the successful checkout is closed. |
| 1 | POS identifies the short-stock line and refreshes the catalogue after an insufficient-stock refusal. |
| 2 | Orders list toolbar controls stay visible, at least 44px tall, and within the viewport at 320px and 390px. |
| 2 | Customers toolbar and form, Inventory table/gallery toolbars, and the Design Repository toolbar meet 44px minimum phone target heights at 320px and 390px; stock/design actions have visible narrow-screen labels. |
| 1 | Settings explains the effect of VAT and currency defaults and fits at 320px, 390px, and 1280px. |
| 1 | Settings retains the edited name and address through tab switches and after a refused save, with the error shown beside the identity controls. |
| 1 | Users create form focuses the required identity field, contains its dialog, exposes the role access summary, keeps submission reachable, and restores trigger focus at 320px, 768px, and 1280px. |
| 1 | Profile photo crop focuses Cancel, supports keyboard zoom, fits at phone/tablet/desktop widths, closes with Escape, restores focus to Choose photo, and does not upload on cancellation. |
| 1 | Destructive confirmation focuses Cancel, dismisses safely before a request, blocks Escape and header dismissal while busy, retains refusal feedback, and restores focus at 390px. |
| 1 | Design create/edit dialogs focus Design Name, fit and keep actions reachable, and restore trigger focus at 320px, 768px, and 1280px. |
| 1 | Order phase confirmation shows the correct adjacent lifecycle phases, focuses Cancel, restores focus on Escape, and keeps both direction controls 44px square at 320px and 390px (desktop focus check at 1280px); successful synthetic phase change opens the contact prompt focused on Done with the no-contact fallback. |
| 1 | Job Ticket waits for order payment history, shows retry and marks missing payment details on a printable fallback after failure, then displays the payment rows after retry; action is named Print Job Ticket. |
| 1 | POS item details focuses the safe quantity value, shows keyboard focus on the next stepper action, fits at phone width, and restores focus to its cart-line trigger after Escape. |
| 1 | POS DTF and sublimation print controls calculate front-only and front/back rates by selected sizes and quantity, enable back-size selection only for two-sided DTF, allow printing-cost override, and show the charge in the cart breakdown. API responses are synthetic. |
| 1 | Order Production Detail displays aggregate printing cost and VAT rate/amount in Job Specifications using synthetic order data. |
| 1 | Order Production Detail omits payment methods from the form, history rows, and undo confirmation while recording and undoing a synthetic payment at 390px. |
| 1 | Users image view exposes each profile edit action as a keyboard button with a visible focus ring, opens the edit dialog on Enter, and restores focus after Escape at phone width. |
| 1 | Design image view exposes each edit action as a keyboard button with a visible focus ring, opens the edit dialog on Enter, and restores focus after Escape at phone width. |
| 1 | Shared DateField provides 44px phone controls, stays inside 320px and 390px viewports, moves focus into month/year grids, and returns focus to its input on Escape. |
| 1 | User create save blocks Escape and header dismissal while pending, retains entered staff fields and announces a synthetic server refusal, then dismisses normally with trigger focus restoration. |

- On November 9, 2026, all 80 Chromium responsive checks and `npm run
  check:full` passed after polishing Retail Sales calendar layouts and adding
  Month/Week coverage at phone, tablet, and desktop widths. Receipt and API data
  were synthetic; no backend or database writes occurred. Impeccable returned
  no findings for the changed UI targets.

- On November 9, 2026, the 5 focused Retail Sales and Custom Orders month-view
  checks passed with 11 synthetic records per day, verifying nine visible cards,
  `+2 more`, and access to the full day list. `npm run check:full` passed, and
  Impeccable returned no findings. The suite now contains 81 checks.
- On November 9, 2026, the full 81-check Chromium responsive suite and
  `npm run check:full` passed after the nine-card month-view change. The first
  concurrent run had one unrelated 30-second Inventory button timeout; the
  sequential full rerun passed all checks. Impeccable reported no findings.

- On November 7, 2026, all 73 responsive Chromium checks and `npm run
  check:full` passed after verifying pending User save dismissal protection and
  refused-save recovery. The deferred 409 response was synthetic; no user was
  created or updated.

## Repository and integration checks

- On November 7, 2026, all 20 responsive Chromium checks passed after adding
  Inventory branch-scope and misleading-empty-state coverage. `npm run
  check:full` passed, and `impeccable detect --json` returned no findings for
  the changed UI; checks used synthetic API responses.
- On November 7, 2026, the branch-scope placement update passed the full
  21-check Chromium suite, npm run check:full, and Impeccable detection. Its
  focused responsive check verifies the control at phone, tablet, and desktop
  widths across four pages, checks for horizontal overflow, and confirms staff
  do not see it.
- On November 7, 2026, all 23 Chromium responsive checks passed after adding
  minimized-navigation tooltip and branch-scope loading/error coverage. npm run
  check:full passed, and Impeccable detection returned no findings for that
  changed UI.
- On November 7, 2026, all 24 Chromium responsive checks passed, including the
  failed-refresh Inventory state. npm run check:full passed and Impeccable
  detection returned no findings.
- On November 7, 2026, all 25 Chromium responsive checks passed, including
  last-loaded warnings after refresh failures across five list modules.
  `npm run check:full` passed and Impeccable detection returned no findings.
- On November 7, 2026, all 31 Chromium responsive checks passed, including
  named Audit Log filters and filtering behavior at six phone-to-desktop widths.
  `npm run check:full` passed and Impeccable detection returned no findings.
- On November 7, 2026, all 32 Chromium responsive checks passed, including
  Add Stock dialog focus entry, Escape dismissal, and trigger focus restoration.
  `npm run check:full` passed and Impeccable detection returned no findings.
- On November 7, 2026, all 34 Chromium responsive checks passed, including
  generated insight detail dialog dimensions at 390px and 1280px. `npm run
  check:full` passed and Impeccable detection returned no findings.
- On November 7, 2026, all 35 Chromium responsive checks passed, including
  page identity, page overflow, and runtime error checks across 20 admin routes
  and view variants at 320px, 768px, and 1280px.
- On November 7, 2026, all 35 Chromium responsive checks and `npm run
  check:full` passed after making the Dashboard's Refresh action visible beside
  its existing icon. No new test was needed because the change preserves the
  already-covered route and refresh interaction; Impeccable detection reported
  no findings for the changed component.
- On November 7, 2026, the focused Customer save-failure check passed at 390px.
  It uses a synthetic 409 response and confirms the existing role=alert,
  retained dialog, and preserved form values. It made no real API write.
- On November 7, 2026, the focused calendar move-refusal check passed at 390px.
  A synthetic 409 response leaves the dialog and selected date available; a
  corrected retry then succeeds. No real API write was made.
- On November 7, 2026, all three expanded admin route scans passed. Twenty
  routes and variants were checked at six widths (320, 390, 768, 1024, 1280,
  and 1440px) for page identity, page overflow, and uncaught runtime errors.
- On November 7, 2026, both mobile calendar checks passed at 320px and 390px.
  Day buttons meet 44px width/height; populated and empty day dialogs show the
  expected content and remain within the viewport.
- On November 7, 2026, the three POS recovery checks passed in focused Chromium
  runs. They use intercepted API responses to verify committed-sale
  reconciliation, same-key retry after an unresolved status, and short-stock
  feedback/catalogue refresh; no real writes were made.
- On November 7, 2026, all 47 Chromium responsive checks passed, including the
  POS recovery cases above. The suite used synthetic API responses and made no
  real database writes.
- On November 7, 2026, both Orders toolbar target checks passed at 320px and
  390px. A 390px rendered capture confirmed the wrapping; toolbar controls meet
  44px height without page overflow.
- On November 7, 2026, `npm run check:full` passed after the Orders touch-target
  update, including schema and static gates plus frontend and backend production
  builds. `impeccable detect --json` returned no findings for the changed UI.
- On November 7, 2026, the Customer and Inventory touch-target checks passed at
  320px and 390px, including the Customer create dialog, stock table/gallery,
  and Design Repository. Each interaction used synthetic API fixtures.
- On November 7, 2026, all 51 Chromium responsive checks passed after the
  Customer and Inventory touch-target updates. `npm run check:full` passed,
  including frontend and backend production builds, and Impeccable detection
  returned no findings for the changed UI targets.
- On November 7, 2026, the two Inventory form checks passed at 320px and 390px.
  They verify the labeled 44px image chooser, reduced preview bounds, submit
  action reachability, required-field focus, Escape dismissal, and focus return;
  the short-landscape form/save check also passed.
- On November 7, 2026, all 52 Chromium responsive checks passed and
  `npm run check:full` passed after the Inventory form refinement. Impeccable
  found only existing Geist overused-font warnings in unchanged base font
  declarations.

- On November 7, 2026, all 19 Chromium responsive checks passed after adding
  synthetic branch-context routing coverage. `npm run check:full` also passed;
  these UI checks used loopback servers and synthetic API responses only.
- On November 7, 2026, the POS customer lookup/contact check passed in
  Chromium. The SQL transaction test passed against the isolated local database
  `codex_pos_validation_20261107`, including rollback, retry replay for sales and
  orders, contact preservation, branch/name matching and phone validation; the
  production database was not used. Eight concurrent same-name resolutions
  yielded one customer and seven explicit duplicate refusals.
- On November 7, 2026, the first full Chromium run exposed stale responsive
  selectors for required-field asterisks and the renamed stock dialog. Those
  selectors were updated, and the full 15-check Chromium suite then passed twice.
- On November 7, 2026, `npm run check:full` and the strict migration replay
  passed after the POS customer-contact changes.
- On November 6, 2026, all 12 responsive checks passed locally in Chromium and
  WebKit. The full repository check and strict migration replay also passed.
- `npm run check:full` runs the schema snapshot check, type checks, static
  gates, and both production builds. The migration replay gate is
  `node supabase/scripts/replay-migrations.mjs --strict`.
- On November 6, 2026, a 320px Chromium session against a disposable Supabase
  stack completed a card sale after the first response was dropped. The
  transaction lookup returned the committed payment, inventory decreased once,
  and the receipt rendered to PDF through the browser print styles.
- On November 7, 2026, all 53 responsive Chromium checks passed after adding the
  Settings VAT/currency guidance check at 320px, 390px, and 1280px. The first
  full run transiently showed the application error screen in both focus-ring
  cases; those passed on isolated and clean full reruns. `npm run check:full`
  passed.
- On November 7, 2026, all 54 responsive Chromium checks passed after verifying
  the Users create dialog at phone, tablet, and desktop widths. `npm run
  check:full` passed. One run concurrent with the repository build had a focus-
  ring case encounter the app error screen; the standalone full suite passed.
- On November 7, 2026, all 55 responsive Chromium checks passed after verifying
  Design create and edit dialogs across phone, tablet, and desktop widths.
  `npm run check:full` passed; the suite was run separately from the build to
  avoid modifying its served artifacts during browser execution.
- Physical iPhone Safari and Android Chrome checks remain open, including the
  software keyboard and device rotation.

- On November 7, 2026, all 56 Chromium responsive checks passed after correcting order phase progression to use the shared lifecycle and adding work-phase confirmation focus coverage. `npm run check:full` passed; Impeccable returned no findings for the changed phase components. The browser suite used synthetic API responses and made no real writes.

- On November 7, 2026, the focused order phase browser check passed after verifying 44px navigation targets at 320px and 390px, desktop sizing at 1280px, correct adjacent phases, and dialog focus return.
- On November 7, 2026, the focused Customer save-failure check passed with a deferred synthetic refusal, verifying pending-save feedback, blocked Escape dismissal, an announced API error, and retained form values. No backend write was made.
- On November 7, 2026, all 57 responsive Chromium checks passed, including the Customer edit refusal case. Customer create/edit checks used synthetic API responses and made no backend writes.
- On November 7, 2026, all 58 responsive Chromium checks and `npm run check:full` passed after verifying Settings identity save-error placement. Impeccable returned no findings for Settings. The synthetic refused update made no backend write.
- On November 7, 2026, all 59 responsive Chromium checks passed, including Customer whitespace-only name validation. `npm run check:full` passed, and the synthetic case sent no backend request for invalid input.
- On November 7, 2026, all 66 responsive Chromium checks and `npm run check:full` passed after aligning Analytics report headings, shell titles, and history links. The synthetic route scan confirmed matching card and shell titles at phone, tablet, and desktop widths; no real data was used.
- On November 7, 2026, all 67 responsive Chromium checks and `npm run check:full` passed after changing shared card headings to `h2`. The focused scan verified `h1` → `h2` on Dashboard, Analytics, and Settings, plus a nested `h3`, at 320px and 1280px. API data remained synthetic.
- On November 7, 2026, all 67 responsive Chromium checks and `npm run check:full` passed after showing labels on Inventory and Design Repository actions at phone widths. The existing toolbar checks cover all three surfaces at 320px and 390px with synthetic API data.
- On November 7, 2026, all 67 responsive Chromium checks and `npm run check:full` passed after explaining that Timeline A is the Sales Performance baseline and Difference/Growth compare Timeline B against it. The route scan verifies that description at phone, tablet, and desktop widths using synthetic data.
- On November 7, 2026, all 67 responsive Chromium checks and `npm run check:full` passed after correcting Order Detail section heading levels. The route scan verifies the h1 → h2 → h3 hierarchy at phone, tablet, and desktop widths using synthetic data.
- On November 7, 2026, all 67 responsive Chromium checks passed after asserting the POS completion title is an h2 inside the live status region. `npm run check:full` passed, and the Impeccable detector returned no findings for the changed targets. Payment calls used synthetic API responses and made no backend writes.
- On November 7, 2026, all 67 responsive Chromium checks and `npm run check:full` passed after verifying the post-phase contact prompt focuses Done and explains missing customer contact details. The successful phase update was synthetic and made no backend write; Impeccable returned no findings for changed UI targets.
- On November 7, 2026, the focused Job Ticket check passed for pending payment history, failed-read warning and printable fallback, and successful retry. The run uses synthetic responses and makes no backend writes.
- On November 7, 2026, all 68 responsive Chromium checks and `npm run check:full` passed after adding Job Ticket payment-read loading, failure, print-warning, and retry coverage. Impeccable reported no findings for the changed targets; all payment responses were synthetic.
- On November 7, 2026, all 68 responsive Chromium checks and `npm run check:full` passed after verifying populated and empty calendar day-dialog focus. The date move remained synthetic; Impeccable returned no findings for the changed targets.
- On November 7, 2026, all 69 responsive Chromium checks and `npm run check:full` passed after adding POS item-details safe initial focus, visible keyboard focus, phone-width fit, and Escape focus return coverage. The cart remained synthetic and unchanged.
- On November 7, 2026, the focused Users image-view keyboard check passed for a visible focus ring, Enter activation, initial edit-field focus, and Escape focus return at 390px. User data remained synthetic.
- On November 7, 2026, all 70 responsive Chromium checks and `npm run check:full` passed after exposing Users image-view profile editing to keyboard users. The check covers visible focus, Enter activation, initial edit-field focus, Escape focus return, and phone-width fit with synthetic user data; Impeccable reported no findings for the changed targets.
- On November 7, 2026, focused Users and Design image-view keyboard checks passed for visible focus, Enter activation, initial edit-field focus, and Escape focus return at 390px. The records and artwork responses remained synthetic.
- On November 7, 2026, the focused shared DateField check passed at 320px and 390px for 44px controls, popup bounds, month/year focus handoff, and Escape focus return without closing Order Details. POS responses remained synthetic.
- On November 7, 2026, all 72 responsive Chromium checks and `npm run check:full` passed after improving shared DateField phone targets and month/year keyboard focus. Impeccable reported no findings for the changed targets; the browser suite used synthetic data.
- On November 7, 2026, all 71 responsive Chromium checks and `npm run check:full` passed after sharing the keyboard-accessible edit action across Users and Design Image Views. Impeccable reported no findings for the changed targets; the responsive checks used synthetic data.
- On November 7, 2026, the calendar touch-rescheduling check verified initial keyboard focus on the first job in the populated day dialog before using its move action. The order update remained synthetic.

- On November 8, 2026, `npm run check:full` passed after adding the optional
  inventory item description field, including schema snapshot, type/static checks
  and frontend/backend production builds. Strict static migration replay passed.
  The pending migrations applied successfully to the local Supabase stack, and a
  query confirmed `inventory_items.description` is `text NOT NULL DEFAULT ''`.
  No remote database writes were made.

- On November 8, 2026, the focused UOM browser check passed for quick creation, selection in the item form, arrow navigation, and catalog listing using synthetic API responses. The full 73-check run from before this addition completed with 71 passes and two failures in existing staff stock-details and branch-scope checks; neither failure exercised the UOM flow. The local Supabase migration was applied and a transaction tested UOM insert/read and normalized duplicate rejection, then rolled back. The only connected hosted Supabase project had no development branches, so no hosted database was modified.
- On November 8, 2026, the UOM interface redesign passed `npm run check:full`, the Impeccable detector, and its focused Chromium check at phone and desktop sizes, including catalog search and the 44px mobile arrow target. The full 74-check responsive run completed with 72 passes; the same two existing stock-details and branch-scope checks still fail. The test inventory now includes the UOM coverage.
- On November 8, 2026, the UOM browser check also covered rename, disable/re-enable, mixed bulk deletion with a referenced unit refused, and complete bulk deletion. The focused check passed. The migration applied to the local Supabase database; a SQL check verified ID backfill, rename propagation, retention of an already-assigned disabled UOM, rejection of new assignment to a disabled UOM, and FK-protected deletion, with test rows cleaned up inside the check. The full 74-check run completed with 72 passes and the same two stock-details SKU visibility and inventory branch-scope failures.
- On November 8, 2026, the UOM flow was revised to remove enabled/disabled status and the Actions column, use the app-wide toolbar-only table header, and open edit from a row click. The focused browser check verifies those conventions and keyboard row editing. The migration removing `uoms.enabled` applied locally; SQL checks verified linking, rename propagation, in-use delete protection, successful delete after references are removed, and cleanup of all test rows.
- On November 8, 2026, the final UOM verification passed `npm run check:full`, strict migration replay, and the focused browser check. A local SQL check verified UOM-to-inventory ID linking, rename propagation, and FK-protected deletion, then removed its test rows. The full 74-check responsive run completed with 72 passes and the same two unrelated stock-details SKU visibility and inventory branch-scope failures. The migration version was aligned to the version already recorded by the live Supabase project.
- On November 8, 2026, inventory categories gained a shared catalog with a backfill, stable item references, canonical name sync on rename, and FK protection while in use. The local SQL check passed for legacy suggestion preservation, category ID linking, unknown-category rejection, rename propagation, and in-use delete protection with test records cleaned up. Focused category and UOM browser checks passed; `npm run check:full` and strict migration replay passed. The full 76-check responsive run completed with 74 passes and the two previously documented stock-details SKU visibility and inventory branch-scope failures. Live migration `20261108114305` applied to PRINTSYNC; read-only verification confirmed all 60 inventory items linked, zero name mismatches, and 18 catalog entries.
