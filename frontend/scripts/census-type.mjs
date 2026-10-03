#!/usr/bin/env node
/**
 * Type-scale census — the acceptance test for the typography work.
 *
 * Why this exists: no test in this repo asserts a font size or a font weight
 * (verified — a grep across every *.test.ts(x) for font-size/font-weight/
 * fontSize/fontWeight/text-2xs/text-3xs returns zero files). So `npm test`
 * cannot tell us whether the type work is right. This does.
 *
 * It measures what the browser PAINTS, not what the source says. That distinction
 * matters: 42 `text-sm` in source produced 429 elements at 14px, because a
 * wrapper's `text-sm` styles every descendant. Source-token counts are not evidence.
 *
 * ---------------------------------------------------------------------------
 * ⚠ READ THIS BEFORE COMPARING TWO RUNS
 *
 * This is a THRESHOLD test, not a delta test. The number of text-bearing elements
 * varies ~4% run to run even with the settle-wait below (measured 1201 vs 1247 on
 * two consecutive runs of identical code), because rows and charts arrive
 * asynchronously. So:
 *
 *   - "all three checks pass" is trustworthy, because each target has margin.
 *   - "the weight share improved by 2 points" is NOT. Do not quote small deltas.
 *
 * It also walks the nine LIST ROUTES ONLY, and never opens a dialog. Work that lives
 * inside dialogs therefore barely moves it: when the 31 form labels moved from 10px/700
 * to 13px/420 (2026-10-03, phase 2), only 8 of them rendered on these routes. For any
 * change inside a dialog, measure the dialog directly instead.
 *
 * For a precise before/after on one component, measure that component directly
 * (its computed font-size/weight/tracking/height) rather than reading the share.
 * ---------------------------------------------------------------------------
 *
 * NOT a CI gate — it needs a running stack. Run it manually:
 *
 *   1. start the API on :4000 and the app on :3000
 *   2. PSYNC_PW=<seeded admin password> node scripts/census-type.mjs
 *      (add --report-only to print the numbers without failing on them)
 *
 * The password lives in
 * 0_never-push-this-dump-folder/postgre-supabase-data/0_profiles.txt (admin block).
 *
 * ---------------------------------------------------------------------------
 * TARGETS — ERPNext's own scale, from frappe/public/css/espresso/typography.css
 *
 *   sizes    11 12 13 14 16 17 18 20 24 26 28   (floor is 11px: --text-tiny)
 *   weights  420 interface · 500 emphasis · 600 section heads · 700 page titles
 *   tracking .02em at regular/medium, .015em at semibold and above
 *
 * Excluded on purpose: PrintableDocumentView.tsx keeps literal sizes (a thermal
 * slip is laid out in millimetres) — do not "fix" its numbers.
 */
import { chromium } from 'playwright';

const EXE =
  process.env.CHROME_PATH ??
  'C:/Users/Tillo/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe';
const BASE = process.env.BASE ?? 'http://localhost:3000';
const REPORT_ONLY = process.argv.includes('--report-only');

const ROUTES = ['/', '/orders', '/inventory', '/pos', '/analytics', '/customers', '/users', '/audit', '/settings'];

/** Thresholds. Change these only with a deliberate decision, not to make a run go green. */
const TARGETS = {
  minFontPx: 11, // ERPNext's floor. Nothing may render smaller.
  /**
   * Controls only. A clickable image tile is a `button` element but 194px tall, and the
   * Settings export rows are 43px — those are media surfaces and list rows, not controls.
   * A single-line control is not taller than this. Textareas are excluded by tag, since
   * a multiline field's height is content-driven and legitimately unbounded.
   */
  controlMaxPx: 40,
  /**
   * ERPNext's control heights — the set the reference actually uses:
   *   14px  checkboxes
   *   26px  small pills (`.es-pill`, 5+5 padding + a 16px line)
   *   28px  inputs, icon buttons, large pills (`.es-pill[data-size="md"]`)
   *   29px  buttons (4+4 padding + 14px x 1.5)
   *
   * ⚠ THIS REPLACED a check that asserted ONE height must be >=50% of controls. That was
   * wrong, and wrong about the reference itself — ERPNext has never used a single control
   * height. A check that can only pass by making the app LESS like ERPNext is worse than no
   * check at all.
   *
   * This one still FAILED when it was written, and that is how you can tell it is a
   * correction rather than a goalpost move: a revision that goes green immediately would
   * deserve suspicion.
   */
  erpNextControlHeights: [14, 26, 28, 29],
  /**
   * 600/700 must be a MINORITY. ERPNext reserves them for section heads and page
   * titles. Measured at 305/929 = 32.8% before the work, so this check fails on the
   * baseline — which is the point: a check that passes before the work tests nothing.
   */
  maxSemiboldOrBoldShare: 0.2,
};

const browser = await chromium.launch({ executablePath: EXE });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });

await page.goto(`${BASE}/login`, { waitUntil: 'load' });
await page.fill('#email', 'admin@printsync.com');
await page.fill('#password', process.env.PSYNC_PW ?? '');
await page.getByRole('button', { name: /^log ?in$/i }).click();
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 25000 });
await page.waitForTimeout(1200);

const size = {};
const weight = {};
const heights = {};
const bump = (bag, k) => { bag[k] = (bag[k] || 0) + 1; };

for (const route of ROUTES) {
  await page.goto(`${BASE}${route}`, { waitUntil: 'load' });

  /*
   * Wait for the count of text-bearing elements to SETTLE rather than sleeping a fixed
   * time. Rows and charts arrive asynchronously, so a fixed wait catches a different
   * number of them run to run: the first version of this script measured 919, 931 and
   * 1026 elements on three runs of the same code, which is enough noise to hide a real
   * improvement and to make a small regression look like progress.
   */
  let prev = -1;
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(700);
    const n = await page.evaluate(() => {
      let c = 0;
      for (const el of document.querySelectorAll('*')) {
        if ([...el.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim().length > 1)) c++;
      }
      return c;
    });
    if (n === prev && n > 0) break;
    prev = n;
  }

  const d = await page.evaluate(() => {
    const out = { size: {}, weight: {}, heights: {} };
    const b = (bag, k) => { bag[k] = (bag[k] || 0) + 1; };
    for (const el of document.querySelectorAll('*')) {
      const hasText = [...el.childNodes].some(
        (n) => n.nodeType === 3 && n.textContent.trim().length > 1,
      );
      if (hasText) {
        const s = getComputedStyle(el);
        b(out.size, s.fontSize);
        b(out.weight, s.fontWeight);
      }
      if (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) {
        const r = el.getBoundingClientRect();
        // >= 8px: a 1px-tall element is a visually-hidden input, not a control.
        if (r.height >= 8) b(out.heights, String(Math.round(r.height)));
      }
    }
    return out;
  });
  for (const k of Object.keys(d.size)) size[k] = (size[k] || 0) + d.size[k];
  for (const k of Object.keys(d.weight)) weight[k] = (weight[k] || 0) + d.weight[k];
  for (const k of Object.keys(d.heights)) heights[k] = (heights[k] || 0) + d.heights[k];
}

const byKey = (bag, numeric) => Object.entries(bag).sort((a, b) => (numeric ? parseFloat(a[0]) - parseFloat(b[0]) : b[1] - a[1]));
const textTotal = Object.values(size).reduce((a, b) => a + b, 0);
const belowFloor = byKey(size, true).filter(([px]) => parseFloat(px) < TARGETS.minFontPx);
const semiboldOrBold = Object.entries(weight)
  .filter(([w]) => w === '600' || w === '700')
  .reduce((a, [, n]) => a + n, 0);
const boldShare = textTotal ? semiboldOrBold / textTotal : 0;

const controls = byKey(heights, false).filter(([px]) => parseFloat(px) <= TARGETS.controlMaxPx);
const controlTotal = controls.reduce((a, [, n]) => a + n, 0);
const offTarget = controls.filter(([px]) => !TARGETS.erpNextControlHeights.includes(parseFloat(px)));

console.log(`\ntype census — ${ROUTES.length} routes, ${textTotal} text elements\n`);
console.log('  font-size   ', byKey(size, true).map(([k, v]) => `${k}:${v}`).join('  '));
console.log('  font-weight ', byKey(weight, false).map(([k, v]) => `${k}:${v}`).join('  '));
console.log('  control h   ', byKey(heights, false).map(([k, v]) => `${k}px:${v}`).join('  '));
console.log(`  (controls only, <=${TARGETS.controlMaxPx}px: ${controls.map(([k, v]) => `${k}px:${v}`).join('  ')})`);

const checks = [
  [
    `nothing renders below ${TARGETS.minFontPx}px`,
    belowFloor.length === 0,
    belowFloor.length ? belowFloor.map(([k, v]) => `${k}:${v}`).join(' ') : 'none',
  ],
  [
    `every control height is one of ERPNext's (${TARGETS.erpNextControlHeights.join(', ')}px)`,
    offTarget.length === 0,
    offTarget.length
      ? `off-target: ${offTarget.map(([k, v]) => `${k}px×${v}`).join('  ')}  (of ${controlTotal})`
      : `all ${controlTotal} controls`,
  ],
  [
    `600/700 are a minority (<${Math.round(TARGETS.maxSemiboldOrBoldShare * 100)}%)`,
    boldShare < TARGETS.maxSemiboldOrBoldShare,
    `${(boldShare * 100).toFixed(1)}% — ${semiboldOrBold} of ${textTotal} elements`,
  ],
];

console.log('');
let failed = 0;
for (const [label, ok, detail] of checks) {
  if (!ok) failed++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}  — ${detail}`);
}

await browser.close();
console.log(
  failed && !REPORT_ONLY
    ? `\n${failed} check(s) not met. On ERPNext's scale this run should be all-PASS.\n`
    : `\n${REPORT_ONLY ? 'report only' : 'all checks met'}.\n`,
);
process.exit(failed && !REPORT_ONLY ? 1 : 0);
