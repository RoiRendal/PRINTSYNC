#!/usr/bin/env node
/**
 * PRINTSYNC — migration replay gate.
 *
 * This file went missing from the repository while three migrations went on
 * citing it as the authority for their own correctness (`20260921000700` is the
 * one that still says so). It is restored here so that claim can be checked
 * again.
 *
 * WHAT IT DOES
 *
 *   Default (no flags) — a STATIC hazard scan. No database, no network, no
 *   credentials. It reads `supabase/migrations/*.sql` in filename order and
 *   reports the patterns that have actually broken a replay in this project.
 *
 *   --apply <url> — a REAL replay. Executes every migration in order against a
 *   scratch Postgres using `psql -v ON_ERROR_STOP=1`, stopping at the first
 *   failure. Point it at a throwaway database, never at production.
 *
 *   --strict  — exit non-zero only when the scan finds an ERROR (see below).
 *
 * TWO SEVERITIES, DELIBERATELY
 *
 *   ERROR — a from-empty replay genuinely breaks, or something silently wrong
 *     survives it:
 *
 *     (1) DUPLICATE OBJECT NAME with an unguarded site. This is the historical
 *         break: `orders_customer_idx` was created by both `20260910001000`
 *         and `20260910002100`, which made the set impossible to replay from
 *         empty and forced `20260921000000` to repair it. Supabase tracks
 *         applied migrations by FILENAME, not by content, so an environment
 *         that already applied a file never receives a later correction.
 *
 *     (2) STALE FUNCTION ARITY — but only one that SURVIVES to the end of the
 *         set. Postgres overloads on name AND argument types, so `create or
 *         replace function` with a changed parameter list creates a second
 *         overload rather than replacing. An overload that a later migration
 *         drops again is harmless and is reported as a NOTE; one that is still
 *         live when the set finishes stays callable forever and is an ERROR.
 *
 *   NOTE — worth knowing, but not a replay hazard for a single forward pass.
 *     `supabase db push` runs each file once, so `create table` without
 *     `if not exists` is fine in practice; it only breaks on a second run.
 *     These are reported separately and do NOT count toward --strict.
 *
 *   The split matters. An earlier version of this gate reported 96 findings
 *   against a set that replays cleanly — 85 of them were unguarded-DDL notes
 *   and 9 were arity false positives. A gate that cries wolf gets ignored.
 *
 * USAGE
 *
 *   node supabase/scripts/replay-migrations.mjs            # scan, exit 0
 *   node supabase/scripts/replay-migrations.mjs --strict    # fail on ERROR
 *   node supabase/scripts/replay-migrations.mjs --apply postgres://user:pass@host:5432/scratch
 *
 * NOTES
 *
 *   Line comments are blanked out (newlines preserved, so line numbers stay
 *   correct) before scanning. Several migrations describe these statements in
 *   prose, and a scan that read comments would report the explanation as the
 *   defect.
 *
 *   This is a gate, not a migration runner. It never pushes anything.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(here, '..', 'migrations');

const args = process.argv.slice(2);
const strict = args.includes('--strict');
const applyIndex = args.indexOf('--apply');
const applyUrl = applyIndex >= 0 ? args[applyIndex + 1] : null;

/** Blank out SQL comments, preserving newlines so line numbers stay accurate. */
function stripComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/--[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

const files = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort();

if (files.length === 0) {
  console.error('No .sql files found in supabase/migrations — refusing to pass on an empty scan.');
  process.exit(2);
}

const parsed = files.map((file, order) => {
  const raw = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
  return { file, order, raw, sql: stripComments(raw) };
});

const errors = [];
const notes = [];
const addError = (file, line, kind, detail) => errors.push({ file, line, kind, detail });
const addNote = (file, line, kind, detail) => notes.push({ file, line, kind, detail });

// ── Collect create / drop events in migration order ─────────────────────────
const objectSites = new Map(); // name -> [{file,line,order,guarded,kind}]
const funcEvents = []; // {file,line,order,name,arity,type}

for (const { file, order, sql } of parsed) {
  for (const m of sql.matchAll(
    /\bcreate\s+(?:unique\s+)?index\s+(?:if\s+not\s+exists\s+)?([A-Za-z0-9_."]+)/gi,
  )) {
    const name = m[1].replace(/"/g, '');
    if (!objectSites.has(name)) objectSites.set(name, []);
    objectSites.get(name).push({
      file, order, line: lineOf(sql, m.index),
      guarded: /if\s+not\s+exists/i.test(m[0]), kind: 'index',
    });
  }
  // Policy names are scoped to their TABLE in Postgres, so the key is
  // "table.name" — the same policy name on two tables is not a collision.
  // The name is captured inside its quotes because most of these are
  // multi-word ("authenticated can read inventory"); an unquoted capture
  // takes only the first word and reports 19 different policies as one.
  for (const m of sql.matchAll(
    /\bcreate\s+policy\s+(?:if\s+not\s+exists\s+)?(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_]+))[^;]{0,300}?\bon\s+([A-Za-z0-9_."]+)/gi,
  )) {
    const name = (m[1] ?? m[2] ?? m[3]).replace(/"/g, '');
    const table = m[4].replace(/"/g, '');
    const key = `${table}.${name}`;
    if (!objectSites.has(key)) objectSites.set(key, []);
    objectSites.get(key).push({
      file, order, line: lineOf(sql, m.index),
      guarded: /if\s+not\s+exists/i.test(m[0]), kind: 'policy',
    });
  }
  for (const m of sql.matchAll(/\bcreate\s+(?:or\s+replace\s+)?function\s+([A-Za-z0-9_."]+)\s*\(([^)]*)\)/gi)) {
    funcEvents.push({
      file, order, line: lineOf(sql, m.index), type: 'create',
      name: m[1].replace(/"/g, ''),
      arity: m[2].split(',').map((s) => s.trim()).filter(Boolean).length,
    });
  }
  for (const m of sql.matchAll(/\bdrop\s+function\s+(?:if\s+exists\s+)?([A-Za-z0-9_."]+)\s*\(([^)]*)\)/gi)) {
    funcEvents.push({
      file, order, line: lineOf(sql, m.index), type: 'drop',
      name: m[1].replace(/"/g, ''),
      arity: m[2].split(',').map((s) => s.trim()).filter(Boolean).length,
    });
  }
}

// Sort by (file order, line). Creates and drops are collected by two separate
// passes per file, so without this a `drop function` that sits a few lines
// ABOVE the `create function` it enables would be recorded as coming after it —
// which made this gate report 16 correct migrations as stale-overload errors.
funcEvents.sort((a, b) => a.order - b.order || a.line - b.line);

// ── ERROR 1: duplicate object name with an unguarded site ───────────────────
for (const [name, sites] of objectSites) {
  if (sites.length < 2) continue;
  const unguarded = sites.filter((s) => !s.guarded);
  const where = sites.map((s) => `${s.file}:${s.line}`).join(', ');
  if (unguarded.length > 0) {
    addError(
      sites[0].file, sites[0].line, 'duplicate-object-name',
      `${sites[0].kind} "${name}" is created ${sites.length} times (${where}); ` +
        `${unguarded.length} without "if not exists". A replay fails when the second one hits the taken name.`,
    );
  } else {
    addNote(
      sites[0].file, sites[0].line, 'duplicate-name-guarded',
      `${sites[0].kind} "${name}" is created ${sites.length} times (${where}) — every site is guarded, so a replay survives it.`,
    );
  }
}

// ── ERROR 2: an arity that survives to the END of the set ───────────────────
// Walk the events and keep the set of arities believed live, then report the
// state at the END — not at each create.
//
// The distinction matters and this gate got it wrong once. An overload that
// appears mid-set and is dropped by a later migration is harmless: the replay
// succeeds and the database ends up with one arity. Only an arity that is still
// live when the set finishes is a real defect, because that one stays callable
// forever. This project has three transient overloads of exactly that kind and
// zero surviving ones — `preflight.sql` section 5 confirmed against the live
// database that every function currently has a single arity.
const live = new Map(); // name -> Set<arity>
const origins = new Map(); // "name/arity" -> first {file,line} that created it

for (const ev of funcEvents) {
  if (!live.has(ev.name)) live.set(ev.name, new Set());
  const set = live.get(ev.name);
  if (ev.type === 'drop') {
    set.delete(ev.arity);
    continue;
  }
  const transient = [...set].filter((a) => a !== ev.arity);
  if (transient.length > 0) {
    addNote(
      ev.file, ev.line, 'transient-overload',
      `creates "${ev.name}" with ${ev.arity} argument(s) while arity ${transient.join(', ')} ` +
        `is still live; a later migration drops it, so the set still ends clean.`,
    );
  }
  set.add(ev.arity);
  const key = `${ev.name}/${ev.arity}`;
  if (!origins.has(key)) origins.set(key, { file: ev.file, line: ev.line });
}

for (const [name, set] of live) {
  if (set.size <= 1) continue;
  const first = origins.get(`${name}/${[...set][0]}`);
  addError(
    first.file, first.line, 'stale-function-arity',
    `function "${name}" finishes the migration set with ${set.size} live arities ` +
      `(${[...set].sort((a, b) => a - b).join(', ')}). Postgres overloads on arity, so more than ` +
      `one is callable and PostgREST may bind to the wrong one. Drop the abandoned ` +
      `arities in a NEW timestamped migration — never by editing an applied file.`,
  );
}

// ── NOTEs: unguarded DDL (fine for one forward pass, breaks on a re-run) ────
const notePatterns = [
  [/^\s*create\s+table\s+(?!if\s+not\s+exists)/i, 'unguarded-create-table'],
  [/^\s*create\s+(?:unique\s+)?index\s+(?!if\s+not\s+exists)/i, 'unguarded-create-index'],
  [/^\s*create\s+trigger\s+/i, 'unguarded-create-trigger'],
  [/^\s*create\s+policy\s+(?!if\s+not\s+exists)/i, 'unguarded-create-policy'],
  [/^\s*add\s+column\s+(?!if\s+not\s+exists)/i, 'unguarded-add-column'],
];
for (const { file, sql } of parsed) {
  sql.split('\n').forEach((line, i) => {
    for (const [re, kind] of notePatterns) {
      if (re.test(line)) addNote(file, i + 1, kind, line.trim().slice(0, 100));
    }
  });
}

// ── Report ──────────────────────────────────────────────────────────────────
console.log(`PRINTSYNC migration replay gate — ${files.length} migrations\n`);

const group = (list) => {
  const byKind = new Map();
  for (const f of list) {
    if (!byKind.has(f.kind)) byKind.set(f.kind, []);
    byKind.get(f.kind).push(f);
  }
  return [...byKind].sort((a, b) => b[1].length - a[1].length);
};

console.log(`ERRORS — ${errors.length} (a from-empty replay breaks, or a stale overload survives)`);
if (errors.length === 0) {
  console.log('  none.\n');
} else {
  for (const [kind, g] of group(errors)) {
    console.log(`  ${kind} — ${g.length}`);
    for (const f of g) console.log(`    ${f.file}:${f.line}\n      ${f.detail}`);
  }
  console.log('');
}

console.log(`NOTES — ${notes.length} (not a replay hazard for a single forward pass; excluded from --strict)`);
const byNoteKind = group(notes);
for (const [kind, g] of byNoteKind) console.log(`  ${kind} — ${g.length}`);
console.log('');

// ── Optional real replay ────────────────────────────────────────────────────
if (applyUrl) {
  const probe = spawnSync('psql', ['--version'], { encoding: 'utf8' });
  if (probe.error) {
    console.error('--apply needs `psql` on PATH; it is not installed on this machine.');
    console.error('The equivalent with the Supabase CLI is a local reset, which needs Docker running:');
    console.error('    supabase start && supabase db reset');
    process.exit(2);
  }
  console.log(`Replaying ${files.length} migrations against a scratch database...`);
  console.log('  (never point --apply at production)\n');
  for (const file of files) {
    process.stdout.write(`  ${file} ... `);
    try {
      execFileSync('psql', [applyUrl, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(MIGRATIONS_DIR, file)], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      console.log('ok');
    } catch (err) {
      console.log('FAILED');
      console.error(`\nReplay stopped at ${file}.\n${err.stderr ?? err.message}`);
      process.exit(1);
    }
  }
  console.log('\nReplay complete — every migration applied in order from empty.');
}

if (strict && errors.length > 0) process.exit(1);
process.exit(0);
