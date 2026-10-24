import { expect, type Page } from '@playwright/test';

/**
 * Shared configuration and the login step for the E2E suite.
 *
 * Everything here reads from the environment on purpose. The suite must be
 * runnable against any target — a scratch Supabase project, a staging deploy, the
 * live shop — without editing a file, because the alternative is a hard-coded URL
 * that somebody eventually points at production by accident.
 */
export const BASE_URL = process.env.E2E_BASE_URL ?? '';
export const E2E_EMAIL = process.env.E2E_EMAIL ?? '';
export const E2E_PASSWORD = process.env.E2E_PASSWORD ?? '';

/** The API prefix the SPA calls. Relative, so it follows `baseURL`. */
export const API = '/api/v1';

/**
 * How long a spec is allowed, and it is generous on purpose.
 *
 * The 60s in `playwright.config.ts` assumes a warm app. These specs run against a
 * hosted deployment, and Render spins the service down when it is idle: the
 * conflict spec took **45.8s** on one run and **8.9s** on the next, with the audit
 * log showing the whole lifecycle still took five seconds. The other forty were
 * the instance waking up.
 *
 * A timeout that a cold start can trip is a timeout that reports "flaky" instead
 * of what broke, so both numbers are raised rather than the test being made to
 * retry — a retry would hide the same cold start behind a green tick.
 */
export const E2E_TIMEOUT = 120_000;

/**
 * Why this suite cannot run, or `null` when it can.
 *
 * Returning a reason rather than throwing is what lets every spec skip cleanly
 * and exit 0. An E2E job that fails because a secret is unset teaches people to
 * ignore red runs, and an ignored red run is worse than no run.
 */
export function skipReason(): string | null {
  const missing: string[] = [];
  if (!BASE_URL) missing.push('E2E_BASE_URL');
  if (!E2E_EMAIL) missing.push('E2E_EMAIL');
  if (!E2E_PASSWORD) missing.push('E2E_PASSWORD');
  if (missing.length === 0) return null;
  return `E2E configuration missing (${missing.join(', ')}) — see .github/workflows/e2e.yml`;
}

/**
 * Signs in and waits for the redirect away from `/login`.
 *
 * `LoginPage` renders its error banner instead of navigating when the credentials
 * are wrong, so waiting on the URL is what turns "bad password" into a clear
 * failure here rather than a confusing one three assertions later.
 *
 * ⚠ The label is **"Email"**, not "Email address". It was renamed in the page at
 * some point and this helper kept the old text, so every spec in this suite died
 * on its first line — and because the suite does not run in CI, nothing said so.
 * Found the first time it was actually run (2026-10-24). When a form label moves,
 * grep `e2e/` too.
 */
export async function login(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(E2E_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login' }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
}

/**
 * The second account, on a *different* branch — the cross-branch tests need it.
 *
 * A sale's branch is read from the auth token (`getCallerBranch`), never from the
 * request body, so a cross-branch replay cannot be forged by editing a payload:
 * it takes a genuinely different login. These are a separate secret pair from the
 * primary credentials for that reason, and their absence is a skip, not a failure.
 */
export const E2E_OTHER_EMAIL = process.env.E2E_OTHER_EMAIL ?? '';
export const E2E_OTHER_PASSWORD = process.env.E2E_OTHER_PASSWORD ?? '';

/** Why the cross-branch suite cannot run, or `null` when it can. */
export function otherBranchSkipReason(): string | null {
  const base = skipReason();
  if (base !== null) return base;
  const missing: string[] = [];
  if (!E2E_OTHER_EMAIL) missing.push('E2E_OTHER_EMAIL');
  if (!E2E_OTHER_PASSWORD) missing.push('E2E_OTHER_PASSWORD');
  if (missing.length === 0) return null;
  return `cross-branch E2E configuration missing (${missing.join(', ')}) — needs a second account on another branch`;
}

/** Signs in as the second account. Same wait-on-URL contract as `login`. */
export async function loginOtherBranch(page: Page): Promise<void> {
  await page.goto('/login');
  // Same label as `login()` — "Email", not "Email address". Both copies of this
  // stale selector are why the suite died on its first line for four PRs.
  await page.getByLabel('Email', { exact: true }).fill(E2E_OTHER_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(E2E_OTHER_PASSWORD);
  await page.getByRole('button', { name: 'Login' }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
}

export interface InventoryRow {
  id: string;
  name: string;
  stock: number;
  /** Present on the wire; used when a test rings up a sale by API rather than by hand. */
  price?: number;
}

/**
 * Finds an in-stock product to sell.
 *
 * Discovered from the API rather than hard-coded, because this runs against a
 * real shop database whose inventory nobody here controls. A test that depends on
 * a particular SKU existing is a test that goes red when somebody renames a
 * product, which trains people to ignore it.
 *
 * Returns `null` when nothing is in stock — the caller should skip rather than
 * fail, since an empty catalog is a data condition, not a defect.
 */
export async function findSellableProduct(page: Page): Promise<InventoryRow | null> {
  const response = await page.request.get(`${API}/inventory?limit=50`);
  if (!response.ok()) {
    throw new Error(`could not list inventory: HTTP ${response.status()}`);
  }

  const body = (await response.json()) as unknown;

  /*
   * The list endpoints wrap TWICE, and that is not a typo:
   * `sendSuccess` puts a `{ data }` envelope around a `PaginatedResponse`, which
   * is itself `{ data, total, page, limit }`. So `/inventory` answers
   * `{ data: { data: [...] } }`. This helper assumed one layer and blew up on
   * `rows.find is not a function` — the first time it was ever called.
   *
   * Handled as three shapes rather than one, because a bare array is what a
   * future endpoint is most likely to return and this should not care.
   */
  const unwrap = (value: unknown): InventoryRow[] => {
    if (Array.isArray(value)) return value as InventoryRow[];
    const inner = (value as { data?: unknown } | null)?.data;
    return Array.isArray(inner) ? (inner as InventoryRow[]) : [];
  };
  const once = unwrap(body);
  const rows = once.length > 0 ? once : unwrap((body as { data?: unknown } | null)?.data);

  return rows.find((row) => Number(row.stock) > 0) ?? null;
}
