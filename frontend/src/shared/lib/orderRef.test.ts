import { describe, expect, it } from 'vitest';

import { formatOrderRef } from './orderRef';

describe('shared/lib/orderRef', () => {
  it('shortens a UUID to a readable reference', () => {
    expect(formatOrderRef('c4ae611d-0000-0000-0000-000027459815')).toBe('#27459815');
  });

  /**
   * Seeded and legacy ids are already readable. Truncating `ORD-0001` to its
   * last eight characters would keep the digits and throw away the only part
   * that says what kind of thing it is.
   */
  it('leaves a short legacy id whole', () => {
    expect(formatOrderRef('ORD-0001')).toBe('#ORD-0001');
  });

  /**
   * Documents a quirk rather than a goal.
   *
   * The rename runs BEFORE the truncation, so on a long id the `PS-` prefix it
   * just wrote is itself cut off — `ORD-0001-and-more` becomes `#and-more`, with
   * no `PS-` surviving. The rename only shows when the id is short enough for
   * `slice(-8)` to keep its start, which almost never happens.
   *
   * Preserved deliberately: this is what the Orders table has always displayed,
   * and "tidying" it here would silently change every order reference in the app
   * while looking like a refactor. Fixing it is a display decision, not a bug
   * fix, and belongs in its own change.
   */
  it('applies the rename before truncating, so the prefix rarely survives', () => {
    expect(formatOrderRef('ORD-0001-and-more')).toBe('#and-more');
  });

  /**
   * The rule is shared because two surfaces show it. If they disagreed, the
   * same order would carry two different names in the same app — the Orders
   * table would say one thing and the audit log another.
   */
  it('is deterministic, so no surface can drift from another', () => {
    const id = '8f05201f-1111-2222-3333-444455556666';
    expect(formatOrderRef(id)).toBe(formatOrderRef(id));
  });
});
