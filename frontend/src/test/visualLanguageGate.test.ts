import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { lint } from '../../scripts/check-visual-language.mjs';

/**
 * The gate's own regression test.
 *
 * A gate that only *stops banning things* is not a gate. The flat-style
 * reversal relaxed `scripts/check-visual-language.mjs` — shadows and motion are
 * permitted again — so what is worth pinning is the other half of that trade:
 * the relaxations must be narrow, and the rules that survive must still fire.
 *
 * It drives the exported `lint()` rather than spawning the script, because the
 * sandbox refuses to spawn a second node process (`EBUSY`). The CLI above
 * `lint` is a thin wrapper whose whole body is `findings.length ? exit(1) :
 * pass`, so the contract that matters is the findings list, and that is what
 * these assertions read.
 *
 * ⚠ This file necessarily contains the very strings the gate refuses. It is
 * excluded from the scan by the same `.test.ts` filter every other suite uses.
 * **If that filter is ever narrowed, this file is the first thing it trips on**
 * — the intended failure, not a surprise.
 */
const roots: string[] = [];

/** Write a throwaway tree of `relative path -> contents`, and remember it. */
function tree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'printsync-gate-'));
  roots.push(dir);
  for (const [name, contents] of Object.entries(files)) {
    const full = join(dir, name);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, contents, 'utf8');
  }
  return dir;
}

/** Every rule label the gate reports for a fixture tree. Empty means it passes. */
function violations(files: Record<string, string>): string[] {
  return lint(tree(files)).findings.map((f) => f.label);
}

afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

describe('the gate still refuses what the plan keeps banned', () => {
  it('fails on glass', () => {
    expect(violations({ 'a.tsx': 'const a = "backdrop-blur-sm";' })).toContain('backdrop-blur utility');
  });

  it('fails on a gradient', () => {
    expect(violations({ 'a.tsx': 'const a = "bg-gradient-to-r";' })).toContain('bg-gradient utility');
  });
});

describe('elevation and motion are permitted, but only by token', () => {
  it('passes the token forms', () => {
    const files = {
      'a.tsx': 'const a = "shadow-elevation-sm duration-fast ease-standard transition-colors";',
    };
    expect(violations(files)).toEqual([]);
  });

  it('fails an arbitrary shadow', () => {
    expect(violations({ 'a.tsx': 'const a = "shadow-[0_1px_2px_black]";' })).toContain(
      'shadow-[...] arbitrary value',
    );
  });

  it('fails a literal duration', () => {
    expect(violations({ 'a.tsx': 'const a = "duration-150";' })).toContain('duration-<number> literal');
  });

  it('does not mistake an elevation token for the bare shadow utility', () => {
    /*
     * The lookahead on the bare-shadow rule is the subtle part. `\bshadow\b`
     * on its own matches the PREFIX of `shadow-elevation-2xl`, because the
     * hyphen after "shadow" is a word boundary — so without the lookahead every
     * elevation token in the app would fail the gate. This is the assertion
     * that keeps that from being rediscovered in a red CI run.
     */
    expect(violations({ 'a.tsx': 'const a = "shadow-elevation-2xl";' })).toEqual([]);
  });

  it('does not mistake `transition-shadow` for the bare shadow utility', () => {
    /*
     * `transition-shadow` names the property a transition applies to; it is not
     * a shadow utility. The lookbehind on the bare-utility rule is what keeps it
     * out, and without that rule giving a control a timed focus ring fails the
     * build — which is exactly how this was found, on the shared field classes.
     */
    expect(violations({ 'a.tsx': 'const a = "transition-shadow duration-fast";' })).toEqual([]);
  });
});

describe('motion without a reduced-motion escape is refused', () => {
  it('fails when the tree animates and the entry stylesheet carries no guard', () => {
    const files = {
      'a.tsx': 'const a = "animate-breathe";',
      'index.css': '@keyframes breathe { to { opacity: 0.5 } }',
    };
    expect(violations(files)).toContain('missing prefers-reduced-motion guard');
  });

  it('passes once the guard is declared', () => {
    const files = {
      'a.tsx': 'const a = "animate-breathe";',
      'index.css':
        '@keyframes breathe { to { opacity: 0.5 } }\n@media (prefers-reduced-motion: reduce) { * { animation: none } }',
    };
    expect(violations(files)).toEqual([]);
  });

  it('stays quiet when nothing animates, guard or no guard', () => {
    // The invariant must be vacuous today: the app is still motion-free, so it
    // cannot be the thing that blocks the first PR of the reversal.
    expect(violations({ 'a.tsx': 'const a = "shadow-elevation-sm";' })).toEqual([]);
  });
});

describe('the scan is over text, so comments count too', () => {
  it('reports a banned pattern named only in prose', () => {
    /*
     * Pinned deliberately, not as a bug. Stripping comments would need a real
     * parse, and every cheap approximation risks a block that never closes and
     * silently hides the rest of the file — a false negative, which is worse
     * than this false positive. The cost is a reworded sentence: the vocabulary
     * is "elevation", not "shadow".
     */
    expect(violations({ 'a.tsx': '// prefer shadow-sm here' })).toContain('Tailwind default shadow scale');
  });
});
