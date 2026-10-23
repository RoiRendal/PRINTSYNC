import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The order RPCs' INSERT statements, read out of the migrations.
 *
 * ## Why this test exists
 *
 * 20261018000100 grew `create_order_with_items`'s orders INSERT by one column and
 * spliced the new value into the VALUES list one position too early, so the insert
 * wrote the printing charge into `branch_id`, `branch_id` into `reference`, and the
 * document number into `printing_cost`. Every order creation failed at the till
 * with `column "branch_id" is of type uuid, but expression is of type numeric`.
 *
 * Nothing else caught it, and the reasons are worth stating because they will
 * recur for any future column addition:
 *
 *   * the column count matched the value count (11 and 11), so the statement was
 *     valid SQL — PostgreSQL accepted it at creation and rejected it at runtime;
 *   * `replay-migrations.mjs --strict` is a STATIC hazard scan and cannot evaluate
 *     an expression's type against a column's;
 *   * the backend unit tests mock the RPC by name and never execute the plpgsql.
 *
 * So the pairing — not the shape — is what needs guarding, and the only artifact
 * that holds it is the migration file. This reads that file, zips each column list
 * against its top-level value expressions, and asserts the pairings that carry
 * money or identity. A value landing one position early fails here, naming the
 * column it corrupted.
 *
 * The LAST definition in filename order wins: that is what `supabase db push`
 * leaves live, because it applies files in order and `create or replace` follows.
 */

const MIGRATIONS_DIR = path.resolve(process.cwd(), '..', 'supabase', 'migrations');

interface Insert {
  columns: string[];
  values: string[];
  pairing: Map<string, string>;
}

/** Splits on commas that are not nested inside parentheses or string literals. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = false;
  let current = '';
  for (const ch of text) {
    if (quote) {
      current += ch;
      if (ch === "'") quote = false;
      continue;
    }
    if (ch === "'") {
      quote = true;
      current += ch;
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/** Returns the text inside the parentheses that open at `openParen`. */
function insideBalanced(text: string, openParen: number): string {
  let depth = 0;
  let quote = false;
  for (let i = openParen; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "'") quote = false;
      continue;
    }
    if (ch === "'") {
      quote = true;
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(openParen + 1, i);
    }
  }
  throw new Error('unbalanced parentheses');
}

/** Reads `insert into <table> (...)\nvalues (...)` out of a function body. */
function readInsert(body: string, table: string): Insert {
  const pattern = new RegExp(`insert into public\\.${table} \\(`);
  const match = pattern.exec(body);
  assert.ok(match, `no insert into public.${table} in this definition`);
  const columnsOpen = (match.index ?? 0) + match[0].length - 1;
  const columns = splitTopLevel(insideBalanced(body, columnsOpen));

  const valuesAt = body.indexOf('values (', match.index ?? 0);
  assert.ok(valuesAt >= 0, `no VALUES clause after the insert into public.${table}`);
  const valuesOpen = body.indexOf('(', valuesAt);
  assert.ok(valuesOpen >= 0, `no opening parenthesis on the VALUES clause for public.${table}`);
  const values = splitTopLevel(insideBalanced(body, valuesOpen));

  const pairing = new Map<string, string>();
  columns.forEach((column, index) => pairing.set(column, values[index] ?? '<missing>'));

  return { columns, values, pairing };
}

/** The winning (last) definition of an RPC across the whole migration set. */
function latestDefinition(functionName: string): string {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  let body: string | null = null;
  for (const file of files) {
    const text = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const marker = `create or replace function public.${functionName}(`;
    const start = text.indexOf(marker);
    if (start < 0) continue;
    const end = text.indexOf('\n$$;', start);
    assert.ok(end > start, `${file}: unterminated body for ${functionName}`);
    body = text.slice(start, end);
  }
  assert.ok(body, `no definition of ${functionName} in ${MIGRATIONS_DIR}`);
  return body;
}

/**
 * Asserts every pairing that would corrupt data if a value landed one slot off.
 *
 * These are the columns whose value cannot be confused with a neighbour's by
 * accident of arithmetic alone: branch_id takes the caller's uuid, printing_cost
 * the typed figure, reference the shop's own document number.
 */
function assertMoneyAndIdentityPairing(body: string, label: string, table: string): void {
  const insert = readInsert(body, table);
  assert.equal(
    insert.columns.length,
    insert.values.length,
    `${label}: ${insert.columns.length} columns but ${insert.values.length} values`,
  );

  const expects: Array<[string, string]> = [
    ['customer', 'p_customer'],
    ['amount', 'p_amount'],
    ['branch_id', 'p_branch_id'],
    // Derived, not accepted: the sum of the lines' charges, accumulated in the
    // item loop. A value here that is not that accumulator is a client-supplied
    // figure sneaking back in, or another column's expression slipping a slot.
    ['printing_cost', 'calculated_print_cost'],
    // What the till charged on top of the lines. Accepted from the caller — the
    // cart is the only thing that knows them — and nullable, so the value must be
    // the parameter itself and never a coalesced default.
    ['vat_rate', 'p_vat_rate'],
    ['cart_discount', 'p_cart_discount'],
  ];
  for (const [column, fragment] of expects) {
    const value = insert.pairing.get(column);
    assert.ok(value !== undefined, `${table}: no column named ${column}`);
    assert.ok(
      value.includes(fragment),
      `${table}: column "${column}" is written from "${value}", which does not read ${fragment} — a value has slipped into the wrong slot`,
    );
  }

  const reference = insert.pairing.get('reference');
  if (reference !== undefined) {
    assert.ok(
      reference.includes('next_document_number'),
      `${table}: reference is written from "${reference}" — the shop's own document number, not a parameter`,
    );
  }
}

describe('the order RPCs write their columns in the order they name them', () => {
  it('pairs every orders column with the expression that belongs in its slot', () => {
    assertMoneyAndIdentityPairing(
      latestDefinition('create_order_with_items'),
      'create_order_with_items.orders',
      'orders',
    );
  });

  /*
   * A guard nobody has watched fail is a guard nobody trusts. This rebuilds the
   * shipped defect of the same shape — the printing figure written one slot
   * early, into branch_id's position — and insists the assertion above refuses
   * it. If this ever passes, the positive test above is vacuous.
   */
  it('refuses the defect it was written for', () => {
    const fixed = latestDefinition('create_order_with_items');
    const FIXED_ORDER = `    p_branch_id,
    public.next_document_number(p_branch_id, 'order'),
    calculated_print_cost`;
    const BROKEN_ORDER = `    calculated_print_cost,
    p_branch_id,
    public.next_document_number(p_branch_id, 'order')`;

    assert.ok(fixed.includes(FIXED_ORDER), 'the live definition is not in the shape this test expects');
    const broken = fixed.replace(FIXED_ORDER, BROKEN_ORDER);
    assert.notEqual(broken, fixed, 'the tamper did not apply');

    assert.throws(
      () => assertMoneyAndIdentityPairing(broken, 'create_order_with_items.orders', 'orders'),
      /branch_id/,
      'the pairing guard did not name branch_id — the very column the defect corrupted',
    );
  });

  it('derives the same figure in the update RPC, which rewrites it by name', () => {
    const body = latestDefinition('replace_order_with_items');
    // This RPC rewrites the header with a named-column UPDATE, so the guard is
    // the clause itself. Since 20261018000300 the figure is DERIVED from the new
    // lines rather than read off a parameter: an edit that changes a line's
    // charge therefore cannot leave the order's total behind it. The old
    // `coalesce(p_printing_cost, printing_cost)` rule — a null keeping the stored
    // figure — no longer applies, because there is no client figure to keep.
    assert.ok(
      /printing_cost\s*=\s*calculated_print_cost/.test(body),
      'replace_order_with_items must write printing_cost = calculated_print_cost — the sum of the lines it is about to write',
    );
  });

  it('pairs the order_items columns in both RPCs, print_type last', () => {
    for (const functionName of ['create_order_with_items', 'replace_order_with_items']) {
      const body = latestDefinition(functionName);
      const insert = readInsert(body, 'order_items');
      assert.equal(
        insert.columns.length,
        insert.values.length,
        `${functionName}.order_items: ${insert.columns.length} columns but ${insert.values.length} values`,
      );
      // print_type and printing_cost were appended last on purpose; each value
      // must follow its column there.
      assert.equal(insert.columns[insert.columns.length - 1], 'printing_cost');
      assert.ok(
        (insert.pairing.get('printing_cost') ?? '').includes('item_print_cost'),
        `${functionName}.order_items: printing_cost is written from "${insert.pairing.get('printing_cost')}"`,
      );
      assert.equal(insert.columns[insert.columns.length - 2], 'print_type');
      assert.ok(
        (insert.pairing.get('print_type') ?? '').includes('item_print_type'),
        `${functionName}.order_items: print_type is written from "${insert.pairing.get('print_type')}"`,
      );
    }
  });

  /*
   * The header's printing charge is the SUM of the lines, and the header row is
   * written before the lines are — so the sum has to be taken in its own pass
   * ahead of that write.
   *
   * 20261018000300 got this wrong in both RPCs: the accumulator lived inside the
   * item loop, which runs after the header write, so `printing_cost` was written
   * as 0 on every create and every edit. Nothing else noticed — the column was
   * written from the right variable and the counts matched — and the only
   * symptom was a job ticket that folded the charge into its VAT line.
   */
  it('sums the printing charge before the header row is written', () => {
    const cases = [
      ['create_order_with_items', 'insert into public.orders'],
      ['replace_order_with_items', 'update public.orders'],
    ] as const;

    for (const [functionName, headerWrite] of cases) {
      const body = latestDefinition(functionName);
      const sumAt = body.indexOf('calculated_print_cost := calculated_print_cost +');
      const headerAt = body.indexOf(headerWrite);
      assert.ok(sumAt > 0, `${functionName}: no printing-charge accumulator`);
      assert.ok(headerAt > 0, `${functionName}: no header write`);
      assert.ok(
        sumAt < headerAt,
        `${functionName}: the printing charge is summed AFTER the header write — the row would be written with 0`,
      );
    }
  });
});
