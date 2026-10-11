#!/usr/bin/env node
/**
 * Visual-language gate — static half.
 *
 * This began as the §5.1 "flat-UI" gate: a scan that refused glass, gradients,
 * shadows and animation outright, so the flat refactor could not quietly come
 * undone. The direction has since reversed — the app is being un-flattened on
 * ERPNext's UI principles — but the reason the gate exists has not changed: a
 * visual rule that lives only in a plan is a rule that decays.
 *
 * So this is a TRADE, not a deletion.
 *
 *   1. STILL REFUSED — glass and gradients. ERPNext has neither, so they are
 *      not part of the language being adopted.
 *   2. NOW PERMITTED, BUT GOVERNED — elevation and motion. A shadow must name an
 *      elevation token; a duration must name a motion token. The app already
 *      makes this argument for type (a screen cannot invent a text size) and for
 *      radius. Motion is the same argument, so it gets the same treatment.
 *   3. NEWLY REQUIRED — a global `prefers-reduced-motion` escape, whenever the
 *      tree animates at all. That is the one rule a line scan cannot express on
 *      its own: the guard lives in one file and the animation lives in another,
 *      so it is checked against the tree rather than against a line.
 *
 * It reads source TEXT, not the rendered DOM — the rendered half is the paint
 * census, which runs separately and on demand.
 *
 * Usage:  node scripts/check-visual-language.mjs [rootDir]    (default: src)
 * Exit code 0 = pass, 1 = a violation was found.
 *
 * ⚠ **This file must stay LF.** It is imported by
 * `src/test/visualLanguageGate.test.ts`, and vitest's module runner cannot
 * evaluate a CRLF ES module: it fails with `SyntaxError: Invalid or unexpected
 * token` and names the TEST that imported it, not this file — which is why it
 * went unnoticed through a green CI run (Linux, autocrlf off) and only appeared
 * on a Windows checkout. The root `.gitattributes` pins it. Do not remove that
 * rule, and do not "fix" a failure here by editing the test.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOW = [
  // The sanctioned exception per the plan: the modal backdrop / mobile scrim.
  '--app-scrim',
  'rgb(0 0 0 / 0.45)',
  // The print block deliberately clears `backdrop-filter` to none so the
  // receipt prints on its own plain background. That's a print reset, not glass.
  'backdrop-filter: none !important',
  // Same idea for the receipt: it must print on plain paper, so the print block
  // sets `box-shadow: none`. A reset, not a shadow.
  'box-shadow: none',
];

// Banned patterns. Each is a (label, regex) pair; the regex matches anywhere in
// the file text. The allowlist above is applied per line, first.
const BANNED = [
  // ------------------------------------------------------------- glass ----
  // `backdrop-blur` as a utility — any match is a regression.
  ['backdrop-blur utility', /backdrop-blur\b/],
  // `backdrop-filter` set to anything other than `none` — that's glass or blur.
  // The print block deliberately sets it to `none !important`, which is the
  // rule this gate is trying to protect, so the value is excluded rather than
  // the property.
  ['backdrop-filter (non-none)', /backdrop-filter\s*:\s+(?!none\b)/i],
  // --------------------------------------------------------- gradients ----
  ['bg-gradient utility', /\bbg-gradient/],
  ['*-gradient-to-* utility', /\b\w*-gradient-to-/],
  ['linear-gradient() function', /linear-gradient\(/i],
  ['radial-gradient() function', /radial-gradient\(/i],
  // The third family. The original gate covered two of the three; a conic
  // gradient is the same class of decoration, so it is closed here.
  ['conic-gradient() function', /conic-gradient\(/i],
  // Translucent fills on white/black/zinc at any of the standard alpha steps.
  ['bg-white|black|zinc-*/NN', /\bbg-(?:white|black|zinc-\d+)\/\d{1,3}\b/],

  // ------------------------------------ elevation must name a token -------
  // Arbitrary values and Tailwind's own scale are both refused. The point of an
  // elevation ramp is that a surface picks a STEP, not a shadow, so the only
  // permitted form is `shadow-elevation-*` — generated from the
  // `--shadow-elevation-*` theme keys.
  ['shadow-[...] arbitrary value', /\bshadow-\[[^\]]*\]/],
  ['Tailwind default shadow scale', /\bshadow-(?:sm|md|lg|xl|2xl|inner)\b/],
  // The bare utility. Two guards, both load-bearing:
  //   - the LOOKAHEAD keeps `shadow-elevation-*` out, because the hyphen after
  //     "shadow" is a word boundary and `\bshadow\b` alone matches its prefix;
  //   - the LOOKBEHIND keeps `transition-shadow` out, which is not a shadow
  //     utility at all — it names the property a transition applies to. Without
  //     it, giving a control a 120ms focus ring fails the build.
  ['bare shadow utility', /(?<![\w-])shadow\b(?!-elevation)/],
  ['shadow colour modifier', /\bshadow-[a-z]+-\d+\/\d{1,3}\b/],
  ['--shadow-* key other than --shadow-elevation-*', /--shadow-(?!elevation-)[a-z0-9-]+\s*:/],
  ['box-shadow (non-none)', /box-shadow\s*:\s+(?!none\b)/i],
  ['boxShadow in a JS style object', /\bboxShadow\b/],
  ['text-shadow (non-none)', /text-shadow\s*:\s+(?!none\b)/i],
  ['drop-shadow() / drop-shadow utility', /\bdrop-shadow\b/i],

  // --------------------------------------- motion must name a token -------
  // `duration-fast` is a token; `duration-150` and `duration-[137ms]` are a
  // screen inventing its own timing, which is the thing a ramp prevents.
  ['duration-[...] arbitrary value', /\bduration-\[[^\]]*\]/],
  ['duration-<number> literal', /\bduration-\d+/],
  ['delay-[...] arbitrary value', /\bdelay-\[[^\]]*\]/],
  ['delay-<number> literal', /\bdelay-\d+/],
  ['ease-[...] arbitrary value', /\bease-\[[^\]]*\]/],
  // `transition: all` re-runs every animatable property on the element,
  // including the ones the browser has to re-layout for. Name the properties.
  ['transition: all', /transition\s*:\s*all\b/i],

  // ------------------------------------ not adopted, keep them out -------
  // Motion comes from CSS tokens and Tailwind, not from a JS animation library.
  ['motion / framer-motion import', /from\s+['"](motion(?:\/react)?|framer-motion)['"]/],
  ['motion.<element> component', /\bmotion\.[a-z]+/],
  ['AnimatePresence', /\bAnimatePresence\b/],
  ['motion animate/exit/whileTap prop', /\b(?:initial|animate|exit|whileHover|whileTap|layoutId)\s*=\{\{/],
  ['will-change (non-auto)', /will-change\s*:\s+(?!auto\b)/],
  // Recharts animates its series on mount. A series is data, not decoration, and
  // a chart that redraws itself on every refresh reads as noise.
  ['recharts animationDuration', /\banimationDuration\b/],
  ['recharts animation enabled', /\bisAnimationActive\s*=\{\s*(?!false\b)/],
];

/**
 * Scan a tree and return every violation, plus how many files were read.
 *
 * Exported rather than buried inside the CLI so the regression test can drive
 * it directly. The test runs in the same sandbox as everything else, where
 * spawning a second node process fails outright (`EBUSY`), so a child-process
 * harness would have been green in CI and unverifiable locally — the wrong way
 * round for the one check whose whole job is to be trustworthy.
 */
export function lint(root) {
  const ROOT = path.resolve(root);

  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?|css)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) files.push(p);
    }
  };
  walk(ROOT);

  /*
   * ⚠ COMMENTS ARE SCANNED. This is a text scan, not a parse, so prose that
   * names a banned pattern is reported exactly like code that uses it — the
   * first draft of this gate failed on the sentence "a ring is a focus
   * indicator, not a shadow" in `Input.tsx`.
   *
   * That is deliberate rather than lazy. Stripping comments needs a real parse.
   * A shallow tracker that closes a block only on a leading delimiter misses the
   * 471 lines in this tree where a block ends mid-line; one that closes on the
   * delimiter anywhere is tripped by a string. Either way the failure mode is a
   * block that never closes and silently hides the rest of the file — a false
   * NEGATIVE, which ships the thing the gate exists to stop. A false positive
   * only costs a reworded sentence.
   *
   * So the scan stays strict and the VOCABULARY adapts: say "elevation", not
   * "shadow". When a line genuinely has to carry a banned word, add it to ALLOW
   * above — that is what the allowlist is for.
   */

  const findings = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    src.split(/\r?\n/).forEach((line, idx) => {
      if (ALLOW.some((s) => line.includes(s))) return;
      for (const [label, re] of BANNED) {
        if (re.test(line)) {
          findings.push({ file: path.relative(ROOT, f), line: idx + 1, label, text: line.trim().slice(0, 120) });
        }
      }
    });
  }

  /*
   * The reduced-motion invariant.
   *
   * Motion without an escape hatch is an accessibility failure, and it is the
   * one rule a line scan cannot express: the animation and its guard live in
   * different files. So the check is on the TREE — if anything animates at all,
   * the entry stylesheet must carry the global reduced-motion block. Vacuously
   * true today, which is exactly right: nothing animates yet.
   */
  const ANIMATES = /@keyframes\b|\banimate-[a-z[]/;
  const entry = path.join(ROOT, 'index.css');
  const animating = files.filter((f) => ANIMATES.test(fs.readFileSync(f, 'utf8')));
  if (animating.length > 0) {
    const css = fs.existsSync(entry) ? fs.readFileSync(entry, 'utf8') : '';
    if (!/prefers-reduced-motion/.test(css)) {
      findings.push({
        file: path.relative(ROOT, entry),
        line: 0,
        label: 'missing prefers-reduced-motion guard',
        text: `${animating.length} file(s) animate, but ${path.relative(ROOT, entry)} declares no reduced-motion escape`,
      });
    }
  }

  return { scanned: files.length, findings };
}

/* The CLI. Guarded so importing this module — which the test does — is inert. */
const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  const { scanned, findings } = lint(process.argv[2] || 'src');

  if (findings.length > 0) {
    console.error(`visual-language gate: ${findings.length} violation(s)`);
    for (const f of findings) {
      const at = f.line ? `${f.file}:${f.line}` : f.file;
      console.error(`  ${at}  [${f.label}]  ${f.text}`);
    }
    process.exit(1);
  }
  console.log(`visual-language gate: pass (scanned ${scanned} files)`);
}
