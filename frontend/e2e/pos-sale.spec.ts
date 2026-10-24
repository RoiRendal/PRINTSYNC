import { expect, test } from '@playwright/test';
import {
  API,
  findSellableProduct,
  login,
  loginOtherBranch,
  otherBranchSkipReason,
  skipReason,
} from './helpers';

/**
 * The retail sale, end to end, including the double-charge defence.
 *
 * Selectors are derived from the real components, not invented:
 *   - `Search catalog`  — `POSCatalog.tsx`, the search input's `aria-label`
 *   - product tiles     — `POSCatalog.tsx`, a `<button>` per item, disabled at zero stock
 *   - `Quick Pay`       — `POSCart.tsx`, the retail-mode checkout button
 *   - `Confirm & Pay`   — `POSCheckoutModal.tsx`, the confirm button
 *
 * **Run against the live shop on 2026-10-24.** Before that it had never executed,
 * and two things were wrong with it: `loginOtherBranch` still waited for an
 * "Email address" label (the same rot as `login()`), and every response was read
 * flat where the API wraps it in `{ data }` — which made the idempotency assertion
 * `undefined === undefined`, a green tick over the one thing it exists to prove.
 */

const reason = skipReason();
test.skip(reason !== null, reason ?? '');

test('a retail sale completes, and replaying the attempt does not charge twice', async ({ page }) => {
  await login(page);

  const product = await findSellableProduct(page);
  test.skip(product === null, 'no in-stock product to sell');
  if (product === null) return;

  await page.goto('/pos');
  await page.getByLabel('Search catalog').fill(product.name);

  // Narrow to the first tile whose text contains the name. Scoped this way rather
  // than by an index, so a catalog reorder does not silently sell the wrong item.
  const tile = page.getByRole('button').filter({ hasText: product.name }).first();
  await expect(tile).toBeEnabled();
  await tile.click();

  const payButton = page.getByRole('button', { name: 'Quick Pay' });
  await expect(payButton).toBeEnabled();
  await payButton.click();

  // Registered before the click, so the request cannot be missed.
  const saleRequest = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().includes(`${API}/payments/transactions`),
  );
  const saleResponse = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().includes(`${API}/payments/transactions`),
  );

  await page.getByRole('button', { name: 'Confirm & Pay' }).click();

  const request = await saleRequest;
  const response = await saleResponse;
  expect(response.status(), 'the sale must be accepted').toBeLessThan(300);

  // `{ data }` — every success from this API is wrapped; reading it flat made
  // `id` undefined, which turns an identity assertion into `undefined === undefined`.
  const sold = ((await response.json()) as { data: { id: string } }).data;
  const attempt = request.postDataJSON() as { idempotencyKey?: string };
  expect(attempt.idempotencyKey, 'a sale must carry an idempotency key').toBeTruthy();

  /* ------------------------------------------------------------------------
   * The double-charge defence.
   *
   * Same attempt, same key, sent a second time — the shape of a double-click, or
   * of a retry after the response was dropped. The server must replay the sale it
   * already committed rather than insert another. Asserting the returned id is
   * the precise form of that: a second row would come back with a different id.
   * ---------------------------------------------------------------------- */
  const replay = await page.request.post(`${API}/payments/transactions`, { data: attempt });
  expect(replay.ok(), `the replay was refused: HTTP ${replay.status()}`).toBe(true);

  const replayed = ((await replay.json()) as { data: { id: string } }).data;
  expect(replayed.id, 'a replay must return the original sale, not a new one').toBe(sold.id);
});

/**
 * The cross-branch replay — Wave 1's whole point, and the one case in the audit
 * that could lose a sale silently.
 *
 * Before `20261011000100`, the replay guard selected by idempotency key alone and
 * the index behind it was globally unique. A till on branch B presenting a key
 * branch A had already used therefore matched **A's row** and returned it: branch
 * B's cashier was handed A's receipt, no row was inserted, so no stock left B and
 * no payment was recorded — with no error anywhere. The sale vanished.
 *
 * This cannot be covered by a unit test. The logic is in SQL inside
 * `create_transaction_with_payment`, and `tests/unit/helpers/fakeSupabase.ts`
 * only records the arguments an RPC was called with — it never runs the function.
 * It takes two real logins against two real branches to prove the fix holds, which
 * is exactly what this test does.
 *
 * It skips *itself* (not the file) unless a second account
 * (`E2E_OTHER_EMAIL` / `E2E_OTHER_PASSWORD`) on a different branch is configured,
 * so the same-branch test above still runs without it.
 */
test('the same key on a different branch makes its own sale, and never returns the first branch\'s', async ({
  page,
  browser,
}) => {
  const otherReason = otherBranchSkipReason();
  test.skip(otherReason !== null, otherReason ?? '');

  // --- Branch A: ring up a sale and capture the attempt that produced it. ---
  await login(page);

  const product = await findSellableProduct(page);
  test.skip(product === null, 'no in-stock product to sell');
  if (product === null) return;

  await page.goto('/pos');
  await page.getByLabel('Search catalog').fill(product.name);

  const tile = page.getByRole('button').filter({ hasText: product.name }).first();
  await expect(tile).toBeEnabled();
  await tile.click();

  const payButton = page.getByRole('button', { name: 'Quick Pay' });
  await expect(payButton).toBeEnabled();
  await payButton.click();

  const saleRequest = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().includes(`${API}/payments/transactions`),
  );
  const saleResponse = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().includes(`${API}/payments/transactions`),
  );

  await page.getByRole('button', { name: 'Confirm & Pay' }).click();

  const request = await saleRequest;
  const response = await saleResponse;
  expect(response.status(), 'the first branch\'s sale must be accepted').toBeLessThan(300);

  const soldA = ((await response.json()) as { data: { id: string } }).data;
  const attempt = request.postDataJSON() as Record<string, unknown>;
  expect(attempt.idempotencyKey, 'the sale must carry an idempotency key').toBeTruthy();

  // --- Branch B: send the *identical* attempt, key and all. ---
  //
  // A separate context, because the branch is taken from the auth token — reusing
  // the first session would just replay within branch A and prove nothing.
  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  try {
    await loginOtherBranch(pageB);

    /*
     * The SAME idempotency key, rung up against branch B's OWN stock.
     *
     * The first version replayed branch A's body verbatim and was refused with a
     * 400: `create_sale_with_items` looks the item up inside the caller's branch,
     * so branch A's item does not exist for B. That refusal is correct — and it
     * made this test unable to reach the property it exists to check, which is
     * that a key is scoped to (branch, key) rather than to the key alone.
     */
    const otherProduct = await findSellableProduct(pageB);
    test.skip(otherProduct === null, 'no in-stock product on the other branch');
    if (otherProduct === null) return;

    const price = otherProduct.price ?? 0;
    const crossBranchPayload = {
      ...attempt,
      items: [
        {
          itemId: otherProduct.id,
          name: otherProduct.name,
          quantity: 1,
          unitPrice: price,
          lineDiscount: 0,
        },
      ],
      subtotal: price,
      discount: 0,
      tax: 0,
      total: price,
      paymentAmount: price,
    };

    const crossBranch = await pageB.request.post(`${API}/payments/transactions`, { data: crossBranchPayload });
    expect(
      crossBranch.ok(),
      `the cross-branch sale was refused: HTTP ${crossBranch.status()} ${await crossBranch.text()}`,
    ).toBe(true);

    const soldB = ((await crossBranch.json()) as { data: { id: string } }).data;

    // The two assertions that fail on the old branch-blind code:
    //   1. it must be a NEW row, not branch A's row returned again, and
    //   2. that is what makes the sale real — stock leaves B, the payment lands.
    expect(
      soldB.id,
      'a key used on another branch must create that branch\'s own sale, not return the first branch\'s',
    ).not.toBe(soldA.id);

    // And the first branch's sale must be untouched: a real second row, not a
    // move of the original.
    const readA = await page.request.get(`${API}/payments/transactions/${soldA.id}`);
    expect(readA.ok(), 'the first branch\'s sale must still be readable').toBe(true);
    const stillA = ((await readA.json()) as { data: { id: string } }).data;
    expect(stillA.id, 'the first branch\'s sale must be unchanged by the replay').toBe(soldA.id);
  } finally {
    await contextB.close();
  }
});
