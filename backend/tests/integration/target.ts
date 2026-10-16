/**
 * Where the integration suite is pointed, and what it is allowed to do there.
 *
 * ### The problem this exists for
 *
 * These tests drive the **real API**, so they act on whatever database the server
 * under test is configured with — and a good number of them write. Two of them
 * replace the live business name and logo and restore both afterwards, which
 * means a run that dies between the write and the restore leaves the shop visibly
 * altered; the logo case can also take the live logo's Storage object with it,
 * because the object that stops being referenced is swept. Orders, designs,
 * inventory, users and voided transactions are created and deleted, and the audit
 * rows for all of it are permanent by design.
 *
 * Nothing has gone wrong. This is the guard that keeps it that way.
 *
 * ### The rule
 *
 *   - **Reads may point anywhere.** Checking the deployed API's read contracts is
 *     a legitimate thing to do, so nothing here gates a read.
 *   - **Writes are refused against production, always.** Not gated and not
 *     overridable — `printsync.onrender.com` is the live shop.
 *   - **Writes anywhere else require an explicit opt-in.**
 *     `PRINTSYNC_TEST_ALLOW_WRITES=true` in the shell. Without it every mutating
 *     check skips with a message saying so, so a careless `npm run test:integration`
 *     cannot change data by accident. And if the opt-in is set *and* the target is
 *     production, this module throws at load: a run that asked to mutate production
 *     is a mistake to stop, not a case to filter quietly.
 *
 * ### Running it properly
 *
 * Point a local server at a **test** Supabase project — not the live one — then:
 *
 *     PRINTSYNC_TEST_BASE_URL=http://127.0.0.1:4000/api/v1 \
 *     PRINTSYNC_TEST_EMAIL=<an admin on the test project> \
 *     PRINTSYNC_TEST_PASSWORD=<its password> \
 *     PRINTSYNC_TEST_ALLOW_WRITES=true \
 *     npm run test:integration
 *
 * `PRINTSYNC_REQUIRE_AUTH_TESTS=true` additionally turns the credential skips
 * into failures, for a run that is meant to be complete.
 *
 * A dedicated project is the real fix, and this guard is what makes the wrong
 * project hard to reach until there is one.
 */

/**
 * The API under test.
 *
 * Blank counts as unset. `PRINTSYNC_TEST_BASE_URL=` in a shell profile exports an
 * empty string, which `??` would keep, leaving every request relative and every
 * failure inexplicable; `||` falls back to the documented default instead.
 */
export const baseUrl = process.env.PRINTSYNC_TEST_BASE_URL?.trim() || 'http://127.0.0.1:4000/api/v1';

/** The deployed production API. Writes are never run against it. */
const PRODUCTION_HOSTS = ['printsync.onrender.com'];

function hostOf(target: string): string | null {
  try {
    // `hostname`, not `host`: `host` carries a non-default port with it, so
    // `printsync.onrender.com:8080` would not have compared equal to the deployed
    // host and a production target on a port would have slipped past.
    return new URL(target).hostname.toLowerCase();
  } catch {
    // A target that does not parse cannot be recognised as production, and is not
    // treated as safe either — `writesBlockedReason` still requires the opt-in.
    return null;
  }
}

/** Whether `target` resolves to the live deployment. */
export function isProductionTarget(target: string = baseUrl): boolean {
  const host = hostOf(target);
  if (host === null) return false;
  return PRODUCTION_HOSTS.some((production) => host === production || host.endsWith(`.${production}`));
}

/** Whether the operator explicitly enabled mutating checks. */
export const writesRequested = process.env.PRINTSYNC_TEST_ALLOW_WRITES === 'true';

/**
 * Why writes are unavailable, or `null` when they are allowed.
 *
 * Production is reported first and differently: the opt-in would not have helped,
 * and saying "set the variable" would be advice that does nothing.
 */
export function writesBlockedReason(): string | null {
  if (isProductionTarget()) {
    return `the target is the production deployment (${baseUrl}), and mutating checks never run against it`;
  }
  if (!writesRequested) {
    return `writes are not enabled for ${baseUrl}; set PRINTSYNC_TEST_ALLOW_WRITES=true and point PRINTSYNC_TEST_BASE_URL at a test project to run mutating checks`;
  }
  return null;
}

/**
 * Skips a mutating check unless writes are allowed, and reports whether it did.
 *
 * Mirrors `skipIfUnauthenticated` in the suites, so a blocked run reads the same
 * way as any other skip rather than as a failure. Call it **before** the
 * credential check: "writes are not allowed here" is the more fundamental
 * precondition, and it holds whether or not a session exists.
 */
export function skipUnlessWritesAllowed(context: { skip: (reason: string) => void }, label: string): boolean {
  const reason = writesBlockedReason();
  if (reason === null) return false;
  context.skip(`${label}: ${reason}.`);
  return true;
}

/*
 * Stop the run outright when writes were enabled against production.
 *
 * Deliberately a throw and not a skip. Every other blocked case is a legitimate
 * configuration with writes switched off; this one is a request to mutate the live
 * shop, and the only correct response is to refuse before a single request is made.
 */
if (writesRequested && isProductionTarget()) {
  throw new Error(
    `Refusing to run: PRINTSYNC_TEST_ALLOW_WRITES=true with the production target ${baseUrl}. ` +
      'Point PRINTSYNC_TEST_BASE_URL at a test project instead.',
  );
}
