import { useState } from 'react';
import { ApiError, isServerRejection } from '../../../shared/api/errors';
import { emitDataChange } from '../../../shared/store/dataEvents';
import type { CartItem, CreateOrder, Order } from '../types';
import type { CartTotals } from './useCartTotals';
import type { PosMode } from './usePOSCart';
import {
  type CreatePaymentTransaction,
  type PaymentTransaction,
  readInsufficientStock,
} from '../api/paymentsApi';
import { readOrderConflict } from '../api/ordersApi';
import { documentFromSale, type PrintableDocument } from '../types/printableDocument';
import type {
  CheckoutError,
  CheckoutFailureOutcome,
  ReconciliationOutcome,
} from '../components/pos/POSCheckout';

/**
 * What the cashier is told when a checkout's fate had to be investigated.
 *
 * Keyed on `CheckoutFailureOutcome`, which excludes `committed` by type: that is
 * a completed sale, presented as one — success panel, receipt, done — rather than
 * as a failure with a note attached.
 */
const RECONCILIATION_MESSAGE: Record<CheckoutFailureOutcome['kind'], string> = {
  'not-committed':
    'The sale did not reach the server, so nothing was charged and no stock was taken. You can try again.',
  unknown:
    'The till could not reach the server to check. Trying again will not charge twice — the same reference is reused, so a repeat is recognised as the same sale.',
};

/** Persisted so a cashier does not re-pick Cash/Card on every sale. */
const LAST_PAYMENT_METHOD_KEY = 'printsync:last-payment-method';

export interface UsePOSCheckoutOptions {
  cart: CartItem[];
  totals: CartTotals;
  posMode: PosMode;
  customerName: string;
  customerId: string | null;
  /**
   * The signed-in cashier's email, stamped onto the receipt as `Sold by`.
   *
   * Passed in rather than read here, because this hook has no store access and
   * the document must be frozen with the sale — a reprint later shows who rang
   * it up, not who is looking at it.
   */
  soldBy?: string;
  orderNotes: string;
  /**
   * The job's promised date, `YYYY-MM-DD`, or `''` for "none set".
   *
   * Only meaningful for a custom order. Converted to `undefined` at the payload
   * rather than sent as-is — see the note on `preparedOrder`.
   */
  dueDate: string;
  editingOrderId: string | null;
  /** Captured at hydration (see `useOrderEditHydration`); passed through, never re-read here. */
  editingOrderVersion: string | null;
  orders: Order[];

  /**
   * The idempotency-key lifetime is owned by the page (R11: it must stay
   * visible there). The hook only *applies* it — begin on a fresh retail
   * attempt, peek to reconcile a dropped one, complete once a sale is known.
   */
  beginAttempt: () => string;
  peekAttempt: () => string | null;
  completeAttempt: () => void;

  /** Side-effecting collaborators, injected so the hook stays testable. */
  createPayment: (payload: CreatePaymentTransaction) => Promise<PaymentTransaction>;
  addOrder: (order: CreateOrder) => Promise<Order>;
  updateOrder: (id: string, order: CreateOrder, version: string) => Promise<Order>;
  recordCommitted: (transaction: PaymentTransaction) => void;
  reconcileAttempt: (key: string) => Promise<ReconciliationOutcome>;
  refreshInventory: () => void;
  recordCompletedSale: (document: PrintableDocument) => void;

  /**
   * Empties the basket a sale was rung up from.
   *
   * Passed in for the same reason as the rest of these: the hook orchestrates
   * the sale, the page owns what is on screen. It used to be called by the page
   * straight after `finalize` succeeded — before the orchestration moved here,
   * which is how it came to be dropped.
   */
  clearBasket: () => void;

  /**
   * The success panel has had its beat — two seconds — and the page decides what
   * comes next.
   *
   * The panel does not self-dismiss, so the hook has to ask. What "next" means
   * is the page's business, not the hook's: a retail sale hands the column back
   * to the cart for the next customer, while a saved edit leaves the till for
   * the order it just changed.
   */
  onCheckoutSettled: () => void;
}

export interface POSCheckoutController {
  isSubmitting: boolean;
  checkoutError: CheckoutError | null;
  checkoutSuccess: boolean;
  checkoutRecovered: boolean;
  paymentMethod: 'Cash' | 'Card';
  /** Clears the transient checkout state (error, success, recovered). */
  resetCheckout: () => void;
  /** Persists the chosen method and feeds it to the modal. */
  handlePaymentMethodChange: (method: 'Cash' | 'Card') => void;
  /** Runs the sale. The modal's confirm button and (indirectly) Enter call this. */
  finalize: () => Promise<void>;
}

/**
 * The till's checkout, as one hook.
 *
 * This is the money path, so three invariants that were load-bearing in the page
 * are preserved here explicitly rather than implied:
 *
 *  1. **Freeze the cart before sending.** `saleCart`/`saleTotals` are captured at
 *     the top of `finalize`, before any `await`. The success path clears the live
 *     cart, and the receipt must still describe what was actually sold.
 *  2. **Reconcile only a non-4xx.** A 409/422 is a verdict — the API validated and
 *     refused, so nothing was written and there is nothing to find. Anything else
 *     leaves the till unable to say whether the customer was charged, so it asks.
 *     This is the second line of double-charge defence; the reused idempotency key
 *     is the first.
 *  3. **Complete the attempt only on success.** `completeAttempt()` is called the
 *     instant a sale is known to have landed — however it was discovered — so the
 *     next checkout is a new sale, not a replay. It is deliberately *not* called on
 *     failure: keeping the key is what makes a retry safe.
 */
export function usePOSCheckout(options: UsePOSCheckoutOptions): POSCheckoutController {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<CheckoutError | null>(null);
  const [checkoutSuccess, setCheckoutSuccess] = useState(false);
  const [checkoutRecovered, setCheckoutRecovered] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Card'>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem(LAST_PAYMENT_METHOD_KEY) : null;
    return saved === 'Card' ? 'Card' : 'Cash';
  });

  const resetCheckout = () => {
    setCheckoutError(null);
    setCheckoutSuccess(false);
    setCheckoutRecovered(false);
  };

  const handlePaymentMethodChange = (method: 'Cash' | 'Card') => {
    setPaymentMethod(method);
    if (typeof window !== 'undefined') localStorage.setItem(LAST_PAYMENT_METHOD_KEY, method);
  };

  const finalize = async () => {
    if (options.cart.length === 0) return;
    // A second click of a double-click lands while the first request is still
    // open. The idempotency key would make it harmless, but there is no reason to
    // send it at all.
    if (isSubmitting) return;
    if (options.posMode === 'custom' && !options.customerName) {
      window.alert('Please enter customer name for custom orders.');
      return;
    }
    /*
     * A custom order must name the day it is promised for (2026-10-23, the Boss's
     * rule). The cart's checkout button is already disabled without one, so this
     * is the backstop rather than the gate — it is here for the same reason the
     * customer-name check above is: `finalize` is the one door to the write, and a
     * precondition enforced only in a button's `disabled` prop is a precondition a
     * second surface can forget.
     */
    if (options.posMode === 'custom' && !options.dueDate) {
      window.alert('Please set a due date for custom orders.');
      return;
    }

    const { subtotal: trxSubtotal, discount: trxDiscount, tax: trxTax, total: trxTotal } = options.totals;
    // INVARIANT 1 — frozen before anything is sent. See the header note.
    const saleCart = options.cart;
    const saleTotals = options.totals;

    setIsSubmitting(true);
    setCheckoutError(null);
    setCheckoutRecovered(false);

    /** `true` once the sale is known to have completed — however we found out. */
    let saleCompleted = false;
    let saleRecovered = false;

    try {
      if (options.posMode === 'retail') {
        // One key per attempt, reused for every retry of it, so the server
        // recognises a repeat and replays the original sale instead of charging
        // again. See `useCheckoutAttemptKey`.
        const idempotencyKey = options.beginAttempt();

        const createdTransaction = await options.createPayment({
          items: saleCart.map((item) => ({
            itemId: item.id,
            name: item.name,
            quantity: item.qty,
            unitPrice: item.price,
            lineDiscount: item.lineDiscount ?? 0,
          })),
          subtotal: trxSubtotal,
          // The GRAND discount, line discounts included. The RPC checks that it
          // covers the sum of the per-line figures, so sending only the
          // cart-level part would be refused.
          discount: trxDiscount,
          tax: trxTax,
          total: trxTotal,
          paymentMethod: paymentMethod,
          paymentAmount: trxTotal,
          /*
           * Optional, and empty means empty. A walk-in sale is legitimately
           * anonymous — the sale RPC stores `''` — so an unnamed customer is
           * sent as `undefined` rather than as a blank string that would look
           * like a name the cashier typed and then erased.
           */
          customer: options.customerName.trim() || undefined,
          customerId: options.customerId ?? undefined,
          // No `status`: the contract omits it because the server owns it — the
          // sale RPC writes `completed`, and only the void endpoint may set
          // `voided`. Sending one would claim authority the till does not have.
          idempotencyKey,
        });
        // INVARIANT 3 — the sale is known landed; retire the key so the next
        // checkout is a genuinely new sale.
        options.completeAttempt();
        options.recordCommitted(createdTransaction);
        // A retail sale decrements stock server-side; the catalogue, stock alerts
        // and analytics re-read without a page reload.
        emitDataChange('inventory');
        options.recordCompletedSale(
          documentFromSale({
            cart: saleCart,
            totals: saleTotals,
            paymentMethod: paymentMethod,
            customerName: options.customerName,
            // The sale the server just wrote. This is what goes on the paper:
            // the receipt's reference used to be a browser-minted timestamp that
            // existed nowhere in the database, so a customer returning with the
            // slip could not be looked up by it.
            transactionId: createdTransaction.id,
            soldBy: options.soldBy,
          }),
        );
        saleCompleted = true;
      } else {
        const preparedOrder: CreateOrder = {
          customer: options.customerName,
          customerId: options.customerId ?? undefined,
          // `item` and `quantity` are not sent: the contract omits them because
          // the API derives both from `lineItems` (orders.service.ts), and a
          // second copy here could only ever disagree with that derivation.
          lineItems: saleCart.map((i) => ({
            itemId: i.id,
            name: i.name,
            quantity: i.qty,
            designId: i.designId,
            unitPrice: i.price,
            lineDiscount: i.lineDiscount ?? 0,
            /*
             * The printing process and charge, per line. Sent per line so the
             * order record — and the job ticket printed from it later — names
             * the process the shop floor is about to run and what the service
             * costs, rather than figures the till only ever knew. The order's
             * own charge figure is NOT sent: the RPC derives it as the sum of
             * these, so the header can never disagree with the lines.
             */
            printType: i.printType,
            printingCost: i.printingCost ?? 0,
          })),
          amount: trxTotal,
          status: 'Pending',
          isCustom: true,
          notes: options.orderNotes,
          /*
           * What the cart charged on top of the lines, so reopening the job
           * restores it instead of re-pricing it at the shop's default rate.
           * Sent from the FROZEN totals for the same reason the amount is: the
           * order must describe the cart that was actually rung up.
           */
          vatRate: saleTotals.vatRatePercent,
          cartDiscount: saleTotals.cartDiscount,
          /*
           * The day the job is promised for. Sent as typed, with no `|| undefined`
           * escape hatch, because there is no longer an empty case to escape: the
           * guard above refuses a custom order with no date before anything is
           * sent, and `CreateOrder` requires the field.
           *
           * The escape hatch is worth remembering even so. `''` must never reach
           * the wire: the API's schema takes a real date, so a blank would be a
           * 400 on create — and on an edit it is worse, because `''` survives the
           * service's `?? existing.dueDate` fallback and would overwrite a real
           * due date with a value Postgres cannot cast.
           */
          dueDate: options.dueDate,
          designId: saleCart[0]?.designId,
        };

        if (options.editingOrderId) {
          if (!options.editingOrderVersion) {
            // Unreachable in normal use — the two are set together when the cart is
            // hydrated. Failing loudly beats saving without the precondition.
            setCheckoutError({
              message: 'This order could not be saved because its version was not loaded. Reopen it from the Orders page and try again.',
              stock: null,
            });
            return;
          }
          const existingOrder = options.orders.find((order) => order.id === options.editingOrderId);
          const updated = await options.updateOrder(
            options.editingOrderId,
            {
              ...preparedOrder,
              status: existingOrder?.status ?? 'Pending',
            },
            // The version this form was built from, so a save cannot land on top of
            // an edit someone else made while this cart was open.
            options.editingOrderVersion,
          );
          options.recordCompletedSale(
            documentFromSale({ cart: saleCart, totals: saleTotals, paymentMethod: paymentMethod, customerName: options.customerName, orderId: updated.id, soldBy: options.soldBy }),
          );
        } else {
          const created = await options.addOrder(preparedOrder);
          options.recordCompletedSale(
            documentFromSale({ cart: saleCart, totals: saleTotals, paymentMethod: paymentMethod, customerName: options.customerName, orderId: created.id, soldBy: options.soldBy }),
          );
        }
        saleCompleted = true;
      }
    } catch (error) {
      const shortfall = readInsufficientStock(error);
      const conflict = readOrderConflict(error);

      /*
       * INVARIANT 2 — a 4xx is a verdict and needs no investigation: the API
       * validated the request and refused it, so nothing was written. Anything
       * else leaves the till genuinely unable to say whether the customer was
       * charged, so ask. The reused idempotency key already makes retrying safe;
       * reconciling means the cashier does not have to retry at all.
       */
      const attemptKey = options.posMode === 'retail' ? options.peekAttempt() : null;
      let reconciliation: CheckoutFailureOutcome | null = null;

      if (attemptKey && !isServerRejection(error)) {
        const outcome = await options.reconcileAttempt(attemptKey);
        if (outcome.kind === 'committed') {
          // INVARIANT 3 — a reconciled sale is a real sale; retire the key.
          options.completeAttempt();
          options.recordCompletedSale(
            documentFromSale({
              cart: saleCart,
              totals: saleTotals,
              paymentMethod: paymentMethod,
              customerName: options.customerName,
              // The sale committed — we just never saw the response. The
              // reconciler found it and hands back its id, so the receipt for a
              // recovered sale carries the same reference as any other.
              transactionId: outcome.reference,
              soldBy: options.soldBy,
            }),
          );
          saleCompleted = true;
          saleRecovered = true;
        } else {
          reconciliation = outcome;
        }
      }

      if (!saleCompleted) {
        setCheckoutError({
          message: reconciliation
            ? RECONCILIATION_MESSAGE[reconciliation.kind]
            : shortfall
              ? `Only ${shortfall.available} left in stock for "${shortfall.itemName}" — ${shortfall.requested} requested.`
              : conflict
                ? 'Someone else changed this order while you were editing it, so your changes were not saved. Close this and reopen the order to see their version.'
                : error instanceof ApiError
                  ? error.message
                  : 'The transaction could not be completed.',
          stock: shortfall,
          reconciliation,
        });
        // The sale was refused because our stock picture was out of date. Pull the
        // real numbers so the catalogue — and the next attempt — agree with the till.
        if (shortfall) void options.refreshInventory();
        return;
      }
    } finally {
      setIsSubmitting(false);
    }

    setCheckoutSuccess(true);
    setCheckoutRecovered(saleRecovered);

    // The panel stays up showing success; after a beat the page is told, so the
    // confirmation is readable without leaving the cashier on a stale screen.
    window.setTimeout(() => {
      /*
       * The basket is spent once the sale is a record — cleared at the beat
       * rather than the instant it committed, because the panel's own header
       * counts the lines while it says "Order Created": "0 items" beside a
       * receipt is a figure that describes nothing.
       *
       * An edit keeps its basket. The page is on its way back to the order, and
       * the order's id — which lives on the basket — is what takes it there;
       * clearing first would strand the user on a till holding an order nobody
       * is editing any more.
       */
      if (!options.editingOrderId) options.clearBasket();
      options.onCheckoutSettled();
      setCheckoutSuccess(false);
      setCheckoutRecovered(false);
    }, 2000);
  };

  return {
    isSubmitting,
    checkoutError,
    checkoutSuccess,
    checkoutRecovered,
    paymentMethod,
    resetCheckout,
    handlePaymentMethodChange,
    finalize,
  };
}
