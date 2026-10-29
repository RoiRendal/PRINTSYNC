/**
 * Runs something with `stdout`/`stderr` captured, and returns every line written.
 *
 * ### Why the real stream, not a mocked logger
 *
 * Both callers assert that a log line appears **once** and carries the right
 * level. Mocking `logger.info` would prove only that a function was called — it
 * would keep passing if someone changed the level to `debug`, which is exactly
 * the failure mode that made the first version of this work invisible in
 * production: a correct call at a level nobody reads is not observability.
 *
 * Capturing the stream asserts what the log actually receives.
 *
 * ### The catch
 *
 * This replaces two process-wide writers, so it must only wrap synchronous-ish
 * work inside a single test — the `node:test` reporter writes to the same stream
 * and its output is swallowed for the duration. The `finally` restores both, so a
 * failing assertion cannot leave the process silent.
 */
export async function captureLogs(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const originalOut = process.stdout.write;
  const originalErr = process.stderr.write;

  const capture = (chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  };

  process.stdout.write = capture as typeof process.stdout.write;
  process.stderr.write = capture as typeof process.stderr.write;

  try {
    await run();
  } finally {
    process.stdout.write = originalOut;
    process.stderr.write = originalErr;
  }

  return lines;
}

/** How many captured lines contain `needle`. */
export function countMatching(lines: string[], needle: string): number {
  return lines.filter((line) => line.includes(needle)).length;
}
