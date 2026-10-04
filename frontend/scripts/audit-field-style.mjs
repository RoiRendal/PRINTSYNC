/*
 * Field-style audit — is every form control wearing the same control?
 *
 * WHY THIS EXISTS
 * Every field in PrintSync must render ERPNext's FILLED, FRAMELESS control:
 *
 *     background   --app-surface-sub     (rgb(236,236,239))
 *     border       none / transparent    (0px)
 *     radius       --radius-button
 *
 * A screen that hand-rolls its own `<input>` / `<textarea>` / `<select>` instead of using the
 * primitive drifts. It happened once (2026-10-04): the Settings address field was a raw
 * `<textarea>` carrying `bg-app-surface` and `rounded-[var(--radius-control)]` — NEITHER of
 * which is a token that exists — so it measured as a transparent box with a 0px radius and a
 * stray 1px grey border: a white field with grey edges on a white card. The manager spotted it
 * by eye, which is not a process.
 *
 * This is what a static grep cannot do. The classes were all present in the source; only the
 * COMPUTED values showed they resolved to nothing. It reads the browser, not the file.
 *
 * ⚠ It needs a running stack, so it is NOT a CI gate. Run it manually:
 *
 *     node scripts/audit-field-style.mjs
 *
 * Requires the frontend on :3000 and the API on :4000, plus PSYNC_PW for the admin login.
 */
import { chromium } from 'playwright';

const EXE = 'C:/Users/Tillo/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe';
const BASE = 'http://localhost:3000';
const EXPECTED_FILL = 'rgb(236, 236, 239)'; // --app-surface-sub

const ROUTES = ['/settings', '/inventory', '/users', '/orders', '/pos', '/customers', '/analytics', '/audit'];

const browser = await chromium.launch({ executablePath: EXE });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });

await page.goto(BASE + '/login', { waitUntil: 'load' });
await page.waitForSelector('#email', { timeout: 30000 });
await page.fill('#email', 'admin@printsync.com');
await page.fill('#password', process.env.PSYNC_PW ?? '');
await page.getByRole('button', { name: /^log ?in$/i }).click();
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 25000 });
await page.waitForTimeout(1500);

const outliers = [];
const seen = new Set();

const audit = async (label) => {
  const found = await page.evaluate((expected) => {
    const bad = [];
    for (const el of document.querySelectorAll('input, select, textarea')) {
      const t = (el.getAttribute('type') || '').toLowerCase();
      // Not controls in this sense: hidden inputs, uploads, and the checkbox/radio
      // primitives, which are styled by Checkbox.tsx rather than by the field base.
      if (['hidden', 'file', 'checkbox', 'radio', 'submit', 'button'].includes(t)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height < 8) continue;
      const s = getComputedStyle(el);
      const borderW = parseFloat(s.borderTopWidth) || 0;
      const fillOk = s.backgroundColor === expected;
      const borderOk = borderW === 0 || s.borderTopColor === 'rgba(0, 0, 0, 0)';
      if (!fillOk || !borderOk) {
        bad.push({
          tag: el.tagName,
          id: el.id || '',
          ph: el.getAttribute('placeholder') || '',
          fill: s.backgroundColor,
          border: `${borderW}px ${s.borderTopColor}`,
          radius: s.borderRadius,
          cls: (el.getAttribute('class') || '').slice(0, 90),
        });
      }
    }
    return bad;
  }, EXPECTED_FILL);
  for (const b of found) {
    const key = `${b.tag}|${b.cls}`;
    if (seen.has(key)) continue;
    seen.add(key);
    outliers.push({ where: label, ...b });
  }
};

for (const route of ROUTES) {
  await page.goto(BASE + route, { waitUntil: 'load' });
  await page.waitForTimeout(2800);
  await audit(route);
}

// The dialogs carry most of the fields, and no route shows them.
const openDialog = async (route, buttonName, label) => {
  await page.goto(BASE + route, { waitUntil: 'load' });
  await page.waitForTimeout(2600);
  const btn = page.getByRole('button', { name: buttonName }).first();
  if (!(await btn.count())) return;
  await btn.click();
  await page.waitForTimeout(1300);
  await audit(label);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700);
};

await openDialog('/inventory', /^Add Stock$/i, 'Add New Stock dialog');
await openDialog('/users', /^Add User$/i, 'Create User dialog');

await page.goto(BASE + '/orders', { waitUntil: 'load' });
await page.waitForTimeout(2600);
if (await page.locator('tbody tr').count()) {
  await page.locator('tbody tr').first().click();
  await page.waitForTimeout(1500);
  await audit('Order detail dialog');
  await page.keyboard.press('Escape');
}

console.log(`field-style audit — ${ROUTES.length} routes + 3 dialogs`);
console.log(`  expected fill ${EXPECTED_FILL}, no border\n`);
if (!outliers.length) {
  console.log('  PASS  every field matches the control');
} else {
  console.log(`  FAIL  ${outliers.length} outlier(s):`);
  for (const o of outliers) {
    console.log(`\n    [${o.where}] <${o.tag.toLowerCase()}> id="${o.id}" ph="${o.ph}"`);
    console.log(`        fill=${o.fill}  border=${o.border}  radius=${o.radius}`);
    console.log(`        cls=${o.cls}`);
  }
  process.exitCode = 1;
}

await browser.close();
