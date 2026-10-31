import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../shared/api/errors';
import type { CartItem, CreateOrder, Order } from '../types';
import { makeInventoryItem, makeOrder, makeTotals } from '../../../test/fixtures';
import type { PaymentTransaction } from '../api/paymentsApi';
import { usePOSCheckout, type POSCheckoutController, type UsePOSCheckoutOptions } from './usePOSCheckout';

/**
 * Characterisation tests for the till's checkout — the money path.
 *
 * Three invariants are load-bearing and must not drift: (1) the cart is frozen
 * before the sale is sent so the receipt describes what was actually sold; (2)
 * a 4xx is treated as a verdict and is NOT reconciled, while anything ambiguous
 * (network drop, 5xx) is; (3) the idempotency attempt is retired only once a sale
 * is known to have landed. These pin each one.
 */

function makeCartItem(overrides: Partial<CartItem> = {}): CartItem {
  return {
    ...makeInventoryItem({ id: 'item-1', name: 'Glossy Paper A4', price: 100, stock: 5 }),
    qty: 2,
    isCustom: false,
    ...overrides,
  } as CartItem;
}

function makeRawTransaction(overrides: Partial<PaymentTransaction> = {}): PaymentTransaction {
  return {
    id: 'TRX-1',
    status: 'completed',
    customer: '',
    items: [{ itemId: 'item-1', name: 'Glossy Paper A4', quantity: 2, unitPrice: 100, lineDiscount: 0 }],
    subtotal: 200,
    discount: 0,
    tax: 24,
    total: 224,
    paymentMethod: 'Cash',
    paymentAmount: 224,
    date: '2026-09-21T10:00:00.000Z',
    ...overrides,
  };
}

interface Harness {
  mocks: {
    createPayment: ReturnType<typeof vi.fn>;
    addOrder: ReturnType<typeof vi.fn>;
    updateOrder: ReturnType<typeof vi.fn>;
    recordCommitted: ReturnType<typeof vi.fn>;
    reconcileAttempt: ReturnType<typeof vi.fn>;
    refreshInventory: ReturnType<typeof vi.fn>;
    recordCompletedSale: ReturnType<typeof vi.fn>;
    beginAttempt: ReturnType<typeof vi.fn>;
    peekAttempt: ReturnType<typeof vi.fn>;
    completeAttempt: ReturnType<typeof vi.fn>;
    onCheckoutSettled: ReturnType<typeof vi.fn>;
    clearBasket: ReturnType<typeof vi.fn>;
  };
}

function renderCheckout(overrides: Partial<UsePOSCheckoutOptions> = {}): RenderHookResult<POSCheckoutController, unknown> & Harness {
  const mocks = {
    createPayment: vi.fn(async () => makeRawTransaction()),
    addOrder: vi.fn(async (order: CreateOrder) => ({ ...order, id: 'ORD-1' }) as Order),
    updateOrder: vi.fn(async (id: string, order: CreateOrder) => ({ ...order, id }) as Order),
    recordCommitted: vi.fn(),
    reconcileAttempt: vi.fn(async () => ({ kind: 'committed', reference: 'TRX-1' }) as const),
    refreshInventory: vi.fn(),
    recordCompletedSale: vi.fn(),
    beginAttempt: vi.fn(() => 'attempt-key'),
    peekAttempt: vi.fn(() => 'attempt-key'),
    completeAttempt: vi.fn(),
    onCheckoutSettled: vi.fn(),
    clearBasket: vi.fn(),
  };

  const options: UsePOSCheckoutOptions = {
    cart: [makeCartItem()],
    totals: makeTotals({ subtotal: 200, discount: 0, tax: 24, total: 224 }),
    posMode: 'retail',
    customerName: 'Cust',
    customerId: null,
    orderNotes: '',
    /*
     * A real date, because since 2026-10-23 a custom order cannot be saved
     * without one — a harness that defaulted to `''` would make every custom-mode
     * test below a test of the refusal. Retail ignores the field entirely.
     */
    dueDate: '2026-10-30',
    editingOrderId: null,
    editingOrderVersion: null,
    orders: [],
    ...mocks,
    ...overrides,
  };

  const hook = renderHook(() => usePOSCheckout(options));
  return { ...hook, mocks };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a retail sale', () => {
  it('records the committed transaction, retires the attempt, and shows success', async () => {
    const { result, mocks } = renderCheckout();

    await act(async () => {
      await result.current.finalize();
    });

    expect(mocks.beginAttempt).toHaveBeenCalledOnce();
    expect(mocks.completeAttempt).toHaveBeenCalledOnce();
    expect(mocks.createPayment).toHaveBeenCalledOnce();
    expect(mocks.recordCommitted).toHaveBeenCalledWith(makeRawTransaction());
    // The receipt is filed from the frozen cart, not the live one.
    expect(mocks.recordCompletedSale).toHaveBeenCalledOnce();
    expect(result.current.checkoutSuccess).toBe(true);
    expect(result.current.checkoutError).toBeNull();
  });

  it('keeps success until the cashier explicitly finishes', async () => {
    const { result, mocks } = renderCheckout();

    await act(async () => {
      await result.current.finalize();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(mocks.onCheckoutSettled).not.toHaveBeenCalled();
    expect(result.current.checkoutSuccess).toBe(true);
    act(() => result.current.finishCheckout());
    // What happens next belongs to
    // the page — the cart for a sale, the order for a saved edit.
    expect(mocks.onCheckoutSettled).toHaveBeenCalledOnce();
    expect(result.current.checkoutSuccess).toBe(false);
  });

  /*
   * The basket that produced a sale is spent once the sale is a record.
   *
   * This is not tidiness: a till that keeps the last sale in its cart can ring
   * it up a second time. It is cleared at the beat rather than the instant the
   * sale commits, because the panel's own header counts the lines while it
   * says "Order Created" — "0 items" beside a receipt describes nothing.
   */
  it('empties the basket only when Next sale is chosen', async () => {
    const { result, mocks } = renderCheckout();

    await act(async () => {
      await result.current.finalize();
    });

    expect(mocks.clearBasket).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(mocks.clearBasket).not.toHaveBeenCalled();
    act(() => result.current.finishCheckout());
    expect(mocks.clearBasket).toHaveBeenCalledOnce();
  });

  it('leaves the basket alone when the sale is refused', async () => {
    const { result, mocks } = renderCheckout();
    mocks.createPayment.mockRejectedValueOnce(new ApiError('Only staff can process a sale.', 403));

    await act(async () => {
      await result.current.finalize();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    // A refused sale wrote nothing, so the cashier must still have the cart to
    // try again with.
    expect(mocks.clearBasket).not.toHaveBeenCalled();
  });

  it('is a no-op on an empty cart', async () => {
    const { result, mocks } = renderCheckout({ cart: [] });

    await act(async () => {
      await result.current.finalize();
    });

    expect(mocks.createPayment).not.toHaveBeenCalled();
    expect(mocks.beginAttempt).not.toHaveBeenCalled();
    expect(result.current.checkoutSuccess).toBe(false);
  });
});

describe('a custom order', () => {
  it('creates the order and never touches the payment attempt', async () => {
    const { result, mocks } = renderCheckout({ posMode: 'custom' });

    await act(async () => {
      await result.current.finalize();
    });

    expect(mocks.addOrder).toHaveBeenCalledOnce();
    expect(mocks.createPayment).not.toHaveBeenCalled();
    expect(mocks.beginAttempt).not.toHaveBeenCalled();
    expect(mocks.completeAttempt).not.toHaveBeenCalled();
    expect(mocks.recordCompletedSale).toHaveBeenCalledOnce();
  });

  it('refuses to ring up a custom order with no customer name', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const { result, mocks } = renderCheckout({ posMode: 'custom', customerName: '' });

    await act(async () => {
      await result.current.finalize();
    });

    expect(alertSpy).toHaveBeenCalledOnce();
    expect(mocks.addOrder).not.toHaveBeenCalled();
  });

  /*
   * The due date the till could not set — and, since 2026-10-23, cannot omit.
   *
   * Every custom order used to be written with `due_date = NULL`, so the Orders
   * table's Due Date column read `—` for all live work and the overdue warning
   * could only ever fire on seeded rows. The field fixed the first half; the rule
   * fixes the second. These three pin all of it: the date travels when one is
   * chosen, a till with no date writes NOTHING, and an edit cannot clear a date
   * that is already on the order.
   */
  it('carries the promised date onto the order', async () => {
    const { result, mocks } = renderCheckout({ posMode: 'custom', dueDate: '2026-10-20' });

    await act(async () => {
      await result.current.finalize();
    });

    expect(mocks.addOrder).toHaveBeenCalledWith(
      expect.objectContaining({ dueDate: '2026-10-20' }),
    );
  });

  it('refuses a custom order with no due date, and writes nothing', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const { result, mocks } = renderCheckout({ posMode: 'custom', dueDate: '' });

    await act(async () => {
      await result.current.finalize();
    });

    expect(alertSpy).toHaveBeenCalledOnce();
    expect(mocks.addOrder).not.toHaveBeenCalled();
    // The refusal is before the network, so the receipt and the success beat
    // never run either — a half-completed sale is not a state this can reach.
    expect(mocks.recordCompletedSale).not.toHaveBeenCalled();
  });

  it('refuses an edit that would clear the promised date', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const { result, mocks } = renderCheckout({
      posMode: 'custom',
      dueDate: '',
      editingOrderId: 'ORD-9',
      editingOrderVersion: '2026-09-20T11:22:33.444Z',
      orders: [makeOrder({ id: 'ORD-9', dueDate: '2026-10-01' })],
    });

    await act(async () => {
      await result.current.finalize();
    });

    /*
     * Clearing the field used to travel as "absent", which the service's
     * `?? existing.dueDate` fallback turned into "leave the stored date alone".
     * That was a courtesy to a caller that could send anything; now the till does
     * not send it at all, because an order with no promise date is the defect the
     * rule exists to prevent.
     */
    expect(alertSpy).toHaveBeenCalledOnce();
    expect(mocks.updateOrder).not.toHaveBeenCalled();
  });

  /*
   * An edit keeps its basket, and not out of sentiment: the order's id lives on
   * it, and the page needs that id to take the user back to the order it just
   * saved. Clearing here would strand them on a till holding an order nobody is
   * editing any more.
   */
  it('keeps the basket for an edit, whose order id the page still needs', async () => {
    const { result, mocks } = renderCheckout({
      posMode: 'custom',
      editingOrderId: 'ORD-9',
      editingOrderVersion: '2026-09-20T11:22:33.444Z',
      orders: [makeOrder({ id: 'ORD-9' })],
    });

    await act(async () => {
      await result.current.finalize();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(mocks.updateOrder).toHaveBeenCalledOnce();
    expect(mocks.clearBasket).not.toHaveBeenCalled();
  });

  /*
   * What the cart charged, carried onto the record.
   *
   * The order stores one total, so without these two figures an edit cannot
   * restore the price the job was quoted at: the cart reopens at the shop's
   * default rate with no discount, recomputes, and saves a different total over
   * the order.
   */
  it('carries the VAT rate and the cart discount onto a new order', async () => {
    const { result, mocks } = renderCheckout({
      posMode: 'custom',
      totals: makeTotals({
        subtotal: 500,
        cartDiscount: 100,
        discount: 100,
        afterDiscount: 400,
        printingCost: 0,
        tax: 32,
        total: 432,
        vatRatePercent: 8,
      }),
    });

    await act(async () => {
      await result.current.finalize();
    });

    const payload = mocks.addOrder.mock.calls[0][0] as CreateOrder;
    expect(payload.amount).toBe(432);
    expect(payload.vatRate).toBe(8);
    expect(payload.cartDiscount).toBe(100);
  });

  it('carries them back onto the edited order too', async () => {
    const { result, mocks } = renderCheckout({
      posMode: 'custom',
      editingOrderId: 'ORD-9',
      editingOrderVersion: '2026-09-20T11:22:33.444Z',
      orders: [makeOrder({ id: 'ORD-9' })],
      totals: makeTotals({
        subtotal: 500,
        cartDiscount: 100,
        discount: 100,
        afterDiscount: 400,
        printingCost: 0,
        tax: 32,
        total: 432,
        vatRatePercent: 8,
      }),
    });

    await act(async () => {
      await result.current.finalize();
    });

    const payload = mocks.updateOrder.mock.calls[0][1] as CreateOrder;
    expect(payload.amount).toBe(432);
    expect(payload.vatRate).toBe(8);
    expect(payload.cartDiscount).toBe(100);
  });

  /*
   * The printing charge and the per-line process are what make an apparel job
   * re-openable: the charge is inside `amount` and is also stored on its own, so
   * a reopen can explain the total, and each line names the machine it runs on.
   */
  it('carries the per-line printing charge and process onto the order', async () => {
    const { result, mocks } = renderCheckout({
      posMode: 'custom',
      cart: [makeCartItem({ id: 'item-1', name: 'Jersey', price: 500, qty: 1, printType: 'dtf', printingCost: 350 })],
      totals: makeTotals({ subtotal: 500, afterDiscount: 500, printingCost: 350, tax: 102, total: 952 }),
    });

    await act(async () => {
      await result.current.finalize();
    });

    const payload = mocks.addOrder.mock.calls[0][0] as CreateOrder;
    /*
     * The charge rides on the LINE; the order's own figure is derived by the
     * RPC as the sum of these, so there is deliberately no order-level field on
     * the payload for a second source to disagree with.
     */
    expect('printingCost' in payload).toBe(false);
    // The charge is already inside the amount the order is filed with.
    expect(payload.amount).toBe(952);
    expect(payload.lineItems[0]?.printType).toBe('dtf');
    expect(payload.lineItems[0]?.printingCost).toBe(350);
  });

  it('sends a line with no process or charge without the fields, not with placeholders', async () => {
    const { result, mocks } = renderCheckout({ posMode: 'custom' });

    await act(async () => {
      await result.current.finalize();
    });

    const payload = mocks.addOrder.mock.calls[0][0] as CreateOrder;
    expect(payload.lineItems[0]?.printType).toBeUndefined();
    // The charge defaults to 0 on the wire — a line costs nothing until typed,
    // and 0 is a figure, not a missing one.
    expect(payload.lineItems[0]?.printingCost).toBe(0);
  });
});

describe('a failed checkout', () => {
  it('reconciles an ambiguous failure (5xx) and recovers the sale', async () => {
    const { result, mocks } = renderCheckout({
      createPayment: vi.fn(async () => {
        throw new ApiError('gateway timeout', 504, {});
      }),
    });

    await act(async () => {
      await result.current.finalize();
    });

    expect(mocks.peekAttempt).toHaveBeenCalledOnce();
    expect(mocks.reconcileAttempt).toHaveBeenCalledWith('attempt-key');
    // A reconciled sale is still a sale: the key is retired and a receipt filed.
    expect(mocks.completeAttempt).toHaveBeenCalledOnce();
    expect(mocks.recordCompletedSale).toHaveBeenCalledOnce();
    expect(result.current.checkoutSuccess).toBe(true);
    expect(result.current.checkoutRecovered).toBe(true);
  });

  it('does NOT reconcile a 4xx — the server already refused, nothing to find', async () => {
    const { result, mocks } = renderCheckout({
      createPayment: vi.fn(async () => {
        throw new ApiError('conflict', 409, { code: 'INSUFFICIENT_STOCK' });
      }),
    });

    await act(async () => {
      await result.current.finalize();
    });

    expect(mocks.reconcileAttempt).not.toHaveBeenCalled();
    expect(mocks.completeAttempt).not.toHaveBeenCalled();
    expect(result.current.checkoutSuccess).toBe(false);
    expect(result.current.checkoutError).not.toBeNull();
  });

  it('pulls fresh stock when the refusal was a stock shortfall', async () => {
    const { result, mocks } = renderCheckout({
      createPayment: vi.fn(async () => {
        throw new ApiError('no stock', 409, {
          error: {
            code: 'INSUFFICIENT_STOCK',
            details: { itemId: 'item-1', itemName: 'Glossy Paper A4', available: 1, requested: 2 },
          },
        });
      }),
    });

    await act(async () => {
      await result.current.finalize();
    });

    expect(mocks.refreshInventory).toHaveBeenCalledOnce();
    expect(mocks.reconcileAttempt).not.toHaveBeenCalled();
  });
});
