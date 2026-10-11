#!/usr/bin/env node
/**
 * Regenerate the colour ramps in `src/styles/espresso-tokens.css` from ERPNext's
 * own token file.
 *
 *   node scripts/gen-espresso-tokens.mjs [path/to/espresso/colors.css]
 *
 * The default path is the local reference checkout. Without it the script
 * cannot run, but it is committed anyway: it is the only record of how 406
 * values were derived, and without it the ported block is a transcription
 * nobody can check. Re-run it after any change to the reference and the diff
 * should be empty.
 *
 * It splices between the two markers in the target file and touches nothing
 * else, so the hand-written half of that file (elevation, motion, radius, focus)
 * is never overwritten.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const SRC = path.resolve(
  process.argv[2] ||
    'C:/Users/Tillo/BSU/IT-411_Capstone-Project-2/_reference/frappe-erpnext/frappe/frappe/public/css/espresso/colors.css',
);
const TARGET = path.resolve(here, '../src/styles/espresso-tokens.css');

const BEGIN = '/* >>> GENERATED-COLOUR-RAMPS >>> */';
const END = '/* <<< GENERATED-COLOUR-RAMPS <<< */';

const text = fs.readFileSync(SRC, 'utf8');

/** Pull one `selector { ... }` block out by its opening selector text. */
function block(selector) {
  const start = text.indexOf(selector);
  if (start === -1) throw new Error(`selector not found: ${selector}`);
  const open = text.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  throw new Error(`unbalanced braces for ${selector}`);
}

/** Parse `--name: value;` pairs, ignoring comments. */
function decls(body) {
  const clean = body.replace(/\/\*[\s\S]*?\*\//g, '');
  const map = new Map();
  for (const m of clean.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    map.set(m[1], m[2].trim());
  }
  return map;
}

// The reference inverts its RAW palette inside the dark block, so `var()` chains
// have to be resolved against the theme's own map first and only then against
// the other theme's. Resolving both against the light map would silently give
// light values for dark tokens.
const light = decls(block(':root,'));
const dark = decls(block('[data-theme="dark"],'));

function resolve(value, primary, secondary, depth = 0) {
  if (depth > 12) throw new Error(`var() cycle at ${value}`);
  const replaced = value.replace(/var\((--[a-z0-9-]+)\)/g, (_, name) => {
    const next = primary.get(name) ?? secondary.get(name);
    if (next === undefined) throw new Error(`unresolved ${name} in ${value}`);
    return next;
  });
  return replaced === value ? replaced : resolve(replaced, primary, secondary, depth + 1);
}

// Only the semantic layer. The raw palette's names are Tailwind's own colour
// names, so porting them would silently redefine existing utilities.
const WANTED = /^--(surface|ink|outline)-/;
const names = [...light.keys()].filter((n) => WANTED.test(n));

const rows = names.map((name) => ({
  name,
  lightValue: resolve(light.get(name), light, dark),
  darkValue: resolve(dark.get(name) ?? light.get(name), dark, light),
}));

const theme = rows.map((r) => `  --color-${r.name.slice(2)}: ${r.lightValue};`).join('\n');
const darkOnly = rows.filter((r) => r.darkValue !== r.lightValue);
const darkBlock = darkOnly.map((r) => `  --color-${r.name.slice(2)}: ${r.darkValue};`).join('\n');

const file = fs.readFileSync(TARGET, 'utf8');
const from = file.indexOf(BEGIN);
const to = file.indexOf(END);
if (from === -1 || to === -1) throw new Error(`markers not found in ${TARGET}`);

const body = [
  '',
  `/* ${rows.length} semantic tokens. ${darkOnly.length} of them invert in dark; the`,
  `   other ${rows.length - darkOnly.length} are the same value in both themes. */`,
  '',
  '@theme {',
  theme,
  '}',
  '',
  '.dark {',
  darkBlock,
  '}',
  '',
].join('\n');

fs.writeFileSync(TARGET, file.slice(0, from + BEGIN.length) + body + file.slice(to));

console.log(`source:            ${SRC}`);
console.log(`tokens:            ${rows.length}`);
console.log(`invert in dark:    ${darkOnly.length}`);
console.log(`same in both:      ${rows.length - darkOnly.length}`);
console.log(`spliced into:      ${path.relative(process.cwd(), TARGET)}`);
