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
import type { Transaction } from '@printsync/shared-types';
import { buy12Get1FreeQuantity } from '../utils/quantityDiscount';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';

/**
 * What the cashier is told when a checkout's fate had to be investigated.
 *
 * Keyed on `CheckoutFailureOutcome`, which excludes `committed` by type: that is
 * a completed sale, presented as one — success panel, receipt, done — rather than
 * as a failure with a note attached.
 */
const RECONCILIATION_MESSAGE: Record<CheckoutFailureOutcome['kind'], string> = {
  unknown:
    'The till could not confirm whether the sale completed. The original checkout is saved with its reference; retry that same checkout to reconcile it. Do not change the basket or customer details.',
};

/** Persisted so a cashier does not re-pick Cash/Card on every sale. */
const LAST_PAYMENT_METHOD_KEY = 'printsync:last-payment-method';

function documentFromAttempt(payload: CreatePaymentTransaction, transactionId: string, soldBy?: string): PrintableDocument {
  const cart: CartItem[] = payload.items.map((item) => ({
    id: item.itemId ?? item.name,
    sku: '',
    name: item.name,
    description: '',
    category: '',
    stock: 0,
    reorderLevel: 0,
    price: item.unitPrice,
    costPrice: 0,
    uom: 'pc',
    imageUrl: null,
    createdAt: '',
    updatedAt: '',
    qty: item.quantity,
    cataloguePrice: item.unitPrice,
    lineDiscount: item.lineDiscount ?? 0,
  }));
  const afterDiscount = payload.subtotal - payload.discount;
  const vatRatePercent = afterDiscount > 0 ? payload.tax / afterDiscount * 100 : 0;
  const totals: CartTotals = {
    subtotal: payload.subtotal,
    lineDiscounts: cart.reduce((sum, item) => sum + (item.lineDiscount ?? 0), 0),
    cartDiscount: Math.max(0, payload.discount - cart.reduce((sum, item) => sum + (item.lineDiscount ?? 0), 0)),
    discount: payload.discount,
    afterDiscount,
    printingCost: 0,
    tax: payload.tax,
    total: payload.total,
    vatRatePercent,
  };
  return documentFromSale({
    cart,
    totals,
    paymentMethod: payload.paymentMethod === 'Card' ? 'Card' : 'Cash',
    customerName: payload.customer,
    transactionId,
    soldBy,
  });
}

function documentFromTransaction(transaction: Transaction, soldBy?: string): PrintableDocument {
  const cart: CartItem[] = transaction.items.map((item) => ({
    id: item.itemId ?? item.name,
    sku: '',
    name: item.name,
    description: '',
    category: '',
    stock: 0,
    reorderLevel: 0,
    price: item.unitPrice,
    costPrice: 0,
    uom: 'pc',
    imageUrl: null,
    createdAt: '',
    updatedAt: '',
    qty: item.quantity,
    cataloguePrice: item.unitPrice,
    lineDiscount: item.lineDiscount ?? 0,
  }));
  const lineDiscounts = cart.reduce((sum, item) => sum + (item.lineDiscount ?? 0), 0);
  const discount = transaction.discount;
  const afterDiscount = transaction.subtotal - discount;
  return documentFromSale({
    cart,
    totals: {
      subtotal: transaction.subtotal,
      lineDiscounts,
      cartDiscount: Math.max(0, discount - lineDiscounts),
      discount,
      afterDiscount,
      printingCost: 0,
      tax: transaction.tax,
      total: transaction.total,
      vatRatePercent: afterDiscount > 0 ? transaction.tax / afterDiscount * 100 : 0,
    },
    paymentMethod: transaction.paymentMethod === 'Card' ? 'Card' : 'Cash',
    customerName: transaction.customer,
    transactionId: transaction.id,
    soldBy,
  });
}

export interface UsePOSCheckoutOptions {
  cart: CartItem[];
  totals: CartTotals;
  posMode: PosMode;
  customerName: string;
  customerId: string | null;
  customerPhone: string;
  customerEmail: string;
  allowDuplicateCustomer: boolean;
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
  beginAttempt: (payload: Omit<CreatePaymentTransaction, 'idempotencyKey'>) => string;
  peekAttempt: () => string | null;
  completeAttempt: () => void;
  getAttemptPayload: () => CreatePaymentTransaction | null;
  markAttemptResolved: () => void;
  beginOrderAttempt: (payload: CreateOrder) => CreateOrder;
  completeOrderAttempt: () => void;
  resolveOrderRejection: () => void;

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
   * The cashier chooses to finish reviewing the saved transaction; the page decides what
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
  finishCheckout: () => void;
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
  const { buyXGetOneThreshold } = useBusinessBranding();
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
    if (isSubmitting || checkoutSuccess) return;
    if (!options.customerId && !options.customerName.trim() && (options.customerPhone.trim() || options.customerEmail.trim())) {
      setCheckoutError({ message: 'Enter a customer name to save contact details.', stock: null });
      return;
    }
    if (!options.customerId && options.customerEmail.trim()) {
      const emailField = document.createElement('input');
      emailField.type = 'email';
      emailField.value = options.customerEmail.trim();
      if (!emailField.checkValidity()) {
        setCheckoutError({ message: 'Enter a valid customer email address.', stock: null });
        return;
      }
    }
    if (options.posMode === 'custom' && !options.customerName) {
      setCheckoutError({ message: 'Please enter customer name for custom orders.', stock: null });
      return;
    }
    if ((options.posMode === 'custom' || (!options.customerId && options.customerName.trim())) && !/^\d{11}$/.test(options.customerPhone.trim())) {
      setCheckoutError({
        message: options.customerId
          ? 'This customer needs an 11-digit phone number. Update their record in Customers, then try again.'
          : 'Enter an 11-digit phone number for this customer before continuing.',
        stock: null,
      });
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
      setCheckoutError({ message: 'Please set a due date for custom orders.', stock: null });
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
        const currentPayload = {
          items: saleCart.map((item) => ({
            itemId: item.id,
            name: item.name,
            quantity: item.qty + ((item.buy12Get1Enabled ?? true) ? buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold) : 0),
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
          customerPhone: !options.customerId ? options.customerPhone.trim() || undefined : undefined,
          customerEmail: !options.customerId ? options.customerEmail.trim() || undefined : undefined,
          allowDuplicateCustomer: options.allowDuplicateCustomer,
        } satisfies Omit<CreatePaymentTransaction, 'idempotencyKey'>;
        const idempotencyKey = options.beginAttempt(currentPayload);
        // After a reload, a pending attempt always reuses the exact immutable
        // request that was stored before the first network call.
        const payload = options.getAttemptPayload() ?? { ...currentPayload, idempotencyKey };
        const createdTransaction = await options.createPayment({
          ...payload,
          // No `status`: the contract omits it because the server owns it — the
          // sale RPC writes `completed`, and only the void endpoint may set
          // `voided`. Sending one would claim authority the till does not have.
        });
        // INVARIANT 3 — the sale is known landed; retire the key so the next
        // checkout is a genuinely new sale.
        const completedPayload = options.getAttemptPayload() ?? { ...payload, idempotencyKey };
        options.completeAttempt();
        options.recordCommitted(createdTransaction);
        // A retail sale decrements stock server-side; the catalogue, stock alerts
        // and analytics re-read without a page reload.
        emitDataChange('inventory');
        options.recordCompletedSale(
          documentFromAttempt(completedPayload, createdTransaction.id, options.soldBy),
        );
        saleCompleted = true;
      } else {
        const preparedOrder: CreateOrder = {
          customer: options.customerName,
          customerId: options.customerId ?? undefined,
          customerPhone: !options.customerId ? options.customerPhone.trim() || undefined : undefined,
          customerEmail: !options.customerId ? options.customerEmail.trim() || undefined : undefined,
          allowDuplicateCustomer: options.allowDuplicateCustomer,
          // `item` and `quantity` are not sent: the contract omits them because
          // the API derives both from `lineItems` (orders.service.ts), and a
          // second copy here could only ever disagree with that derivation.
          lineItems: saleCart.map((i) => ({
            itemId: i.id,
            name: i.name,
            quantity: i.qty + ((i.buy12Get1Enabled ?? true) ? buy12Get1FreeQuantity(i.qty, buyXGetOneThreshold) : 0),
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
            dtfFrontPrintSize: i.dtfFrontPrintSize,
            dtfBackPrintSize: i.dtfBackPrintSize,
            printSides: i.printSides,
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
          const safeOrder = options.beginOrderAttempt(preparedOrder);
          const created = await options.addOrder(safeOrder);
          options.completeOrderAttempt();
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
          const completedPayload = options.getAttemptPayload();
          options.completeAttempt();
          options.recordCompletedSale(
            completedPayload
              ? documentFromAttempt(completedPayload, outcome.reference, options.soldBy)
              : documentFromTransaction(outcome.transaction, options.soldBy),
          );
          saleCompleted = true;
          saleRecovered = true;
        } else {
          reconciliation = outcome;
        }
      } else if (attemptKey && isServerRejection(error)) {
        options.markAttemptResolved();
      }
      if (options.posMode === 'custom' && !options.editingOrderId && isServerRejection(error)) options.resolveOrderRejection();

      if (!saleCompleted) {
        const legacyAttemptMessage = attemptKey && !options.getAttemptPayload()
          ? `Checkout ${attemptKey} was started by an older version that did not save its request details. Do not retry or start another sale until a manager verifies this reference in Sales History.`
          : null;
        setCheckoutError({
          message: legacyAttemptMessage ?? (reconciliation
            ? RECONCILIATION_MESSAGE[reconciliation.kind]
            : shortfall
              ? `Only ${shortfall.available} left in stock for "${shortfall.itemName}" — ${shortfall.requested} requested.`
              : conflict
                ? 'Someone else changed this order while you were editing it, so your changes were not saved. Close this and reopen the order to see their version.'
                : error instanceof ApiError
                  ? error.message
                  : options.posMode === 'custom' && !options.editingOrderId
                    ? 'The order may have been saved. Retry without changing its details; the same request key will prevent a duplicate order.'
                  : 'The transaction could not be completed.'),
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

  };

  const finishCheckout = () => {
    if (!checkoutSuccess) return;
    if (!options.editingOrderId) options.clearBasket();
    options.onCheckoutSettled();
    resetCheckout();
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
    finishCheckout,
  };
}
