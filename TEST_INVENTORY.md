# PRINTSYNC verification inventory

## Responsive browser suite

Install Chromium once with `cd frontend && npx playwright install chromium`.
Run the suite from the repository root with `npm --prefix frontend run test:responsive`.
For a local WebKit run, install `webkit` the same way and append `-- --browser=webkit`.
CI runs the Chromium suite in the frontend job.

The 12 checks use two loopback servers for the production build and the static
welcome page. The browser supplies synthetic admin, staff, and signed-out
sessions, intercepts API requests, and blocks traffic outside the test origins.
No backend credentials or database are required.

| Checks | Coverage |
| --- | --- |
| 6 | Shell and stock list at 320, 390, 768, 1023, 1024, and 1440px. Drawer focus, Escape, touch targets, header panel bounds, and page width. |
| 1 | Staff navigation and read-only stock details, full record values, and order selection and activation. |
| 1 | Phone calendar day counts, keyboard focus inside the date picker, and rescheduling through the existing confirmation. |
| 1 | POS basket and checkout action through rotation, the 1279/1280px transition, and explicit draft restore. |
| 1 | Short landscape stock form, numeric input, reachable actions, and focus restoration. |
| 1 | Sales chart data disclosure at phone width. |
| 1 | Public welcome sign-in link and short-landscape sign-in validation. |

## Repository and integration checks

- On November 6, 2026, all 12 responsive checks passed locally in Chromium and
  WebKit. The full repository check and strict migration replay also passed.
- `npm run check:full` runs the schema snapshot check, type checks, static
  gates, and both production builds. The migration replay gate is
  `node supabase/scripts/replay-migrations.mjs --strict`.
- On November 6, 2026, a 320px Chromium session against a disposable Supabase
  stack completed a card sale after the first response was dropped. The
  transaction lookup returned the committed payment, inventory decreased once,
  and the receipt rendered to PDF through the browser print styles.
- Physical iPhone Safari and Android Chrome checks remain open, including the
  software keyboard and device rotation.
