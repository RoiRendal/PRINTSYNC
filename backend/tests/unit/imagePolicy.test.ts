import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import { isAllowedStoredImageUrl } from '../../src/shared/imageUrlPolicy.js';

/**
 * What this system accepts as an image, in the two places it decides.
 *
 * ### Why one file rather than two
 *
 * `imageUrlPolicy` is the value-level rule — which stored strings may become an
 * `<img src>` — and `imageFormatGate` verifies the tool that checks a shipped
 * file's bytes against its extension. They were two files that each paid a full
 * Node process start and module-graph load. They are one subject: nothing about
 * an image in this repository is trusted on its name, whether that name is a URL
 * in a database column or a `.png` on disk.
 *
 * Both original doc comments are preserved; the gate section is at the end.
 */

/* ─────────────────────────────────────────────────────────────────────────────
 * From imageUrlPolicy.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

const SUPABASE_URL = 'https://ucpkqamnoizfpyhxywnv.supabase.co';

describe('isAllowedStoredImageUrl', () => {
  describe('accepts the only two shapes the app produces', () => {
    it('a bundled preview written as a rooted path', () => {
      assert.equal(isAllowedStoredImageUrl('/design-images/DSG-001.png', SUPABASE_URL), true);
    });

    it('a public URL on this project\'s own Storage origin', () => {
      const url = `${SUPABASE_URL}/storage/v1/object/public/design-assets/actor-1/asset.png`;
      assert.equal(isAllowedStoredImageUrl(url, SUPABASE_URL), true);
    });

    it('a value with surrounding whitespace', () => {
      assert.equal(isAllowedStoredImageUrl('  /design-images/DSG-001.png  ', SUPABASE_URL), true);
    });
  });

  describe('refuses the dangerous schemes', () => {
    /*
     * These all satisfy `z.string().url()` — `new URL()` accepts any scheme —
     * which is exactly the hole this validator closes. The stored value is
     * rendered as an `<img src>` and handed to `window.open` on the design grid,
     * the design table and the view dialog.
     */
    for (const value of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
    ]) {
      it(`refuses ${value.split(':')[0]}:`, () => {
        assert.equal(isAllowedStoredImageUrl(value, SUPABASE_URL), false);
      });
    }
  });

  describe('refuses anything that resolves to another origin', () => {
    it('a protocol-relative URL', () => {
      assert.equal(isAllowedStoredImageUrl('//evil.example/a.png', SUPABASE_URL), false);
    });

    it('a third-party host', () => {
      assert.equal(isAllowedStoredImageUrl('https://images.example.com/a.png', SUPABASE_URL), false);
    });

    it('another Supabase project', () => {
      assert.equal(
        isAllowedStoredImageUrl('https://otherproject.supabase.co/storage/v1/object/public/design-assets/a.png', SUPABASE_URL),
        false,
      );
    });

    it('this origin on a different scheme', () => {
      assert.equal(isAllowedStoredImageUrl('http://ucpkqamnoizfpyhxywnv.supabase.co/a.png', SUPABASE_URL), false);
    });
  });

  it('refuses an absolute URL when the project is not configured', () => {
    // Nothing to vouch for the origin against, so nothing absolute is trusted.
    assert.equal(isAllowedStoredImageUrl(`${SUPABASE_URL}/storage/v1/a.png`, undefined), false);
    assert.equal(isAllowedStoredImageUrl('/design-images/DSG-001.png', undefined), true);
  });

  it('refuses blank and malformed values', () => {
    for (const value of ['', '   ', 'not a url', '/']) {
      assert.equal(isAllowedStoredImageUrl(value, SUPABASE_URL), false);
    }
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * From imageFormatGate.test.ts
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The image-format gate is a verification tool, so this suite verifies the tool.
 *
 * A gate that passes when it cannot find anything is worse than no gate: it
 * launders "we did not look" into "everything is fine". The first draft of
 * `check-image-formats.mjs` did exactly that — a wrong repo-root calculation made
 * it scan zero directories and print "pass" — so the empty-scan cases below are
 * the point of this file, not padding.
 *
 * Each case copies the real script into a throwaway directory and controls what
 * surrounds it, because the script's whole job is a property of the file tree.
 */

const SCRIPT_SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), '../../scripts/check-image-formats.mjs');

/** A real JPEG: the repository's own logo, which begins FF D8 FF E0. */
const REAL_JPEG = resolve(dirname(fileURLToPath(import.meta.url)), '../../assets/brand-logo.jpg');

interface RunResult {
  status: number;
  stdout: string;
  stderr: string;
}

/**
 * The gate's `image-size` import, resolved to an absolute `file:` URL.
 *
 * The sandbox lives outside the repository, so a bare `image-size` specifier has
 * no `node_modules` to walk up to from there. Resolving it here — through the
 * real resolver rather than a hard-coded path into the package — and rewriting
 * the copied script's import is what lets the sandbox move out of the tree. An
 * `image-size` upgrade that relocates its entry point keeps working.
 */
const IMAGE_SIZE_ENTRY = import.meta.resolve('image-size');

/**
 * Runs the gate from `<sandbox>/backend/scripts/` so its `../..` repo-root
 * calculation lands on the sandbox and not on the real repository.
 *
 * The copied script is the repository's own, with exactly one edit: the bare
 * `image-size` specifier becomes the absolute URL above. The assertion below is
 * deliberate — if the import is ever renamed or requoted the rewrite stops
 * matching, and a silently unpatched script would fail with a confusing
 * module-resolution error instead of naming the cause.
 */
function runGate(sandbox: string): RunResult {
  const scriptDir = join(sandbox, 'backend', 'scripts');
  mkdirSync(scriptDir, { recursive: true });

  const source = readFileSync(SCRIPT_SOURCE, 'utf8');
  const patched = source.replace(/(from\s+)(['"])image-size\2/, `$1'${IMAGE_SIZE_ENTRY}'`);
  assert.notEqual(patched, source, "the gate's `image-size` import should have been found and rewritten");
  writeFileSync(join(scriptDir, 'check-image-formats.mjs'), patched, 'utf8');

  try {
    const stdout = execFileSync(process.execPath, [join(scriptDir, 'check-image-formats.mjs')], {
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
 * It used to be created inside the repository (`backend/.tmp-image-gate/`), and
 * that cost more than it looked. Scratch space does not belong in the working
 * tree — a run that dies mid-test leaves it behind, and by the time this was
 * fixed the two gate suites had left 1,803 files behind across their runs. Run
 * concurrently, their deletions also crossed the fifty-file bulk-delete guard
 * this environment enforces, which failed twenty-odd tests with a delete error
 * that had nothing to do with what they assert.
 */
function makeSandbox(): string {
  return mkdtempSync(join(tmpdir(), 'printsync-image-gate-'));
}

describe('check-image-formats gate', () => {
  it('passes when every shipped image matches its extension', () => {
    if (!existsSync(REAL_JPEG)) {
      // The fixture is the repository's own logo. If it is missing the gate
      // cannot be exercised meaningfully, and silently passing would hide that.
      assert.fail(`expected the repo logo fixture at ${REAL_JPEG}`);
    }

    const sandbox = makeSandbox();
    try {
      const publicDir = join(sandbox, 'frontend', 'public');
      mkdirSync(publicDir, { recursive: true });
      cpSync(REAL_JPEG, join(publicDir, 'honest-logo.jpg'));

      const result = runGate(sandbox);

      assert.equal(result.status, 0, `expected pass, got:\n${result.stdout}\n${result.stderr}`);
      assert.match(result.stdout, /pass \(1 shipped images verified/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('fails when an image is named for a format its bytes are not', () => {
    const sandbox = makeSandbox();
    try {
      const publicDir = join(sandbox, 'frontend', 'public');
      mkdirSync(publicDir, { recursive: true });
      // JPEG bytes under a `.png` name — the exact defect this gate was written
      // for, and the exact defect the repository shipped.
      cpSync(REAL_JPEG, join(publicDir, 'lying-logo.png'));

      const result = runGate(sandbox);

      assert.equal(result.status, 1, 'a mislabelled image must fail the gate');
      assert.match(result.stderr, /named "\.png" but the bytes are JPG/);
      assert.match(result.stderr, /lying-logo\.png/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('treats .jpeg as an honest name for JPEG bytes', () => {
    const sandbox = makeSandbox();
    try {
      const publicDir = join(sandbox, 'frontend', 'public');
      mkdirSync(publicDir, { recursive: true });
      // `.jpg` and `.jpeg` are the same format; both names are truthful and the
      // gate must not force a rename between them.
      cpSync(REAL_JPEG, join(publicDir, 'logo.jpeg'));

      const result = runGate(sandbox);

      assert.equal(result.status, 0, `expected pass, got:\n${result.stderr}`);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('refuses to pass when it finds nothing to scan', () => {
    // The regression guard. An empty scan is indistinguishable from a correct
    // repository unless the gate says so, and this is how the first draft
    // silently passed.
    const sandbox = makeSandbox();
    try {
      mkdirSync(join(sandbox, 'frontend', 'public'), { recursive: true });
      // No images anywhere, but the roots exist.

      const result = runGate(sandbox);

      assert.equal(result.status, 1, 'an empty scan must not report success');
      assert.match(result.stderr, /contain no images to verify/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('refuses to pass when the scanned roots do not exist at all', () => {
    const sandbox = makeSandbox();
    try {
      // Nothing created: this is the "wrong repo root" case.
      const result = runGate(sandbox);

      assert.equal(result.status, 1, 'missing roots must not report success');
      assert.match(result.stderr, /none of the scanned roots exist/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('reports a shipped image that cannot be decoded at all', () => {
    const sandbox = makeSandbox();
    try {
      const publicDir = join(sandbox, 'frontend', 'public');
      mkdirSync(publicDir, { recursive: true });
      // A truncated/absent header: named like an image, decodable as nothing.
      writeFileSync(join(publicDir, 'broken.png'), Buffer.from('this is not an image'));

      const result = runGate(sandbox);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /broken\.png/);
      assert.match(result.stderr, /could not be decoded/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('does not scan generated build output', () => {
    const sandbox = makeSandbox();
    try {
      const publicDir = join(sandbox, 'frontend', 'public');
      mkdirSync(publicDir, { recursive: true });
      cpSync(REAL_JPEG, join(publicDir, 'honest-logo.jpg'));

      // A stale, mislabelled copy in the build output must not be able to fail
      // the gate — regenerating the build is the fix, not renaming source.
      const distDir = join(publicDir, 'dist');
      mkdirSync(distDir, { recursive: true });
      cpSync(REAL_JPEG, join(distDir, 'stale-copy.png'));

      const result = runGate(sandbox);

      assert.equal(result.status, 0, `dist must be skipped, got:\n${result.stderr}`);
      assert.match(result.stdout, /pass \(1 shipped images verified/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('ignores shipped files that are not raster images', () => {
    const sandbox = makeSandbox();
    try {
      const publicDir = join(sandbox, 'frontend', 'public');
      mkdirSync(join(publicDir, 'fonts'), { recursive: true });
      cpSync(REAL_JPEG, join(publicDir, 'honest-logo.jpg'));
      // An SVG is text, and a woff2 is a font; neither is in scope.
      writeFileSync(join(publicDir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
      writeFileSync(join(publicDir, 'fonts', 'geist.woff2'), Buffer.alloc(16));

      const result = runGate(sandbox);

      assert.equal(result.status, 0, `non-images must be ignored, got:\n${result.stderr}`);
      assert.match(result.stdout, /2 non-image files ignored/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
