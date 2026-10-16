import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

/**
 * The branch-source gate is a security tool, so this suite verifies the tool.
 *
 * Two properties matter and neither is self-evident:
 *
 *   1. It **catches** each way a branch could be taken from the client — query,
 *      body, params, headers, and destructuring. A gate that catches four of five
 *      is a gate that is trusted and wrong.
 *   2. It **refuses to pass on an empty scan**. A wrong backend-root calculation
 *      would make it scan zero files and print "pass", turning "we did not look"
 *      into "no client-controlled branch reads exist" — worse than having no gate
 *      at all, because it is believed.
 *
 * Each case copies the real script into a throwaway tree and controls what
 * surrounds it, because the script's whole job is a property of a file tree.
 */

const SCRIPT_SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), '../../scripts/check-branch-source.mjs');

interface RunResult {
  status: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs the gate from `<sandbox>/backend/scripts/` so its `..` backend-root
 * calculation lands on the sandbox rather than on the real repository.
 *
 * ### The real ALLOWED list is emptied for the sandbox
 *
 * The script ships two production exemptions (the analytics selector and the user
 * form's branch field). In a sandbox those files do not exist, so the exemptions
 * would be "stale" on every run and every test would fail for a reason unrelated to
 * what it is testing. Rather than weaken the stale check, the sandbox gets a gate
 * whose ALLOWED list is empty by default — the same script, with the one part that
 * necessarily refers to the real repo removed.
 *
 * `allowedSource` lets a test supply its own list, which is how the stale-exemption
 * case injects one that cannot match.
 */
function runGate(sandbox: string, allowedSource = '[]'): RunResult {
  const scriptDir = join(sandbox, 'backend', 'scripts');
  mkdirSync(scriptDir, { recursive: true });
  const gatePath = join(scriptDir, 'check-branch-source.mjs');

  const source = readFileSync(SCRIPT_SOURCE, 'utf8');
  const patched = source.replace(/const ALLOWED = \[[\s\S]*?\n\];/, `const ALLOWED = ${allowedSource};`);
  assert.notEqual(patched, source, 'the gate\'s ALLOWED array should have been found and replaced');
  writeFileSync(gatePath, patched, 'utf8');

  try {
    const stdout = execFileSync(process.execPath, [gatePath], {
      cwd: sandbox,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failure.status ?? 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' };
  }
}

/**
 * A throwaway tree under the OS temp directory.
 *
 * It used to be created inside the repository (`backend/.tmp-branch-gate/`), and
 * that cost more than it looked. Scratch space does not belong in the working
 * tree — a run that dies mid-test leaves it behind — and this suite builds fifteen
 * of these trees and deletes every one, so its deletions added up with the image
 * gate's. Run concurrently, the two suites together crossed the fifty-file
 * bulk-delete guard this environment enforces, and twenty-odd tests failed with a
 * delete error that had nothing to do with what they assert.
 *
 * `mkdtemp` already guarantees a unique path, and the gate script imports nothing
 * but `node:` builtins, so it resolves and runs from anywhere. Nothing here needs
 * to sit inside the repository — and keeping it out is what lets `test:unit` run
 * at `--test-concurrency=6` (see `package.json`), which the default does not.
 */
function makeSandbox(): string {
  return mkdtempSync(join(tmpdir(), 'printsync-branch-gate-'));
}

/** Writes a source file under `<sandbox>/backend/src/routes/`. */
function writeRoute(sandbox: string, name: string, body: string): void {
  const routes = join(sandbox, 'backend', 'src', 'routes');
  mkdirSync(routes, { recursive: true });
  writeFileSync(join(routes, name), body, 'utf8');
}

/**
 * A route body that reads a branch legitimately — the control case. Without a
 * passing case, a gate that failed everything would satisfy every test below.
 */
const HONEST_ROUTE = `import { Router } from 'express';
import { getCallerBranch } from '../shared/branchContext.js';
export const r = Router();
r.get('/', (request, response) => {
  const branchId = getCallerBranch(request);
  response.json({ branchId });
});
`;

describe('check-branch-source gate', () => {
  it('passes when every route takes its branch from request.auth', () => {
    const sandbox = makeSandbox();
    try {
      writeRoute(sandbox, 'honest.routes.ts', HONEST_ROUTE);

      const result = runGate(sandbox);

      assert.equal(result.status, 0, `expected pass, got:\n${result.stdout}\n${result.stderr}`);
      assert.match(result.stdout, /pass \(1 source files scanned/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('catches a branch read from the query string', () => {
    const sandbox = makeSandbox();
    try {
      writeRoute(sandbox, 'forged.routes.ts', `${HONEST_ROUTE}\nconst forged = request.query.branch_id;\n`);

      const result = runGate(sandbox);

      assert.equal(result.status, 1, 'a query-string branch must fail the gate');
      assert.match(result.stderr, /reads a branch from request\.query/);
      assert.match(result.stderr, /forged\.routes\.ts/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('catches a branch read from the request body', () => {
    const sandbox = makeSandbox();
    try {
      writeRoute(sandbox, 'forged.routes.ts', `${HONEST_ROUTE}\nconst forged = request.body.branchId;\n`);

      const result = runGate(sandbox);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /reads a branch from request\.body/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('catches a branch read from a route param', () => {
    const sandbox = makeSandbox();
    try {
      writeRoute(sandbox, 'forged.routes.ts', `${HONEST_ROUTE}\nconst forged = req.params.branch_id;\n`);

      const result = runGate(sandbox);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /reads a branch from request\.params/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('catches a branch read from a header, by both spellings', () => {
    const sandbox = makeSandbox();
    try {
      writeRoute(
        sandbox,
        'forged.routes.ts',
        `${HONEST_ROUTE}\nconst a = request.headers['x-branch-id'];\nconst b = request.get('x-branch');\n`,
      );

      const result = runGate(sandbox);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /reads a branch from a request header/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('catches a branch destructured out of the query string', () => {
    const sandbox = makeSandbox();
    try {
      writeRoute(sandbox, 'forged.routes.ts', `${HONEST_ROUTE}\nconst { branchId } = request.query;\n`);

      const result = runGate(sandbox);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /destructures a branch out of request\.query/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('does not flag a legitimate read of request.auth.profile.branchId', () => {
    // The gate must not be so eager that it forbids the one correct source — a
    // false positive here would be "fixed" by disabling the gate.
    const sandbox = makeSandbox();
    try {
      writeRoute(
        sandbox,
        'auth.routes.ts',
        `${HONEST_ROUTE}\nconst direct = request.auth?.profile.branchId;\n`,
      );

      const result = runGate(sandbox);

      assert.equal(result.status, 0, `expected pass, got:\n${result.stderr}`);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('does not flag the rule in a comment', () => {
    // Every docblock in this codebase says "never from the query string". If
    // comments were scanned, the gate would fail on its own documentation.
    const sandbox = makeSandbox();
    try {
      writeRoute(
        sandbox,
        'documented.routes.ts',
        `${HONEST_ROUTE}\n// Never read request.query.branch_id — it is attacker-controlled.\n/* request.body.branchId is equally unsafe. */\n`,
      );

      const result = runGate(sandbox);

      assert.equal(result.status, 0, `expected pass, got:\n${result.stderr}`);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('catches a branch key declared in a query schema (the parsed-data bypass)', () => {
    // The shape this codebase actually uses: `branch: z.string()` in a schema, then
    // `parsed.data.branch`. It never touches `request.query.branch`, so the three
    // direct patterns miss it — and an orders list could be re-scoped to another
    // shop by adding one line that the gate said nothing about.
    const sandbox = makeSandbox();
    try {
      writeRoute(
        sandbox,
        'forged.routes.ts',
        `import { z } from 'zod';\n${HONEST_ROUTE}\nconst schema = z.object({ branch: z.string().optional() });\n`,
      );

      const result = runGate(sandbox);

      assert.equal(result.status, 1, 'a branch declared in a parsed schema must fail the gate');
      assert.match(result.stderr, /declares a branch key/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('catches a branchId key declared in a body schema', () => {
    const sandbox = makeSandbox();
    try {
      writeRoute(
        sandbox,
        'forged.routes.ts',
        `import { z } from 'zod';\n${HONEST_ROUTE}\nconst schema = z.object({ branchId: z.string().uuid() });\n`,
      );

      const result = runGate(sandbox);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /declares a branch key/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('does NOT flag a branchId that is part of a response payload or a type', () => {
    // A key named `branchId` is not suspicious on its own — it appears in responses
    // (`branchId: String(row.id)`) and in type annotations, neither of which is a
    // request input. A gate that flagged those would be worked around, not obeyed.
    const sandbox = makeSandbox();
    try {
      writeRoute(
        sandbox,
        'honest.routes.ts',
        `import { Router } from 'express';\n` +
          `interface Row { branchId: string | null }\n` +
          `export const r = Router();\n` +
          `r.get('/', (request, response) => {\n` +
          `  const branchId = request.auth?.profile.branchId ?? null;\n` +
          `  response.json({ branchId: String(row.branch_id ?? ''), branch: row.branch_id });\n` +
          `});\n`,
      );

      const result = runGate(sandbox);

      assert.equal(result.status, 0, `expected pass, got:\n${result.stderr}`);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('refuses to pass when an ALLOWED entry no longer matches anything', () => {
    // The stale-exemption guard. Without it, an exemption whose line drifted could
    // end up gating a NEW branch read nobody justified — the list would be a
    // standing permission rather than a named exception.
    const sandbox = makeSandbox();
    try {
      writeRoute(sandbox, 'honest.routes.ts', HONEST_ROUTE);

      const result = runGate(
        sandbox,
        `[{ file: 'src/routes/honest.routes.ts', line: 999, reason: 'stale on purpose' }]`,
      );

      assert.equal(result.status, 1, 'a stale exemption must not report success');
      assert.match(result.stderr, /stale ALLOWED/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('accepts an ALLOWED entry that still matches its line', () => {
    // The control for the case above: a matching exemption is honoured rather than
    // reported as stale — otherwise "exemptions work" would be untested.
    const sandbox = makeSandbox();
    try {
      writeRoute(
        sandbox,
        'sanctioned.routes.ts',
        `import { z } from 'zod';\n${HONEST_ROUTE}\nconst schema = z.object({ branch: z.string().optional() });\n`,
      );

      // Line 10 is the schema declaration in the body written above: one zod import,
      // then the eight-line HONEST_ROUTE, then the schema.
      const result = runGate(
        sandbox,
        `[{ file: 'src/routes/sanctioned.routes.ts', line: 10, reason: 'sanctioned on purpose' }]`,
      );

      assert.equal(result.status, 0, `expected pass, got:\n${result.stderr}`);
      assert.match(result.stdout, /1 sanctioned exemption/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('refuses to pass when the scanned roots contain no TypeScript source', () => {
    // The regression guard for the empty scan: the roots exist but hold nothing,
    // so the gate cannot distinguish "clean" from "did not look".
    const sandbox = makeSandbox();
    try {
      mkdirSync(join(sandbox, 'backend', 'src', 'routes'), { recursive: true });

      const result = runGate(sandbox);

      assert.equal(result.status, 1, 'an empty scan must not report success');
      assert.match(result.stderr, /contain no TypeScript source/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('refuses to pass when the scanned roots do not exist at all', () => {
    const sandbox = makeSandbox();
    try {
      // Nothing created: the "wrong backend root" case.
      const result = runGate(sandbox);

      assert.equal(result.status, 1, 'missing roots must not report success');
      assert.match(result.stderr, /none of the scanned roots exist/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
