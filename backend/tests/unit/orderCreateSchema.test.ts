import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { orderSchema, updateSchema } from '../../src/routes/orders.routes.js';

/*
 * The wire contract of `POST /orders`: **a custom order must name its promise date.**
 *
 * As of 2026-10-23 the Boss's rule is that a due date is required. It is not a
 * cosmetic requirement — the Orders table's Due Date column, its overdue red and
 * the calendar view that plots jobs by promise date all read the field, so an
 * order without one is a job the shop cannot see coming. Three of the 99 orders
 * written before the rule carry no date, which is exactly the population it
 * exists to stop growing.
 *
 * The rule lives in the schema rather than in the service for the same reason the
 * PATCH schema does (see `orderPatchSchema.test.ts`): the route is the boundary,
 * and a service-level test can never prove what the boundary accepts.
 */
describe('orders POST schema — the due date is required', () => {
  /** The smallest body the till actually sends, minus the date. */
  const body = (overrides: Record<string, unknown> = {}) => ({
    customer: 'Pinoy Builders Cooperative',
    lineItems: [{ name: 'Banner', quantity: 1, unitPrice: 100 }],
    amount: 100,
    isCustom: true,
    ...overrides,
  });

  it('refuses an order with no due date', () => {
    assert.equal(orderSchema.safeParse(body()).success, false);
  });

  it('refuses an empty string, not just a missing key', () => {
    // The till's old failure mode: an empty date input yields `''`, which is not
    // `nullish` — so it would have survived every `??` fallback on its way to a
    // column that cannot cast it.
    assert.equal(orderSchema.safeParse(body({ dueDate: '' })).success, false);
  });

  it('refuses a date the calendar does not have', () => {
    // `new Date('2026-02-31')` rolls forward to 3 March. The schema must not.
    assert.equal(orderSchema.safeParse(body({ dueDate: '2026-02-31' })).success, false);
  });

  it('accepts a real date and hands it through untouched', () => {
    const parsed = orderSchema.safeParse(body({ dueDate: '2026-10-30' }));
    assert.equal(parsed.success, true);
    if (!parsed.success) return;
    assert.equal(parsed.data.dueDate, '2026-10-30');
  });

  /*
   * The rule is about CREATING an order, and this is the half that would be easy
   * to get wrong. `updateSchema` is `.partial()`, so a PATCH may still omit the
   * date — which is what keeps a job written before the rule on the board: its
   * phase can still be advanced. The till refuses to save one without a date, so
   * the backlog drains as orders are touched, without a migration and without
   * freezing records that could never have complied.
   */
  it('still lets a PATCH move a phase without touching the date', () => {
    const parsed = updateSchema.safeParse({
      status: 'Ready for Pickup',
      expectedUpdatedAt: '2026-09-15T08:30:00.000Z',
    });
    assert.equal(parsed.success, true);
    if (!parsed.success) return;

    const { expectedUpdatedAt: _version, ...updates } = parsed.data;
    assert.deepEqual(Object.keys(updates), ['status']);
  });
});
