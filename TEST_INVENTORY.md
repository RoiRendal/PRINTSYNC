# Test inventory — what the suites actually guard

"2,397 tests" is a number, not an argument. This document maps each guarantee the
system makes to the check that would catch it breaking — and states plainly what is
**not** covered, because a suite that claims everything is a suite nobody should
believe.

Written for the capstone defense: every row below can be pointed at in the
repository, and every command can be run in front of the panel.

---

## The suites

| Suite | Files | Tests | Runtime | Runs |
| --- | --- | --- | --- | --- |
| Backend unit | 40 | **841** | ~10s | every push (CI) |
| Backend integration | 3 | **65** | ~70s | by hand, against a local Docker stack |
| Frontend unit | 100 | **1,487** | ~25s | every push (CI) |
| End-to-end (Playwright, chromium) | 3 | **4** | ~1 min | separate workflow (CI) |
| **Total** | **146** | **2,397** | ~1 min for the two full tiers | |

```bash
npm run test:fast          # types + unit + static gates, both workspaces
npm run test:full          # the above + every build + both repository gates
npm run test:acceptance    # backend integration + frontend e2e (needs a running app)
```

Last full-suite verification on 2026-11-01: `npm run test:full` passed, including
the current 841 backend unit tests and 1,487 frontend tests. The schema snapshot,
static gates, type checks, and production builds also passed. This command does not
run the backend integration or Playwright e2e suites.

Acceptance tests were not run on 2026-11-01. Docker is available and the local
Supabase database and API gateway are healthy, but the Vector container is
unhealthy. The running backend is configured for a hosted Supabase project rather
than the local Docker stack, and the integration and E2E test environment variables
are absent. Do not enable write tests until the backend is pointed at a disposable
test project; Playwright also needs an explicit, running test app (`E2E_BASE_URL`).

The integration suite is excluded from CI on purpose — it needs credentials, and CI
must not hold them. It runs against a disposable local Supabase stack instead; see
`supabase/README.md`.

---

## The guarantees, and the check that would catch a regression

The right-hand column is the point. Each of these failures is **silent**: nothing
visibly breaks, no error is raised, and the damage is discovered later.

| Guarantee | If it broke, you would see | Guarded by |
| --- | --- | --- |
| A staff account cannot read or write the other shop's data | nothing — the request succeeds and returns the wrong shop's rows | `branchIsolation.test.ts` (an unassigned profile is refused rather than defaulted; a foreign row is refused as **404**, so an id cannot be probed for existence); `crossBranchRefusal.test.ts` ("lists only the caller's branch", "looks the supplier up by id **and** branch, so a foreign id misses entirely"); `api.test.ts` ("scopes every operational list to the caller's branch", "refuses a cross-branch order lookup with a 404, not an empty list") |
| The branch comes from the session, never from the client | a `?branch_id=` parameter would silently widen access | `branchSourceGate.test.ts` — a source gate over `src/routes/**` and `src/modules/**` (37 files, 2 sanctioned exemptions), run in CI on every push and in `test:full` |
| A retried sale is not charged twice | duplicate revenue and duplicated stock | `api.test.ts` ("replays the original sale when the same idempotency key is submitted twice"); `usePOSCheckout.test.ts` ("records the committed transaction, retires the attempt, and shows success"); e2e "a retail sale completes, and replaying the attempt does not charge twice" |
| A stale edit cannot overwrite a newer one | a lost update, silently | `api.test.ts` ("refuses an order save that was based on a stale version"); `orderPatchSchema.test.ts` (a version is required, not optional); e2e "a lost race is refused with both versions, not silently overwritten" |
| Every destructive action leaves a trace | no record at all — the audit log is the only trace of a hard delete | `audit.test.ts` (the write fills request id, address and client string; a failed write **raises** rather than being dropped; the list is branch-scoped and head office still sees unknown-branch rows) |
| A receipt can be erased only after it has been voided | a live sale deleted with its stock returned months later and its revenue quietly dropped — nothing on screen changes while the books are rewritten | `RetailSalesTable.test.tsx` ("stays dead until a voided receipt is ticked — a live sale does not qualify", "never puts a custom order on this list, whatever the orders store holds", "narrows a mixed selection to the voided receipts and names only those"); `ArchivedRecordsTable.test.tsx` (the same scoping in the archive, including "an erased receipt announces nothing"); `payments.service.test.ts` ("deletes a voided sale, scoped to the caller's branch", "does not reverse a sale that is already voided") |
| Money arithmetic cannot drift between the screen and the server | totals that reconcile on one screen and not another | `orderTotals.test.ts` ("subtracts what was paid from what the order is worth", "never returns a negative balance", "is the same arithmetic the screen and the ceiling both use") |
| An order's record has an address, and the two screens that show it cannot disagree | the dialog and the page compute the same figure two ways, or the record cannot be reopened by its own URL | `OrderDetailPage.test.tsx` (the record reads from the address it names and survives a deep link; the phase gate, the change note and the payment figures are pinned on the page); `useOrderPhaseAdvance.test.ts` (one move implementation: the version travels with the write, a second click is dropped, a lost race is said in words) |
| A phase move is confirmed before it is written | a stray click on an arrow silently moves a job along the board — the floor's most frequent write, sitting one mis-tap from the progress bar — and a job with an unpaid balance leaves with the money still owed | `OrderDetailPage.test.tsx` ("asks the question on the arrow alone, and writes nothing yet" — the dialog names both ends of the move and `updateOrder` has not been called; "writes the move once the question is answered yes" — the version still travels with the write and the board follows the server; "leaves the phase where it was when the question is answered no"; "asks the same question of the arrow backwards"; "says the balance is outstanding when Delivered would hand the goods over") |
| A promise date can be moved after the floor has started, and nothing else can | the calendar's headline interaction dead on the part of the board that needs it — a shop cannot push back a job already in production, so the calendar is decoration — or the other way: `{dueDate, notes}` slipping past the gate and re-pricing a job the floor is already working to | `orders.service.test.ts` ("moves a promise date on an order that has left Pending" — the compare-and-swap carries no `status` predicate and the payload names the new date; "still refuses a date move that travels with content" — one field of content re-freezes the whole write; "refuses a line-item edit even when it also moves the date" — that path re-prices and re-reserves stock, so it is content whatever else is sent) |
| Every work phase is told apart by colour, and no two phases share one | six phases that all render the same grey — the state the app was in between 2026-10-04 and 2026-10-24 — or two that collide; and the overdue red losing its meaning because a phase borrowed it | `phaseTone.test.ts` (six phases resolve to six distinct fills, not just six distinct names; no phase maps to red; every coloured phase is in the legend); `OrdersTable.test.tsx` ("gives the six phases six different tones, none of them red"); `OrderDetailModal.test.tsx` (both places the dialog draws the phase); `OrderDetailPage.test.tsx` (each phase in its own family, written as six literal pairs so a colour cannot change by editing the table it is tested by); `OrdersCalendar.test.tsx` ("gives every phase its own colour", "never paints a phase red, because red means late", "spells the colours out in a legend, so the grid is not colour-only") |
| A recorded payment is undone, never silently erased | a mistyped deposit erased with one click, the balance moving with no account of what was taken back — or an undo that writes before the cashier has read the question | `OrderDetailPage.test.tsx` ("offers an undo on every recorded payment, each named for its money" — one square per row, distinguished by method, amount, day and note; "asks the question first, and writes nothing until it is answered" — the shared dialog names the payment and says the balance goes back up, and `remove` has not been called; "takes the payment off the order and moves the figures back when confirmed" — `remove('pay-1')`, the row leaves, the card shows the server's new figures; "leaves the payment where it was when the question is answered no"; "keeps the payment and says why when the undo is refused" — the server's own words through the panel's alert, the row intact); `orderPayments.service.test.ts` (the delete route: branch resolved through the parent order, a foreign payment refused, 404 for an unknown id) |
| The floor is prompted to reach the customer after a phase move, with working links | the shop knows the job advanced and the customer does not — and a phone number the user has to retype is a number that does not get called | `OrderDetailPage.test.tsx` ("prompts to tell the customer once the move is written" — the prompt names the customer and the phase reached; "makes the email and phone reachable, not just readable" — `mailto:` for the email, and a `tel:` href with the display's spacing stripped; "does not prompt before the question is answered"; "does not prompt when the question is answered no"; "says so plainly when the order has no linked customer"; "falls back to the name when the customer read fails") |
| A weak password cannot be set, and one that is set actually works | an account created but locked out; or `password123` accepted | `passwordPolicy.test.ts`; `usersRoutes.test.ts` (the real route applies the rule, before the service is reached); `passwordAcceptance.test.ts` (a password the rule allows signs the new account in) |
| A failure is described, not leaked | a database error surfaced as a user error, or vice versa | `customers.service.test.ts` ("reports a database failure as an outage, not a rejection"); `users.service.test.ts`; `checkoutErrors.test.ts` |
| The screen does not show stale data after a write | a list that quietly refetches and drops a pending edit | `createListStore.test.ts` ("does not refetch while the cached page is still fresh", "forceRevalidate bypasses the staleTime window entirely") |
| Analytics count every money / demand source, branch-scoped, and never silently truncated | a revenue or demand figure that is quietly wrong — PostgREST stops at 1,000 rows, or custom-job money and materials are simply not counted | `analytics.test.ts` (revenue counts receipts **and** order payments; the payments read pages like the receipts read and stays branch-scoped through `order.branch_id`; "adds custom-job payments to the bucket of the day they were received"; product trends and the forecast count `order_items` — "adds a job line to the bucket of the day its order was taken", "lets a custom-only item trend like any other", "dates a job line in the period of its order, not its delivery", "skips a job line no inventory item was linked to"; "narrows each read to the branch: sales via transaction, jobs via order"); `pagination.test.ts` |
| The till's catalogue is the whole shelf, not the page the Inventory table is showing | a cashier cannot ring up any item that happens to be on a table page they are not looking at — and paging the table to a two-row page two leaves the till with two tiles | `POSPage.test.tsx` ("renders every item the till read, not the table page the shared store holds" — 25 tiles while the shared store answers with two page-two rows; "renders nothing that only exists on the shared store's current page"; "loads its own catalogue when the till opens"; the loading form and the failed-read retry); `inventoryApi.test.ts` ("pages through the whole shelf until a short page ends the table", "asks for the server's maximum page size, page by page", "refuses to call an endless stream of full pages a complete catalogue", "propagates a failed page rather than returning the partial read"); `useCatalogStore.test.ts`; `index.test.ts` (cleared at sign-out; primed at sign-in, because the alert generator watches the shelf; revalidated on the `inventory` event) |
| An edited order still costs what it was quoted at | a job rung up at 8% with ₱100 off reopens at 12% and full price, recomputes a higher total, and saves it over the order — and the job ticket folds the printing charge into its VAT because the header figure was written as zero | `usePOSCart.test.ts` ("restores the VAT rate and the whole-cart discount the job was rung up with", "falls back to the shop’s own rate only when the order records none", "keeps a recorded 0% rate — VAT switched off is a rate, not a missing one"); `usePOSCheckout.test.ts` ("carries the VAT rate and the cart discount onto a new order", "carries them back onto the edited order too"); `printableDocument.test.ts` ("separates a stored cart discount from the VAT instead of folding one into the other"); `orderRpcInsertColumns.test.ts` ("sums the printing charge before the header row is written" — the defect that wrote 0 into `orders.printing_cost`) |
| A completed sale empties the basket it was rung up from | the next customer starts with the last customer's items already in the cart, and one click rings them up again — money taken twice for goods sold once | `usePOSCheckout.test.ts` ("empties the basket at the beat, not while the receipt is on screen" — not before the panel has been read, because its header counts the lines; "leaves the basket alone when the sale is refused"; "keeps the basket for an edit, whose order id the page still needs"); `POSPage.test.tsx` ("leaves the till ready for the next customer, not holding the last sale" — a real ring-up through Quick Pay, and the cart reads "No items in cart." afterwards) |
| Editing an order says it is an edit, and ends where the order lives | a saved edit that reads as a new job, so the cashier looks for a second order in the pipeline — or a till that strands them on a stale success panel with an order loaded in a cart nobody is editing any more | `POSCheckout.test.tsx` ("says Update Order, not Create Order, when an existing order is being edited", "reports a saved edit as an update rather than a new order"); `POSPage.test.tsx` ("leaves the till for the edited order once the success panel has had its beat" — the order's own page is on screen after the panel's two seconds; "waits for the job ticket to be closed before leaving" — the print dialog is not torn down by the handoff) |
| A custom order cannot be saved without a promise date | a job with no date reaches the board: it is invisible to the Due Date column's overdue warning and to the calendar that plots jobs by promise date, so the shop cannot see the work coming — and the till offers a button whose request the API now refuses | `orderCreateSchema.test.ts` (a create with no date, with `''`, and with a date the calendar does not have is refused; a real date passes through untouched; a PATCH may still omit it, so a job written before the rule keeps its place on the board); `POSCart.test.tsx` ("will not start checkout while the date is missing" — the button is disabled and the panel names the missing step; "asks for the customer first when both are missing"; "leaves a counter sale alone — a walk-in has no date to promise"); `usePOSCheckout.test.ts` ("refuses a custom order with no due date, and writes nothing", "refuses an edit that would clear the promised date") |
| The calendar's window holds every job it draws, and admits what it cannot show | a month that looks complete while jobs are missing: one taken before 08:00 shown on the previous day, a busy month cut at PostgREST's silent 1,000, or a job with no due date that has nowhere to sit | `orders.calendar.test.ts` ("windows the due date, on the board only, with a total order for paging" — the window is inclusive at both ends and `id` breaks ties; "windows created_at in the SHOP zone, not UTC" — 1 Oct begins at 16:00 UTC; "pages until a short page, so a busy month is not cut at PostgREST's silent 1,000" — offsets `[0,999]` then `[1000,1999]`; "dates a job in the shop's day, not UTC's"; "reports the jobs a due-date calendar cannot place, with their count"; "caps the preview at 100 but reports the true count"; "does not look for one at all when the calendar is plotted by order date"; "is registered before `/:id`, or Express reads 'calendar' as an order id") |
| The grid draws the period it names, on the days the jobs are due | a job in the wrong column, a leading week left blank because the read asked for the month instead of the grid, a month that jumps a month when paged from the 31st, or a busy day whose extra jobs are silently cut | `calendar.test.ts` ("starts on the Sunday before the 1st" — October 2026 opens on 27 September; "asks for the GRID, not the month"; "clamps to the target month instead of skipping it"; "refuses a date the calendar does not have"; "is always six rows of seven, so the grid never changes height"; "names a day in full, without asking the machine what language it speaks"); `OrdersCalendar.test.tsx` ("draws six weeks and puts each job in the day it is due", "asks for the visible grid, not the month", "marks a job whose promise date has passed", "draws seven days, not forty-two", "steps a week at a time", "shows three and counts the rest" — the fourth job is counted, not dropped; "opens the whole day when the overflow is pressed", "lists the undated jobs when the footnote offers to", "drops the undated footnote when jobs are placed by order date"); `OrdersPage.test.tsx` ("draws the grid, not the table, when the URL asks for the calendar", "leaves the table exactly as it was when the URL says nothing", "falls back to the table on a shape this board cannot draw", "draws seven days when the URL asks for the week"); `ViewSelect.test.tsx` ("refuses a calendar shape on a surface that never asked for one") |
| A dragged job asks before it moves, and cannot silently overwrite a newer edit | a slip of the hand on a busy month moves a promise date the customer was told, with nothing asked and no way back — or a drag landing on top of someone else's edit and winning | `OrdersCalendar.test.tsx` ("asks before writing, and names both days in full" — nothing is written until the question is answered; "writes the date with the version the grid was drawn from" — `{ dueDate }` alone, carrying `updatedAt`; "keeps the question open with the server's own words when the move is refused"; "does not ask when a job is dropped back on its own day"; "offers no drag at all when the board is plotted by order date"; "opens the same question on M, on the date the job already has" — the keyboard path into the same dialog; "writes the date that was typed"; "will not write a date the job already has"; "ignores M with a modifier held, so browser shortcuts still work") |
| A filter that applies is a filter you can see and change | the board's status filter quietly narrowing the calendar with no control on screen — a screen that lies about what it is showing, and a search whose "+N more" counts jobs the search had already excluded | `OrdersCalendar.test.tsx` ("offers the same status and payment filters the table does", "sends the chosen status to the server with the window", "narrows the grid to what the search matches", "counts the overflow against the MATCHES, not the whole day"); `OrdersPage.test.tsx` ("plots by the order date when the URL says so", "writes the anchor into the URL when it is changed") |
| The till's list shape is the same picker as its tiles | a shape that renders but cannot sell — the list looks like a catalogue and a click does nothing, so the cashier has to learn a second way to add an item — or a view choice that silently resets on refresh | `POSCatalog.test.tsx` ("carries no picture in a row, though the grid still shows one", "adds to the cart when a row is clicked", "still refuses an item with no stock" — the last two also assert the row renderer drew, not the grid standing in for it; "leads the filter row, left of the category dropdown"; "offers the shared two views, in reading order, and hands the choice back to the page"); `POSPage.test.tsx` ("opens on the rows when the URL asks for the list", "falls back to the tiles on a value that was never a view", "writes the chosen shape, and the till follows it") |
| A low-stock alert cannot miss an item off the table's page | an item sinks below its reorder level and nobody is told — the shelf's real state stays invisible until someone happens to page it into view, and the item is missed for good by a user who never does | `useNotificationGenerator.test.ts` (the twenty-fifth item's crossing rings while it sits on "page two"; a crossing recorded on the Inventory table's own store is ignored; a first sight — the sign-in read, a deleted item's return — is silent, so a shop with twenty-two low items gets no twenty-two bells; a move made while signed out still reports; alerts switched off replay nothing) |
| A status-move alert cannot miss a job off the board's page, or filtered out of it | a job advances and nobody is told — the board's real state stays invisible until someone pages it into view (or clears the status filter they set), and the job is missed for good by a user who never does | `useNotificationGenerator.test.ts` ("announces a move for a job that was never on the board's page" — the whole board holds it, the page the user is on does not; "ignores a move that happened only on the board's page" — the half that makes a swapped read fail; "still reports a move made while the board was parked on another page"); `useAllOrdersStore.test.ts` (the whole board in one load, primed once, a failed refresh keeps the last good board, cleared on reset); `ordersApi.test.ts` (`listAll` pages until a short page, asks for the server's maximum page size, one request when the board fits, refuses an endless stream of full pages, propagates a failed page); `index.test.ts` (the board is primed at sign-in and revalidated on an `orders` change, and a store nothing loaded is left alone) |
| A receipt line's figures come from the whole shelf, not from the page the Inventory table is showing | the same receipt shows different money depending on where the Inventory table happens to be paged — an item on page two falls into the "the catalogue no longer carries it" branch and its line is quoted at the recorded price, with a synthesised sku and no image or category | `RetailSalesTable.test.tsx` ("prices a receipt line from the shelf, not from the recorded line price" — the shelf's ₱275.00 shows and the recorded ₱250.00 does not, with the table's own store answering with a decoy row; "keeps the line on the shelf even when the table's own store holds nothing for it") |
| The Visual Assets panel shows the product image for the line, whatever page the Inventory table is on | the panel says "No product image" beside a job whose product has one — the lookup saw only the table's page, and the answer changed with wherever it was paged | `OrderVisualAssets.test.tsx` ("shows the shelf image, not the one the table's page is holding" — the two stores are mocked with different images, so a composition pointed back at the page shows the wrong picture; "says no image when the shelf does not carry the item, whatever the page holds"; "shows both the product and the line's own design for a custom order") |
| The archive carries the same line data as the live list, whatever page the Inventory table is on | a restored record shows different line figures than the identical live one — an item on page two fell into the "the catalogue no longer carries it" fallback (recorded price, synthesised sku, no image or category) | `useArchivedRecords.test.ts` ("maps an archived line onto the shelf row, not onto the table's page" — the shelf's ₱275.00 and its sku/image, with the table's own store answering with a decoy row; "resolves a line the table's page no longer holds"; "keeps the recorded line for an item the shelf genuinely does not carry" — the honest fallback, not a lookup failure) |
| A live stream cannot deliver the wrong branch's change | a second shop's sale appearing on the first shop's screen | `eventsStreamBranch.test.ts` ("greets the client with its own branch, so a mis-scoped stream is visible", "does NOT deliver a change made in the other branch", "does not let a forged branch claim a foreign change") |
| A shipped image's name matches its bytes | a mislabelled asset that only fails when something stops sniffing | `imagePolicy.test.ts` (the gate, and the URL allowlist that decides which stored strings may become an `<img src>`) |

---

## Static gates

Not tests, but they fail the build the same way. They exist because the failure they
catch is invisible in a diff.

| Gate | Checks | Scope |
| --- | --- | --- |
| `check:branch-source` | no route or service reads a branch from query, body or headers | 38 files, 4 sanctioned exemptions |
| `check:image-formats` | every shipped image's bytes match its extension | 1 image, 4 non-image files ignored |
| `check:visual-language` | the flat-style design system's rules hold | 227 files |
| `check:shared-types` | the frontend and backend agree on the contract | 65 package names, 225 files |
| `replay-migrations` | the migration set replays from empty and leaves no stale function arity | 75 migrations, 0 errors, 93 notes |

All five run in CI on every push. Four also run in `test:full`; the migration gate is
CI-only and can be run by hand with `node supabase/scripts/replay-migrations.mjs --strict`.

The schema gate matters more than its size suggests: `supabase db push` applies
migrations and there is no down-migration, so a set that cannot replay from empty is
discovered at the worst possible moment. It reports two severities on purpose —
**ERROR** (a replay breaks, or a stale overload survives) fails the build, **NOTE**
(unguarded DDL, harmless on one forward pass) does not. An earlier version reported
96 findings against a set that replays cleanly, 85 of them noise; a gate that cries
wolf gets ignored.

---

## What is deliberately not covered

Stated here rather than left for the panel to find.

- **Row-level security is not exercised.** The API uses the service-role key, which
  bypasses RLS, so these suites test the application layer. The RLS policies exist
  and are a second line of defence, but no test asserts the policy matrix itself.
- **The integration suite is not in CI.** It needs credentials. It is runnable on
  demand against a local stack, and it is the only thing that exercises the real
  HTTP surface end to end.
- **Only three end-to-end paths.** A sale, a lost edit race, and one idempotency
  case across branches — chosen because each is a money path. The rest of the UI is
  covered by unit tests over its logic, not by a browser.
- **All three e2e specs have now run, and all three were broken while unrun.** On 2026-10-24: the drag (7.9s, board restored), the lost-race conflict (9.2s, both probe rows deleted), and the retail sale (5.9s + 9.3s, sales left in the books by the owner's instruction). Between them they had accumulated six dead things — a required `dueDate` (#220), a required `lineItems`, flat bodies where the API wraps them `{ data }` / `{ error }` (and list endpoints wrap TWICE: `{ data: { data: [] } }`), an "Email address" label the page had renamed to "Email" in *two* helpers, and a cross-branch sale that replayed branch A's item — which branch B cannot sell. Every one of them was invisible to `--list`, to `tsc`, and to the whole fast tier.

  **The lesson is not "write more e2e".** It is that a test nobody executes is a comment with a syntax tree, and it rots at exactly the speed the app changes.
- **No visual assertions.** Appearance is protected by a static gate over class
  usage, not by screenshots.
- **The AI insight reports are not tested end to end** — without a key the endpoint
  answers "not configured", which is what the suite asserts.
- **The inventory forecast panel is not asserted.** Its audit findings are open and
  its implementation was reverted; testing labels and statuses that are known to be
  wrong would encode the wrong behaviour.

---

## Why these numbers can be trusted

The suite was audited in the week before the defense, and the audit changed it:

- The backend unit suite went from 44 files to 32 — 33 since the integration target
  guard was added — and from 62s to 25s, without losing a test (verified by comparing
  runtime test counts, not source counts).
- The frontend suite went from 151s to 36s by fixing the test *environment*, not the
  tests.
- **Four integration tests were found broken and fixed.** One read a paginated
  response as a bare array; three read the session's branch flag from the wrong
  level, which made their head-office branches unreachable dead code. Both defects
  would have failed against production too — they were invisible only because the
  suite is excluded from CI.
- The integration suite gained a target guard: reads may point anywhere, writes are
  refused against production outright, and elsewhere require an explicit opt-in.

A clean 65-test integration run leaves four voided transactions and 105 audit rows
behind, because voiding and auditing are append-only by design. That is the concrete
reason the guard exists.
