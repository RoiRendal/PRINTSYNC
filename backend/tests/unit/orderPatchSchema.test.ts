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
    /*
     * Nor a line-level printing charge. The same `.partial()` rule applies one
     * level down: a `.default(0)` on the line schema would put `printingCost: 0`
     * on every line of a status-only move, and the RPC would derive the order's
     * figure from lines that all claim to be free.
     */
    assert.equal(parsed.data.lineItems, undefined);
  });

  it('keeps a line-level printing charge absent until it is sent', () => {
    const parsed = updateSchema.safeParse({
      lineItems: [{ name: 'Jersey', quantity: 1, printType: 'dtf' }],
      expectedUpdatedAt: VERSION,
    });
    assert.equal(parsed.success, true);
    if (!parsed.success) return;

    assert.deepEqual(parsed.data.lineItems, [
      // `lineDiscount: 0` and `unitPrice: 0` are the line schema's own documented
      // defaults — the service's fields are required, so a caller that predates
      // them still type-checks. `printingCost` is deliberately NOT in that family:
      // a fabricated charge would be money the order never agreed to.
      { name: 'Jersey', quantity: 1, printType: 'dtf', lineDiscount: 0, unitPrice: 0 },
    ]);

    const charged = updateSchema.safeParse({
      lineItems: [{ name: 'Jersey', quantity: 1, printingCost: 350 }],
      expectedUpdatedAt: VERSION,
    });
    assert.equal(charged.success, true);
    if (!charged.success) return;
    assert.equal(charged.data.lineItems?.[0]?.printingCost, 350);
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
    //
    // `dueDate` is deliberately NOT one of them: it became required on create on
    // 2026-10-23 (see `orderCreateSchema.test.ts`), so it is supplied here.
    const parsed = orderSchema.safeParse({
      customer: 'Acme Print Co',
      lineItems: [{ name: 'Banner', quantity: 1 }],
      amount: 500,
      dueDate: '2026-12-31',
    });
    assert.equal(parsed.success, true);
    if (!parsed.success) return;

    assert.equal(parsed.data.status, undefined);
    assert.equal(parsed.data.notes, undefined);
    assert.equal(parsed.data.isCustom, undefined);
  });

  it('accepts the two printing processes and refuses a third', () => {
    const withProcess = orderSchema.safeParse({
      customer: 'Acme Print Co',
      lineItems: [
        { name: 'Jersey', quantity: 1, printType: 'sublimation' },
        { name: 'Shirt', quantity: 1, printType: 'dtf' },
      ],
      amount: 500,
      dueDate: '2026-12-31',
    });
    assert.equal(withProcess.success, true);

    // The list is the one `printTypes.ts` owns, which is proven equal to the
    // contract's `PrintType` union by the type-check. A process the shop does not
    // offer is a 400 here rather than a constraint violation inside the RPC.
    const unknown = orderSchema.safeParse({
      customer: 'Acme Print Co',
      lineItems: [{ name: 'Jersey', quantity: 1, printType: 'screen-print' }],
      amount: 500,
      dueDate: '2026-12-31',
    });
    assert.equal(unknown.success, false);
  });

  it('takes the printing charge on the LINE and ignores one on the order', () => {
    const base = {
      customer: 'Acme Print Co',
      lineItems: [{ name: 'Banner', quantity: 1 }],
      amount: 500,
      dueDate: '2026-12-31',
    };

    // Per line, and the column the RPC reads it from.
    assert.equal(orderSchema.safeParse({ ...base, lineItems: [{ name: 'Banner', quantity: 1, printingCost: 350 }] }).success, true);
    // A charge is money, so a negative figure is refused before it can reach the
    // column's own check.
    assert.equal(orderSchema.safeParse({ ...base, lineItems: [{ name: 'Banner', quantity: 1, printingCost: -1 }] }).success, false);

    /*
     * The order-level field no longer exists — 20261018000300 derives it from
     * the lines. A caller still sending the old field is not refused: Zod strips
     * the unknown key and the lines remain the authority, which is the outcome
     * we want from a till running a build one deploy behind.
     */
    const legacy = orderSchema.safeParse({ ...base, printingCost: 350 });
    assert.equal(legacy.success, true);
    if (!legacy.success) return;
    assert.equal('printingCost' in legacy.data, false);
  });
});
