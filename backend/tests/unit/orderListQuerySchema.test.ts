import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { listOrdersQuerySchema } from '../../src/routes/orders.routes.js';

/**
 * The board's query string, as a wire contract.
 *
 * The filters themselves are applied in `orders.service.ts` and asserted there.
 * What this file guards is the layer above: which tokens are legal, and which
 * combinations are refused instead of silently resolved. Both matter because the
 * Workspace's tiles link through these parameters — a filter that is accepted and
 * then ignored would leave a page looking like it worked.
 */
describe('listOrdersQuerySchema', () => {
  it('accepts each of the three dashboard filters on its own', () => {
    for (const query of [{ due: 'today' }, { overdue: 'true' }, { open: 'true' }]) {
      assert.equal(listOrdersQuerySchema.safeParse(query).success, true, JSON.stringify(query));
    }
  });

  it('takes only the literal tokens — a near-miss is a 400, not a silent no-op', () => {
    assert.equal(listOrdersQuerySchema.safeParse({ due: 'yesterday' }).success, false);
    assert.equal(listOrdersQuerySchema.safeParse({ due: '2026-10-24' }).success, false);
    assert.equal(listOrdersQuerySchema.safeParse({ overdue: 'false' }).success, false);
    assert.equal(listOrdersQuerySchema.safeParse({ overdue: '1' }).success, false);
    assert.equal(listOrdersQuerySchema.safeParse({ open: 'yes' }).success, false);
  });

  it('refuses a board filter on the archive', () => {
    // The archive holds finished jobs; "due today" and "still open" are not
    // properties of one. Refused rather than dropped, because a filter that stops
    // filtering without saying so is worse than a 400.
    for (const extra of [{ due: 'today' }, { overdue: 'true' }, { open: 'true' }, { unpaid: 'true' }]) {
      assert.equal(
        listOrdersQuerySchema.safeParse({ archived: 'true', ...extra }).success,
        false,
        JSON.stringify(extra),
      );
    }
  });

  it('refuses due-today together with overdue', () => {
    assert.equal(listOrdersQuerySchema.safeParse({ due: 'today', overdue: 'true' }).success, false);
  });

  it('leaves every filter absent when the query is bare', () => {
    const parsed = listOrdersQuerySchema.safeParse({});
    assert.equal(parsed.success, true);
    assert.equal(parsed.success && parsed.data.due, undefined);
    assert.equal(parsed.success && parsed.data.overdue, undefined);
    assert.equal(parsed.success && parsed.data.open, undefined);
  });
});
