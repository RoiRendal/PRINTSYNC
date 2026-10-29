#!/usr/bin/env node
/**
 * Generates `supabase/schema-functions.sql` — the CURRENT definition of every
 * database function, in one file.
 *
 * ### Why this file has to exist
 *
 * A pushed migration is never edited (correctly: `db push` tracks applied files by
 * name, so editing one leaves the database running the old definition while the
 * repository tells a different story). The cost of that rule is that a function's
 * live definition is **the last of however many copies**, scattered across the
 * migration directory with no diff between generations.
 *
 * `create_order_with_items` has been redefined eleven times. Before this file,
 * answering "what does it do today?" meant knowing to read
 * `20261018000100_order_printing_cost_per_line.sql` and not the ten earlier ones.
 * That is not a reviewable state for the code that moves the money.
 *
 * ### What it does, and does not, do
 *
 * It reads the migrations in filename order and keeps the **last** definition of
 * each function, keyed by name *and* argument list — not by name alone, because a
 * `create or replace` against a different argument list silently creates an
 * OVERLOAD rather than replacing anything, and an overload that only this file
 * can see is exactly the defect worth surfacing.
 *
 * It is a **static** extractor. It does not connect to a database and cannot
 * resolve what plpgsql does at runtime; it reproduces the text that `db push`
 * would have applied. `replay-migrations.mjs` remains the ground truth for
 * whether that text is valid.
 *
 * Tables, indexes, policies and grants are deliberately **out of scope**. They
 * are declared once and altered rarely; functions are the things rewritten over
 * and over, and they are where the risk is. Adding them would double the parser
 * for a fraction of the value.
 *
 * ### Usage
 *
 *     node supabase/scripts/generate-function-snapshot.mjs           # write the file
 *     node supabase/scripts/generate-function-snapshot.mjs --check    # fail if stale
 *
 * `--check` is the part that keeps it honest. A snapshot nobody regenerates is a
 * second source of truth, which is the problem it was meant to solve.
 */

import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SUPABASE_ROOT = resolve(HERE, '..');
const MIGRATIONS_DIR = join(SUPABASE_ROOT, 'migrations');
const OUTPUT_PATH = join(SUPABASE_ROOT, 'schema-functions.sql');

/** A dollar-quote tag: `$$`, or `$body$` and friends. */
const DOLLAR_QUOTE = /\$[A-Za-z_0-9]*\$/;

/**
 * Every function definition and drop, in file order.
 *
 * Returned as a flat list rather than pre-grouped, because the ordering between a
 * `drop` and a `create` in the same file is what decides whether the function
 * exists at the end of it.
 */
function scanStatements(sql) {
  const statements = [];

  // `create [or replace] function <schema.>name(` — the argument list is captured
  // up to the matching close paren on the same statement.
  const createPattern = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/gi;
  let match;
  while ((match = createPattern.exec(sql)) !== null) {
    const name = match[1];
    const argsStart = match.index + match[0].length;
    const argsEnd = findClosingParen(sql, argsStart);
    if (argsEnd === -1) continue;

    const rawArgs = sql.slice(argsStart, argsEnd);
    // The body opens at `as $$` (or `as $tag$`). Anything between the argument
    // list and that tag is `returns … language … security …`, which is part of
    // the definition and must be kept.
    const afterArgs = argsEnd + 1;
    const asMatch = /\bas\s+(\$[A-Za-z_0-9]*\$)/i.exec(sql.slice(afterArgs));
    if (!asMatch) continue;

    const tag = asMatch[1];
    const bodyStart = afterArgs + asMatch.index;
    /*
     * Search for the closing tag from the END of the opening one, not from the
     * start of the `as` keyword.
     *
     * `as $$` is `a s space $ $`, so `bodyStart + tag.length` lands *inside* the
     * opening tag — `indexOf` then finds the opening `$$` again and reports it as
     * the closing one. The body is cut at its first semicolon, which for a plpgsql
     * function is usually the first `declare` line, and the result still looks
     * like a function definition. Caught only by grepping the generated file for
     * something that should have been inside a body.
     */
    const openTagEnd = bodyStart + asMatch[0].length;
    const closing = sql.indexOf(tag, openTagEnd);
    if (closing === -1) continue;

    const end = sql.indexOf(';', closing + tag.length);
    statements.push({
      kind: 'create',
      name,
      args: normaliseArgs(rawArgs),
      text: sql.slice(match.index, end === -1 ? sql.length : end + 1).trim(),
      at: match.index,
    });
    // Resume after the body so a nested `create function` inside a string literal
    // cannot be mistaken for a top-level definition.
    createPattern.lastIndex = closing + tag.length;
  }

  const dropPattern = /drop\s+function\s+(?:if\s+exists\s+)?(?:public\.)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/gi;
  while ((match = dropPattern.exec(sql)) !== null) {
    statements.push({
      kind: 'drop',
      name: match[1],
      args: normaliseArgs(match[2]),
      at: match.index,
    });
  }

  return statements.sort((a, b) => a.at - b.at);
}

/** Index of the `)` that closes the `(` at `openIndex + 1`, or -1. */
function findClosingParen(sql, start) {
  let depth = 1;
  for (let i = start; i < sql.length; i += 1) {
    const char = sql[i];
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Collapses whitespace and strips comments so two spellings of one signature
 * compare equal.
 *
 * The comment stripping is not cosmetic. Several migrations document a parameter
 * inline, inside the argument list:
 *
 *     create_order_with_items(
 *       p_customer text,
 *       -- The branch that owns the order. Required by the caller …
 *       p_branch_id uuid
 *     )
 *
 * Left in, those comments become part of the key, so the same signature defined
 * once with a comment and once without appears as TWO functions — a false
 * overload, which is the exact confusion this file exists to remove.
 */
function normaliseArgs(raw) {
  return raw
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ',')
    .trim();
}

/**
 * A signature key that distinguishes overloads.
 *
 * Postgres identifies a function by name and argument TYPES; parameter names are
 * irrelevant to it. Every parameter in this schema is named `p_*` by convention,
 * so that prefix is what gets dropped — a rule narrow enough to leave a two-word
 * type such as `double precision` or `timestamp with time zone` intact, which a
 * "drop the first word" heuristic would mangle.
 */
function signatureKey(name, args) {
  const types = args
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const withoutDefault = part.split(/\s+default\s+/i)[0].trim();
      const words = withoutDefault.split(/\s+/);
      if (words.length > 1 && /^p_/i.test(words[0])) return words.slice(1).join(' ');
      return withoutDefault;
    });
  return `${name}(${types.join(',')})`;
}

/** Walks every migration and returns the surviving definition per signature. */
function buildSnapshot() {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  /** @type {Map<string, { name: string; args: string; text: string; file: string }>} */
  const live = new Map();
  /**
   * How many times each function NAME has been defined, across all migrations.
   *
   * Counted per name, not per signature, and that distinction is the whole point.
   * Adding a parameter to an RPC requires `drop function` for the old arity first
   * (see TRAPS.md), so a function rewritten five times usually has ONE live
   * signature and five definitions — each against a different argument list. A
   * per-signature counter therefore reports "1 generation" for the most-rewritten
   * function in the schema, which is precisely the reassurance a reader must not
   * be given.
   */
  const definitionCounts = new Map();

  for (const file of files) {
    /*
     * Line endings are normalised on READ, not on write.
     *
     * The migrations are checked out with CRLF on a Windows machine and LF on
     * Linux, so a body copied straight out of one carries whichever ending that
     * checkout happens to have. The generated file would then differ by platform,
     * and `--check` would fail on every machine except the one that produced it —
     * the worst kind of gate, because it looks like a real staleness report.
     *
     * `.gitattributes` normalises the blob, so this makes generation agree with
     * what is committed everywhere.
     */
    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8').replace(/\r\n/g, '\n');
    for (const statement of scanStatements(sql)) {
      const key = signatureKey(statement.name, statement.args);
      if (statement.kind === 'drop') {
        live.delete(key);
        continue;
      }
      live.set(key, { name: statement.name, args: statement.args, text: statement.text, file });
      definitionCounts.set(statement.name, (definitionCounts.get(statement.name) ?? 0) + 1);
    }
  }

  return { live, definitionCounts, files };
}

function render({ live, definitionCounts, files }) {
  const entries = [...live.entries()].sort((a, b) => {
    const byName = a[1].name.localeCompare(b[1].name);
    return byName !== 0 ? byName : a[0].localeCompare(b[0]);
  });

  const rewritten = [...definitionCounts.entries()]
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const lines = [];
  lines.push('-- PRINTSYNC — the CURRENT definition of every database function.');
  lines.push('--');
  lines.push('-- GENERATED FILE. Do not edit. Regenerate with:');
  lines.push('--');
  lines.push('--     node supabase/scripts/generate-function-snapshot.mjs');
  lines.push('--');
  lines.push('-- `npm run check:schema-snapshot` fails when this file is stale.');
  lines.push('--');
  lines.push(`-- Source: ${files.length} migrations in supabase/migrations/.`);
  lines.push('-- Rules: the LAST definition of each signature wins, and a `drop function`');
  lines.push('-- removes one. Signatures are keyed by name and argument types, so an');
  lines.push('-- accidental overload shows up as a separate entry rather than replacing');
  lines.push('-- the original.');
  lines.push('--');
  lines.push('-- Why this file exists: a pushed migration is never edited, so a function');
  lines.push('-- that has been redefined many times only has its live definition in the');
  lines.push('-- last copy. This is that copy, for all of them at once.');
  lines.push('--');
  lines.push('-- Scope: functions only. Tables, indexes, policies and grants are declared');
  lines.push('-- once and altered rarely; functions are the ones rewritten over and over.');
  lines.push('-- `supabase/scripts/replay-migrations.mjs` remains the ground truth for');
  lines.push('-- whether this text actually applies.');
  lines.push('');

  if (rewritten.length > 0) {
    lines.push('-- ---------------------------------------------------------------------------');
    lines.push('-- Functions rewritten more than once.');
    lines.push('--');
    lines.push('-- Read this list before changing any of them. Each line counts DEFINITIONS,');
    lines.push('-- not live signatures: adding a parameter requires dropping the old arity');
    lines.push('-- first, so a function can be rewritten many times while having exactly one');
    lines.push('-- live signature. The earlier generations are still in the migration');
    lines.push('-- directory, which is why the current body is reproduced below.');
    lines.push('-- ---------------------------------------------------------------------------');
    for (const [name, count] of rewritten) {
      lines.push(`--   ${String(count).padStart(2)}x  ${name}`);
    }
    lines.push('');
  }

  for (const [, entry] of entries) {
    lines.push('-- ---------------------------------------------------------------------------');
    lines.push(`-- ${signatureKey(entry.name, entry.args)}`);
    lines.push(`-- Last defined in: ${entry.file}`);
    lines.push('-- ---------------------------------------------------------------------------');
    lines.push(entry.text.endsWith(';') ? entry.text : `${entry.text};`);
    lines.push('');
  }

  return lines.join('\n');
}

const { live, definitionCounts, files } = buildSnapshot();
// Belt and braces: even if a future edit reintroduces a CRLF path, the artifact
// is compared and written with one line ending, so the gate cannot disagree with
// itself across platforms.
const output = render({ live, definitionCounts, files }).replace(/\r\n/g, '\n');

if (process.argv.includes('--check')) {
  if (!existsSync(OUTPUT_PATH)) {
    console.error('schema-functions.sql is missing. Run: node supabase/scripts/generate-function-snapshot.mjs');
    process.exit(1);
  }
  const current = readFileSync(OUTPUT_PATH, 'utf8');
  if (current !== output) {
    console.error(
      'schema-functions.sql is STALE — a migration changed a function and the snapshot was not regenerated.\n' +
        'Run: node supabase/scripts/generate-function-snapshot.mjs',
    );
    process.exit(1);
  }
  console.log(`schema snapshot: up to date (${live.size} functions from ${files.length} migrations)`);
  process.exit(0);
}

writeFileSync(OUTPUT_PATH, output, 'utf8');
console.log(`schema snapshot: wrote ${live.size} functions from ${files.length} migrations to supabase/schema-functions.sql`);
