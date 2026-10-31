import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { usePOSCart } from './usePOSCart';
import { makeInventoryItem, makeOrder } from '../../../test/fixtures';

/**
 * Characterisation tests for the basket.
 *
 * These pin what `POSPage` already did before the move — including two quirks
 * that are worth stating out loud because they look like bugs and are not being
 * changed here:
 *
 *   - Hydrating a legacy order (one with no `lineItems`) gives **every** line the
 *     order's total quantity, not an even split.
 *   - "Reset" on the cart panel leaves an order being edited alone, while
 *     switching the till between Retail and Custom drops it.
 *
 * If one of these fails after the extraction, the extraction moved something.
 */

const PAPER = makeInventoryItem({ id: 'item-1', name: 'Glossy Paper A4', stock: 3, price: 100 });
const STAPLER = makeInventoryItem({ id: 'item-2', name: 'Stapler', stock: 50, price: 25 });
const CATALOGUE = [PAPER, STAPLER];

function renderCart(vatRate = 12) {
  return renderHook(() => usePOSCart({ inventory: CATALOGUE, vatRate }));
}

describe('usePOSCart', () => {
  it('starts empty, at the shop VAT rate, with no order attached', () => {
    const { result } = renderCart(12);

    expect(result.current.cart).toEqual([]);
    expect(result.current.vatRatePercent).toBe(12);
    expect(result.current.cartDiscount).toBe(0);
    expect(result.current.editingOrderId).toBeNull();
    expect(result.current.editingOrderVersion).toBeNull();
  });

  it('follows the shop VAT rate when it changes', () => {
    const { result, rerender } = renderHook(({ vatRate }) => usePOSCart({ inventory: CATALOGUE, vatRate }), {
      initialProps: { vatRate: 12 },
    });

    rerender({ vatRate: 5 });

    expect(result.current.vatRatePercent).toBe(5);
  });

  describe('addToCart', () => {
    it('adds a line of one, marked retail', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));

      expect(result.current.cart).toHaveLength(1);
      expect(result.current.cart[0]).toMatchObject({ id: 'item-1', qty: 1, isCustom: false });
    });

    it('marks the line custom when the till is in Custom mode', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'custom'));

      expect(result.current.cart[0]?.isCustom).toBe(true);
    });

    it('refuses a product with no stock', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(makeInventoryItem({ id: 'item-9', stock: 0 }), 'retail'));

      expect(result.current.cart).toEqual([]);
    });

    it('merges a second retail scan into the existing line', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.addToCart(PAPER, 'retail'));

      expect(result.current.cart).toHaveLength(1);
      expect(result.current.cart[0]?.qty).toBe(2);
    });

    it('will not take a retail line past what is on the shelf', () => {
      const { result } = renderCart();

      for (let i = 0; i < 5; i += 1) {
        act(() => result.current.addToCart(PAPER, 'retail'));
      }

      expect(result.current.cart[0]?.qty).toBe(3);
    });

    it('does not merge into a custom line for the same product', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'custom'));
      act(() => result.current.addToCart(PAPER, 'retail'));

      expect(result.current.cart).toHaveLength(2);
      expect(result.current.cart.map((item) => item.isCustom)).toEqual([true, false]);
    });

    it('always appends a new line in Custom mode', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'custom'));
      act(() => result.current.addToCart(PAPER, 'custom'));

      expect(result.current.cart).toHaveLength(2);
      expect(result.current.cart.every((item) => item.qty === 1)).toBe(true);
    });
  });

  describe('updateQty', () => {
    it('steps a line up', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.updateQty(0, 1));

      expect(result.current.cart[0]?.qty).toBe(2);
    });

    it('clamps to the stock on the shelf', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.updateQty(0, 10));

      expect(result.current.cart[0]?.qty).toBe(3);
    });

    it('never goes below one', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.updateQty(0, 1));
      act(() => result.current.updateQty(0, -5));

      expect(result.current.cart[0]?.qty).toBe(1);
    });

    it('removes the line when stepping down from one', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.updateQty(0, -1));

      expect(result.current.cart).toEqual([]);
    });

    it('leaves a line alone when the catalogue has no price for it', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(makeInventoryItem({ id: 'ghost', stock: 9 }), 'retail'));
      act(() => result.current.updateQty(0, 1));

      expect(result.current.cart[0]?.qty).toBe(1);
    });

    it('ignores an index that is not in the basket', () => {
      const { result } = renderCart();

      act(() => result.current.updateQty(4, 1));

      expect(result.current.cart).toEqual([]);
    });
  });

  /*
   * The exact-value twin of `updateQty`, added because the delta path could only
   * step: a fifty-unit line was fifty clicks and there was no way to say "fifty".
   * These pin that it clamps to the SAME bounds as the delta path, so the two
   * entry points cannot disagree about what a legal line looks like.
   */
  describe('setQty', () => {
    it('reaches an exact quantity in one call', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.setQty(0, 3));

      expect(result.current.cart[0]?.qty).toBe(3);
    });

    it('clamps to the stock on the shelf', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.setQty(0, 99));

      expect(result.current.cart[0]?.qty).toBe(3);
    });

    it('never goes below one', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.updateQty(0, 1));
      act(() => result.current.setQty(0, 0));

      expect(result.current.cart[0]?.qty).toBe(1);
    });

    it('keeps the line when the typed value is zero', () => {
      // Deliberately unlike `updateQty`, which removes the line at one step
      // below it. A typed zero is far likelier to be a slip than an intention,
      // so it floors at one instead of deleting what the cashier was editing.
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.setQty(0, 0));

      expect(result.current.cart).toHaveLength(1);
      expect(result.current.cart[0]?.qty).toBe(1);
    });

    it('drops a fractional figure rather than storing it', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.setQty(0, 2.7));

      expect(result.current.cart[0]?.qty).toBe(2);
    });

    it('re-clamps the line discount against the new quantity', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.updateQty(0, 2));
      act(() => result.current.setLineDiscount(0, 300));
      expect(result.current.cart[0]?.lineDiscount).toBe(300);

      act(() => result.current.setQty(0, 1));

      // ₱300 was legal at three units (₱900) and is not at one (₱100).
      expect(result.current.cart[0]?.lineDiscount).toBe(100);
    });

    it('leaves the cart untouched when the value does not move', () => {
      // Identity is preserved here, unlike the delta path, which rebuilds the
      // array unconditionally. Nothing needs a re-render for a no-op.
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      const before = result.current.cart;

      act(() => result.current.setQty(0, 1));

      expect(result.current.cart).toBe(before);
    });

    it('leaves a line alone when the catalogue no longer holds it', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(makeInventoryItem({ id: 'ghost', stock: 9 }), 'retail'));
      act(() => result.current.setQty(0, 5));

      expect(result.current.cart[0]?.qty).toBe(1);
    });

    it('ignores an index that is not in the basket', () => {
      const { result } = renderCart();

      act(() => result.current.setQty(4, 2));

      expect(result.current.cart).toEqual([]);
    });
  });

  it('removes a line by index', () => {
    const { result } = renderCart();

    act(() => result.current.addToCart(PAPER, 'retail'));
    act(() => result.current.addToCart(STAPLER, 'retail'));
    act(() => result.current.removeFromCart(0));

    expect(result.current.cart.map((item) => item.id)).toEqual(['item-2']);
  });

  describe('the discount ceiling', () => {
    it('leaves a discount typed above the subtotal alone until the basket moves', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.setCartDiscount(500));

      // The ceiling is re-applied when the *cart* changes, not when the discount
      // is typed — the figure shown to the cashier is clamped by `useCartTotals`
      // at render time, so an over-large number never reaches a total.
      expect(result.current.cartDiscount).toBe(500);

      act(() => result.current.addToCart(STAPLER, 'retail'));

      expect(result.current.cartDiscount).toBe(125);
    });

    it('clamps again when the basket shrinks under an existing discount', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.setCartDiscount(150));
      expect(result.current.cartDiscount).toBe(150);

      act(() => result.current.updateQty(0, -1));

      expect(result.current.cartDiscount).toBe(100);
    });
  });

  describe('setLinePrintingCost', () => {
    it('types a charge onto ONE line without touching the others', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'custom'));
      act(() => result.current.addToCart(STAPLER, 'custom'));
      act(() => result.current.setLinePrintingCost(1, 150));

      expect(result.current.cart.map((item) => item.printingCost)).toEqual([undefined, 150]);
    });

    it('floors a non-finite entry at zero rather than inverting it', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'custom'));

      /*
       * On a line with no charge, a bogus entry is a NO-OP: 0 is already the
       * floor, and writing a key whose value means nothing is the ghost the
       * other per-line setters exist to avoid.
       */
      act(() => result.current.setLinePrintingCost(0, -350));
      expect('printingCost' in (result.current.cart[0] ?? {})).toBe(false);

      // On a line that CARRIES a charge, the floor takes it off rather than
      // letting a negative figure invert the sale.
      act(() => result.current.setLinePrintingCost(0, 350));
      act(() => result.current.setLinePrintingCost(0, Number.NaN));
      expect(result.current.cart[0]?.printingCost).toBe(0);
    });

    it('lets an explicit zero REPLACE a typed charge — `??`, never `||`', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'custom'));
      act(() => result.current.setLinePrintingCost(0, 350));
      act(() => result.current.setLinePrintingCost(0, 0));

      // Zeroing a charge must land as 0, not keep the old figure: a cashier who
      // mistyped the cost has to be able to take it off again.
      expect(result.current.cart[0]?.printingCost).toBe(0);
    });

    it('leaves the line object alone when the value does not change', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'custom'));
      act(() => result.current.setLinePrintingCost(0, 350));
      const before = result.current.cart[0];

      act(() => result.current.setLinePrintingCost(0, 350));

      // Identity is what keeps a no-op from re-rendering the panel, the same
      // rule the price and discount setters follow.
      expect(result.current.cart[0]).toBe(before);
    });

    /*
     * The charge lives on the LINE, so it leaves with the line. Reset and a mode
     * switch empty the basket, which is where a typed charge would otherwise
     * leak onto the next customer's sale.
     */
    it('is cleared by Reset and by a mode switch, because the line is', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'custom'));
      act(() => result.current.setLinePrintingCost(0, 350));
      act(() => result.current.resetCart());
      expect(result.current.cart).toEqual([]);

      act(() => result.current.addToCart(PAPER, 'custom'));
      act(() => result.current.setLinePrintingCost(0, 350));
      act(() => result.current.resetForModeSwitch());
      expect(result.current.cart).toEqual([]);
    });
  });

  describe('setPrintType', () => {
    it('sets one line’s process without touching the others', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'custom'));
      act(() => result.current.addToCart(STAPLER, 'custom'));
      act(() => result.current.setPrintType(1, 'dtf'));

      expect(result.current.cart.map((item) => item.printType)).toEqual([undefined, 'dtf']);
    });

    it('clears a process back to “no printing”', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'custom'));
      act(() => result.current.setPrintType(0, 'sublimation'));
      act(() => result.current.setPrintType(0, null));

      // Cleared, not set to a falsy placeholder: the wire shape is "absent means
      // not printed", and a key holding `undefined` is a ghost the details pane
      // would have to special-case.
      expect(result.current.cart[0]?.printType).toBeUndefined();
      expect('printType' in (result.current.cart[0] ?? {})).toBe(false);
    });

    it('leaves the line object alone when the value does not change', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'custom'));
      act(() => result.current.setPrintType(0, 'dtf'));
      const before = result.current.cart[0];

      act(() => result.current.setPrintType(0, 'dtf'));

      // Identity is what keeps a no-op from re-rendering the panel, the same
      // rule the price and discount setters follow.
      expect(result.current.cart[0]).toBe(before);
    });
  });

  describe('the design selector', () => {
    it('attaches the chosen design to the line it was opened for', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.addToCart(STAPLER, 'retail'));
      act(() => result.current.openDesignSelector(1));
      expect(result.current.isDesignModalOpen).toBe(true);

      act(() => result.current.selectDesignForItem('design-7'));

      expect(result.current.cart.map((item) => item.designId)).toEqual([undefined, 'design-7']);
      expect(result.current.isDesignModalOpen).toBe(false);
    });

    it('does nothing when it was never opened', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.selectDesignForItem('design-7'));

      expect(result.current.cart[0]?.designId).toBeUndefined();
    });

    it('closes without touching the basket when dismissed', () => {
      const { result } = renderCart();

      act(() => result.current.addToCart(PAPER, 'retail'));
      act(() => result.current.openDesignSelector(0));
      act(() => result.current.closeDesignSelector());

      expect(result.current.isDesignModalOpen).toBe(false);
      expect(result.current.cart[0]?.designId).toBeUndefined();
    });
  });

  describe('hydrateFromOrder', () => {
    it('loads the order lines, customer and version', () => {
      const { result } = renderCart();
      const order = makeOrder({
        id: 'order-42',
        updatedAt: '2026-09-20T11:22:33.444Z',
        customer: 'Grace Hopper',
        customerId: 'cust-9',
        notes: 'Two colours',
        lineItems: [
          { itemId: 'item-1', name: 'Glossy Paper A4', quantity: 3, designId: 'design-1', unitPrice: 0, lineDiscount: 0 },
          { itemId: 'item-2', name: 'Stapler', quantity: 1, unitPrice: 0, lineDiscount: 0 },
        ],
      });

      act(() => result.current.hydrateFromOrder(order, CATALOGUE));

      expect(result.current.customerName).toBe('Grace Hopper');
      expect(result.current.customerId).toBe('cust-9');
      expect(result.current.orderNotes).toBe('Two colours');
      expect(result.current.editingOrderId).toBe('order-42');
      // The version is the order's, taken at hydration — never a later re-read.
      expect(result.current.editingOrderVersion).toBe('2026-09-20T11:22:33.444Z');
      expect(result.current.cart).toMatchObject([
        { id: 'item-1', qty: 3, isCustom: true, designId: 'design-1', notes: 'Two colours' },
        { id: 'item-2', qty: 1, isCustom: true },
      ]);
    });

    it('restores each line’s printing charge and process', () => {
      const { result } = renderCart();
      const order = makeOrder({
        amount: 850,
        lineItems: [
          { itemId: 'item-1', name: 'Glossy Paper A4', quantity: 1, unitPrice: 500, lineDiscount: 0, printType: 'sublimation', printingCost: 350 },
          { itemId: 'item-2', name: 'Stapler', quantity: 1, unitPrice: 0, lineDiscount: 0 },
        ],
      });

      act(() => result.current.hydrateFromOrder(order, CATALOGUE));

      /*
       * Without the charge, reopening a job would show a total missing it — and
       * the next save would write that smaller total back over the order. The
       * process has the same failure mode: the shop floor would read a ticket
       * that no longer names the machine.
       */
      expect(result.current.cart.map((item) => item.printingCost)).toEqual([350, 0]);
      expect(result.current.cart.map((item) => item.printType)).toEqual(['sublimation', undefined]);
    });

    it('falls back to the item list for an order with no line items', () => {
      const { result } = renderCart();
      const order = makeOrder({
        item: 'Glossy Paper A4, Stapler',
        quantity: 4,
        lineItems: undefined,
        updatedAt: '2026-09-20T00:00:00.000Z',
      });

      act(() => result.current.hydrateFromOrder(order, CATALOGUE));

      // Every legacy line carries the order's total quantity — not an even split.
      expect(result.current.cart.map((item) => [item.id, item.qty])).toEqual([
        ['item-1', 4],
        ['item-2', 4],
      ]);
    });

    it('drops lines the catalogue no longer carries', () => {
      const { result } = renderCart();
      const order = makeOrder({
        item: 'Glossy Paper A4, Discontinued Ink',
        lineItems: undefined,
      });

      act(() => result.current.hydrateFromOrder(order, CATALOGUE));

      expect(result.current.cart.map((item) => item.id)).toEqual(['item-1']);
    });

    it('matches a line by name when it carries no item id', () => {
      const { result } = renderCart();
      const order = makeOrder({
        lineItems: [{ name: 'glossy paper a4', quantity: 2, unitPrice: 0, lineDiscount: 0 }],
      });

      act(() => result.current.hydrateFromOrder(order, CATALOGUE));

      expect(result.current.cart).toMatchObject([{ id: 'item-1', qty: 2 }]);
    });

    /*
     * The rate and the discount the job was rung up with.
     *
     * Without them the cart re-prices the order the moment it opens: the rate
     * falls back to the shop's default and the discount to nothing, so an 8% job
     * given ₱100 off reopened at 12% and full price — and saving wrote that
     * total over the order.
     */
    it('restores the VAT rate and the whole-cart discount the job was rung up with', () => {
      const { result } = renderCart(12);
      const order = makeOrder({ vatRate: 8, cartDiscount: 100 });

      act(() => result.current.hydrateFromOrder(order, CATALOGUE));

      expect(result.current.vatRatePercent).toBe(8);
      expect(result.current.cartDiscount).toBe(100);
    });

    it('falls back to the shop’s own rate only when the order records none', () => {
      const { result } = renderCart(12);
      // A pre-column order: written before the till recorded either figure.
      const order = makeOrder({ vatRate: undefined, cartDiscount: undefined });

      act(() => result.current.hydrateFromOrder(order, CATALOGUE));

      expect(result.current.vatRatePercent).toBe(12);
      expect(result.current.cartDiscount).toBe(0);
    });

    it('keeps a recorded 0% rate — VAT switched off is a rate, not a missing one', () => {
      const { result } = renderCart(12);
      const order = makeOrder({ vatRate: 0 });

      act(() => result.current.hydrateFromOrder(order, CATALOGUE));

      // `??` and not `||`: a falsy-but-real 0 must survive, or a job rung up
      // with VAT off would reopen taxed at the shop's default.
      expect(result.current.vatRatePercent).toBe(0);
    });
  });

  describe('the three ways the basket is emptied', () => {
    it('a mode switch drops the order being edited', () => {
      const { result } = renderCart();
      const order = makeOrder();

      act(() => result.current.hydrateFromOrder(order, CATALOGUE));
      act(() => result.current.setVatRatePercent(3));
      act(() => result.current.resetForModeSwitch());

      expect(result.current.cart).toEqual([]);
      expect(result.current.editingOrderId).toBeNull();
      expect(result.current.editingOrderVersion).toBeNull();
      expect(result.current.vatRatePercent).toBe(12);
    });

    it('the cart panel reset leaves the order being edited alone', () => {
      const { result } = renderCart();
      const order = makeOrder();

      act(() => result.current.hydrateFromOrder(order, CATALOGUE));
      act(() => result.current.resetCart());

      expect(result.current.cart).toEqual([]);
      expect(result.current.editingOrderId).toBe('order-1');
    });

    it('a completed sale clears the customer and the notes as well', () => {
      const { result } = renderCart();
      const order = makeOrder();

      act(() => result.current.hydrateFromOrder(order, CATALOGUE));
      act(() => result.current.clearAfterSale());

      expect(result.current.cart).toEqual([]);
      expect(result.current.customerName).toBe('');
      expect(result.current.customerId).toBeNull();
      expect(result.current.orderNotes).toBe('');
      expect(result.current.editingOrderId).toBeNull();
      expect(result.current.editingOrderVersion).toBeNull();
    });
  });
});

it('recovers a user-scoped draft across navigation but not after commitment', () => {
  const key = 'draft-recovery-test';
  const first = renderHook(() => usePOSCart({ inventory: CATALOGUE, vatRate: 12, draftKey: key }));
  act(() => { first.result.current.addToCart(PAPER, 'retail'); first.result.current.setCustomerName('Walk-in'); });
  first.unmount();
  const second = renderHook(() => usePOSCart({ inventory: CATALOGUE, vatRate: 12, draftKey: key }));
  expect(second.result.current.cart).toHaveLength(1);
  expect(second.result.current.customerName).toBe('Walk-in');
  act(() => second.result.current.forgetDraft());
  second.unmount();
  const third = renderHook(() => usePOSCart({ inventory: CATALOGUE, vatRate: 12, draftKey: key }));
  expect(third.result.current.cart).toHaveLength(0);
});

function seedRecovery(key: string) {
  localStorage.setItem('printsync:pos-draft:v1:' + key, JSON.stringify({ savedAt: Date.now(), draft: {
    cart: [{ ...PAPER, qty: 2, isCustom: true }], customerName: 'Customer', customerId: null,
    orderNotes: 'Print front', dueDate: '', cartDiscount: 5, vatRatePercent: 12, editingOrderId: null, editingOrderVersion: null,
  }}));
}
it('waits for the cashier to choose before restoring durable draft data', () => {
  const key = 'durable-choice'; seedRecovery(key);
  const { result } = renderHook(() => usePOSCart({ inventory: CATALOGUE, vatRate: 12, draftKey: key }));
  expect(result.current.pendingDraft).toBe(true);
  expect(result.current.cart).toEqual([]);
  expect(localStorage.getItem('printsync:pos-draft:v1:' + key)).toContain('Customer');
  act(() => { expect(result.current.restoreDraft()).toBe('custom'); });
  expect(result.current.cart[0].qty).toBe(2);
  expect(result.current.pendingDraft).toBe(false);
  act(() => result.current.forgetDraft());
  expect(localStorage.getItem('printsync:pos-draft:v1:' + key)).toBeNull();
});
it('discards a durable draft only after the cashier chooses discard', () => {
  const key = 'durable-discard'; seedRecovery(key);
  const { result } = renderHook(() => usePOSCart({ inventory: CATALOGUE, vatRate: 12, draftKey: key }));
  act(() => result.current.discardDraft());
  expect(result.current.cart).toEqual([]);
  expect(result.current.pendingDraft).toBe(false);
  expect(localStorage.getItem('printsync:pos-draft:v1:' + key)).toBeNull();
});
it('ignores invalid stored draft data', () => {
  localStorage.setItem('printsync:pos-draft:v1:invalid', '{broken');
  const { result } = renderHook(() => usePOSCart({ inventory: CATALOGUE, vatRate: 12, draftKey: 'invalid' }));
  expect(result.current.pendingDraft).toBe(false);
  expect(result.current.cart).toEqual([]);
});

it('keeps older drafts available for an explicit recovery decision', () => {
 const key = 'older-draft'; seedRecovery(key);
 const storage = 'printsync:pos-draft:v1:' + key;
 const entry = JSON.parse(localStorage.getItem(storage)!); entry.savedAt = Date.now() - 172800000;
 localStorage.setItem(storage, JSON.stringify(entry));
 const {result} = renderHook(() => usePOSCart({inventory: CATALOGUE, vatRate:12, draftKey:key}));
 expect(result.current.pendingDraft).toBe(true);
 expect(result.current.recoveryDraft?.savedAt).toBe(entry.savedAt);
 expect(result.current.recoveryDraft?.customerName).toBe('Customer');
 act(() => {result.current.restoreDraft();});
 expect(result.current.cart).toHaveLength(1);
});
