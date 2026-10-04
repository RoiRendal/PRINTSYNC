import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { orderSchema, updateSchema } from '../../src/routes/orders.routes.js';

/*
 * The wire contract of `PATCH /orders/:id`.
 *
 * ⚠ **This file exists because a service-level test CANNOT catch the bug it guards.**
 * `orders.service.test.ts` calls `updateOrder` directly, so it never sees what the
 * route's Zod schema hands over. `.partial()` does not strip a nested `.default()`,
 * so `orderSchema` used to fabricate `notes: ''` and `isCustom: false` for an absent
 * key. Two things followed, and BOTH were live:
 *
 *   1. every phase move wiped the order's production notes and forced `is_custom`
 *      to false — the board's arrows send `{ status }` alone, and the service writes
 *      every key it is handed;
 *   2. the order phase gate read those fabricated keys as a content edit, so it
 *      refused the phase arrows it exists to leave alone.
 *
 * The second was found only by probing the running API. The first had been shipping.
 */
describe('orders PATCH schema', () => {
  const VERSION = '2026-09-15T08:30:00.000Z';

  it('hands the service ONLY the keys the caller actually sent', () => {
    const parsed = updateSchema.safeParse({ status: 'Ready for Pickup', expectedUpdatedAt: VERSION });
    assert.equal(parsed.success, true);
    if (!parsed.success) return;

    const { expectedUpdatedAt: _version, ...updates } = parsed.data;
    assert.deepEqual(Object.keys(updates), ['status']);
  });

  it('does not invent `notes` or `isCustom` for a status-only move', () => {
    const parsed = updateSchema.safeParse({ status: 'Delivered', expectedUpdatedAt: VERSION });
    assert.equal(parsed.success, true);
    if (!parsed.success) return;

    // A fabricated `''` is not `undefined`, so the service would write it — which is
    // exactly how a phase move used to erase the production notes.
    assert.equal(parsed.data.notes, undefined);
    assert.equal(parsed.data.isCustom, undefined);
  });

  it('carries a content edit through unchanged', () => {
    const parsed = updateSchema.safeParse({ notes: 'Rush', expectedUpdatedAt: VERSION });
    assert.equal(parsed.success, true);
    if (!parsed.success) return;

    const { expectedUpdatedAt: _version, ...updates } = parsed.data;
    assert.deepEqual(Object.keys(updates), ['notes']);
    assert.equal(updates.notes, 'Rush');
  });

  it('still requires the version token', () => {
    assert.equal(updateSchema.safeParse({ status: 'Delivered' }).success, false);
  });

  it('leaves the CREATE body permissive about the fields the service defaults', () => {
    // `orderSchema` is the create body as well, so these three have to stay
    // OMITTABLE — the service supplies the defaults itself. `.optional()` keeps that
    // true while stopping `.partial()` from fabricating values for the PATCH.
    const parsed = orderSchema.safeParse({
      customer: 'Acme Print Co',
      lineItems: [{ name: 'Banner', quantity: 1 }],
      amount: 500,
    });
    assert.equal(parsed.success, true);
    if (!parsed.success) return;

    assert.equal(parsed.data.status, undefined);
    assert.equal(parsed.data.notes, undefined);
    assert.equal(parsed.data.isCustom, undefined);
  });
});
