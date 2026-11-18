import type { CartTotals } from '../hooks/useCartTotals';
import type { CartItem, Order, OrderLineItem, PrintType, Transaction } from '../types';
import { printSpecificationsLabel } from '../utils/printingPricing';

/**
 * Which paper a document is printed on.
 *
 * `receipt` is a counter sale that was paid at the till — a tax receipt.
 * `order` is a custom job entered into the production pipeline, which is an
 * acknowledgement rather than proof of payment, and carries a balance.
 *
 * These are two different documents, not two skins on one. Naming the
 * distinction here is what stops a custom job printing "Paid via Cash".
 */
export type PrintableDocumentKind = 'receipt' | 'order';

/** How the money was taken. `Custom Order` means "not collected at the till". */
export type PrintablePaymentMethod = 'Cash' | 'Card' | 'Custom Order';

export interface PrintableDocumentLine {
  /** Stable key for React, and the design reference when one is attached. */
  id: string;
  name: string;
  qty: number;
  /** Price for a *single* unit. Line total is `unitPrice * qty`. */
  unitPrice: number;
  /** Set when the line carries artwork or a custom job ticket. */
  designId?: string;
  sku?: string;
  /**
   * Discount applied to this line alone, in currency.
   *
   * Printed under the line, because a customer who was given ₱150 off one item
   * should see that against the item rather than as a single unexplained figure
   * at the bottom. Optional: a legacy line has none, and a line with no discount
   * prints nothing.
   */
  lineDiscount?: number;
  /**
   * Unit of measure, printed beside the unit price — `₱1,200.00 / pc`.
   *
   * Only a live sale can carry this. A unit lives on `inventory_items`, and
   * neither `sales_transaction_items` nor the `Transaction` contract carries one,
   * so a REPRINT cannot show it. That is a gap in the record, not in this view.
   */
  uom?: string;
  /**
   * The apparel printing process this line is run on, printed under the line.
   *
   * The production floor reads it off the ticket, which is why it is per line:
   * one job can carry a sublimated jersey and a DTF-printed shirt. Absent on a
   * line that is not printed, and prints nothing at all in that case.
   */
  printType?: PrintType;
  printSpecifications?: string;
  customerSupplied?: boolean;
}

export interface PrintableDocumentTotals {
  subtotal: number;
  discount: number;
  /**
   * The apparel printing charge, added on top of the items and already inside
   * `total`. Absent (or zero) for a retail sale, which has no printing step.
   */
  printingCost?: number;
  tax: number;
  /** Label for the tax line, e.g. `VAT (12%)`. */
  taxLabel: string;
  total: number;
}

/**
 * Everything a printable document needs, frozen.
 *
 * Values in, JSX out. The renderer takes this and nothing else — no stores, no
 * live page state. That is the whole point: a document built from a *record*
 * (a past sale or an order pulled from the server) must print the same as one
 * built at the moment of sale, and it must not be able to pick up the current
 * screen's mode and mislabel itself.
 */
export interface PrintableDocument {
  kind: PrintableDocumentKind;
  /** Business-facing reference: `TRX-…` for a sale, the order id otherwise. */
  reference: string;
  /** Pre-formatted for display; the caller decides the format. */
  date: string;
  lines: PrintableDocumentLine[];
  totals: PrintableDocumentTotals;
  payment: {
    method: PrintablePaymentMethod;
    /** `true` when the document shows money actually collected. */
    settled: boolean;
  };
  /** Walk-in when absent. */
  customerName?: string;
  /**
   * Who served the customer — the cashier's email.
   *
   * Frozen onto the document at the moment of sale rather than read from the
   * session at render time, for the same reason the amounts are: a reprint must
   * show who rang the sale up, not who is looking at it now.
   *
   * Absent on a reprint, because `sales_transactions.created_by` is not in the
   * `Transaction` contract, so the record does not carry it back. A live receipt
   * prints the line; a reprint prints nothing rather than guessing.
   */
  soldBy?: string;
  /** Order documents only: production notes for the shop floor. */
  notes?: string;
  /** Order documents only. `undefined` for a retail receipt. */
  balance?: {
    totalPaid: number;
    balanceDue: number;
    /**
     * Change handed back on the payments against this order, summed.
     *
     * Printed *below* `totalPaid`, never added to it: the customer's slip has to
     * show the cash that went back over the counter without that cash reading as
     * money paid. Omitted when zero, so an ordinary order prints exactly as it did
     * before this field existed.
     */
    change?: number;
    /**
     * The order's own payments, oldest first — the rows the Payments block lists.
     *
     * Carried so the block can name what was handed over instead of asserting
     * that nothing was. Without it a ticket that says `Amount Paid ₱200.00` also
     * said "No payment collected at the till" — the same sheet claiming both.
     *
     * A method-and-amount pair per row rather than the whole payment record: the
     * paper needs to say how the money arrived, and a note or a timestamp on a
     * narrow slip is a second thing to read past.
     */
    payments?: Array<{ method: 'Cash' | 'Card' | 'Other'; amount: number }>;
    /** True when payment rows could not be read before the ticket was printed. */
    paymentDetailsUnavailable?: boolean;
  };
  /**
   * Set when the sale behind this document was reversed.
   *
   * A voided sale is still reprintable — the counter needs the paper to prove
   * which sale was reversed — but it must never come out of the printer looking
   * like a live one. The renderer stamps it; the amounts are left as recorded
   * rather than zeroed, because altering a reprint of a record would be worse
   * than marking it.
   */
  voided?: boolean;
}

/**
 * The tax line's label, from a rate.
 *
 * Rates arrive as floats derived from stored amounts (`tax / net * 100`), so
 * they are rounded for display and a zero rate drops the line entirely rather
 * than printing "VAT (0%)".
 */
export function vatLabel(vatRatePercent: number): string {
  if (!Number.isFinite(vatRatePercent) || vatRatePercent <= 0) return '';
  const rounded = Math.round(vatRatePercent * 100) / 100;
  return `VAT (${rounded}%)`;
}

/** A receipt for a sale that is happening right now, from the POS cart. */
export function documentFromSale(input: {
  cart: CartItem[];
  totals: CartTotals;
  paymentMethod: 'Cash' | 'Card';
  customerName?: string;
  orderId?: string;
  /**
   * The id of the sale this receipt is for, once the server has assigned one.
   *
   * The reference used to be `SALE-<milliseconds>`, minted in the browser — so
   * the number on the paper a customer walked away with existed nowhere in the
   * database. A customer returning with that slip could not be looked up by it,
   * and the terminal's Last-receipt label (derived from the same reference)
   * disagreed with the row the cashier finds in History. The stored id is the
   * only reference that means anything, so it is the one that gets printed.
   *
   * The timestamp fallback survives for the one case where there is no id yet.
   */
  transactionId?: string;
  /** The cashier's email, frozen onto the document. See `PrintableDocument.soldBy`. */
  soldBy?: string;
  /** Injectable clock so tests are not time-dependent. */
  now?: Date;
}): PrintableDocument {
  const { cart, totals, paymentMethod, customerName, orderId, transactionId, soldBy } = input;
  const now = input.now ?? new Date();
  const isOrder = Boolean(orderId);
  const totalUnits = cart.reduce((sum, item) => sum + item.qty, 0) || 1;

  return {
    kind: isOrder ? 'order' : 'receipt',
    reference: orderId ?? transactionId ?? `SALE-${now.getTime()}`,
    date: now.toLocaleString(),
    lines: cart.map((item, index) => ({
      id: `${item.id}-${index}`,
      name: item.name,
      qty: item.qty,
      // Same `> 0` guard as an order line: an unpriced cart entry would
      // otherwise print as free rather than falling back to the basket average.
      unitPrice: item.customerSupplied ? 0 : (item.price > 0 ? item.price : totals.subtotal / totalUnits),
      designId: item.designId,
      sku: item.sku,
      // The till's own figures, spent here: the receipt is the one place a
      // per-line discount and a unit of measure are worth showing a customer.
      lineDiscount: item.lineDiscount,
      uom: item.uom,
      // The process the shop floor will run — printed on the line it applies to.
      printType: item.printType,
      printSpecifications: printSpecificationsLabel({ printType: item.printType, frontSize: item.dtfFrontPrintSize, backSize: item.dtfBackPrintSize, printSides: item.printSides }),
      customerSupplied: item.customerSupplied,
    })),
    totals: {
      subtotal: totals.subtotal,
      discount: totals.discount,
      // Added to the items and taxed with them; zero prints nothing.
      printingCost: totals.printingCost,
      tax: totals.tax,
      taxLabel: vatLabel(totals.vatRatePercent),
      total: totals.total,
    },
    payment: {
      // A custom job is created, not paid for. Saying "Cash" would assert money
      // that was never collected.
      method: isOrder ? 'Custom Order' : paymentMethod,
      settled: !isOrder,
    },
    customerName,
    soldBy,
    notes: undefined,
    balance: undefined,
  };
}

/**
 * A receipt for a sale already recorded, as the history table holds it.
 *
 * Historically-shaped input, including the custom-order rows the POS table
 * synthesises from orders — which is why `paymentMethod === 'Custom Order'` is
 * what decides the document here. A past sale must be labelled by what it
 * *was*, never by what the terminal happens to be set to now.
 */
export function documentFromTransaction(transaction: Transaction): PrintableDocument {
  const vatRatePercent =
    transaction.vatRatePercent ??
    (transaction.subtotal - (transaction.discount ?? 0) > 0
      ? (transaction.tax / (transaction.subtotal - (transaction.discount ?? 0))) * 100
      : 0);

  const totalUnits = transaction.items.reduce((sum, item) => sum + item.qty, 0) || 1;
  const averageUnitPrice = transaction.subtotal / totalUnits;

  return {
    kind: transaction.paymentMethod === 'Custom Order' ? 'order' : 'receipt',
    reference: transaction.id,
    date: transaction.date,
    lines: transaction.items.map((item, index) => ({
      id: `${item.id}-${index}`,
      name: item.name,
      qty: item.qty,
      // A stored zero price is not a free item — see the note in
      // `documentFromOrder`. `sales_transaction_items.unit_price` is never zero
      // today, but the guard costs nothing and the failure is silent.
      unitPrice: item.price > 0 ? item.price : averageUnitPrice,
      designId: item.designId,
      sku: item.sku,
      // The sale LINE carries its discount — `sales_transaction_items` grew the
      // column — so a reprint shows the same per-line figure the original did.
      // The unit does not: it lives on the inventory item, not the sale line.
      lineDiscount: item.lineDiscount,
      // Carried on a custom-order row synthesised from an order; a retail sale
      // has no process to print.
      printType: item.printType,
    })),
    totals: {
      subtotal: transaction.subtotal,
      discount: transaction.discount ?? 0,
      // Present only on a custom-order row. Its `subtotal` is the items value —
      // the order's amount less this charge — so the block still adds up.
      printingCost: transaction.printingCost,
      tax: transaction.tax,
      taxLabel: vatLabel(vatRatePercent),
      total: transaction.total,
    },
    payment: {
      method: transaction.paymentMethod,
      settled: transaction.paymentMethod !== 'Custom Order',
    },
    customerName: undefined,
    notes: undefined,
    balance: undefined,
    voided: transaction.status === 'voided',
  };
}

/**
 * A job ticket for a custom order.
 *
 * Unlike a receipt this carries the money *still owed*, not just the value of
 * the job — the shop floor needs to know before it hands anything over. The
 * values are the order's own (`totalPaid` / `balanceDue` as the API reports
 * them); nothing is inferred, so a ticket can never disagree with the order.
 */
export function documentFromOrder(
  order: Order,
  options: { date?: string } = {},
): PrintableDocument {
  /*
   * Annotated as `OrderLineItem[]`, not left to inference: the two branches
   * below produce different shapes (the fallback has no `itemId`), and the
   * union that inference would build cannot be read without narrowing every
   * field at the point of use. `unitPrice: 0` on the fallback is deliberate —
   * see the `> 0` test further down, which turns a stored or absent zero into
   * the order's own average instead of printing a free line.
   */
  const lineItems: OrderLineItem[] =
    order.lineItems && order.lineItems.length > 0
      ? order.lineItems
      : order.item
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean)
          .map((name) => ({
            name,
            quantity: Math.max(1, Math.floor(order.quantity / Math.max(1, order.item.split(',').map((s) => s.trim()).filter(Boolean).length))),
            designId: order.designId,
            unitPrice: 0,
            // A legacy order has no per-line discount to recover, and the line
            // contract requires the field. Zero is the honest value: the slip
            // prints a line total, not a discount breakdown.
            lineDiscount: 0,
          }));

  const totalPaid = order.totalPaid ?? 0;
  const balanceDue = order.balanceDue ?? Math.max(0, order.amount - totalPaid);
  /*
   * The printing charge the order carries, and the value of the items behind it.
   *
   * `amount` is what the customer was quoted and includes the charge — and, for
   * every order rung up at the till, the VAT on top of both (the checkout sends
   * `amount: total` off the cart, and the cart's total is `net + tax`). So the
   * ticket splits the quoted amount back out the way the counter receipt split
   * it at the till:
   *
   *     items + printing charge + VAT = order total
   *
   * The items figure is read off the order's OWN lines — the rates the till
   * stored on `order_items` — so the printed ITEMS block and the printed
   * subtotal are the same number. Deriving the subtotal as `amount - charge`
   * used to stand in for that and was wrong the moment a job carried VAT: it
   * folded the tax into the subtotal, so the sheet showed ₱770.00 of goods under
   * a ₱862.40 subtotal with nothing on it to explain the ₱92.40 — and it
   * disagreed with the receipt the same sale printed at the counter, which shows
   * the VAT line.
   *
   * The average line price is computed from the items value for the same reason:
   * a fallback line must not absorb a share of a charge, or of a tax, it never
   * carried.
   */
  const printingCost = order.printingCost ?? 0;
  const linesValue = lineItems.reduce(
    (sum, lineItem) =>
      sum +
      Math.max(0, lineItem.quantity * lineItem.unitPrice - Math.max(0, lineItem.lineDiscount ?? 0)),
    0,
  );
  /*
   * A legacy order's lines carry no usable price — `order_items.unit_price` is a
   * non-null column older rows store as `0` — so there is no lines figure to
   * read and the quoted amount less the charge is the only honest one left. The
   * `> 0` test on each line below still turns a stored zero into the average.
   */
  const itemsValue = linesValue > 0 ? linesValue : Math.max(0, order.amount - printingCost);
  const averageUnitPrice = itemsValue / Math.max(1, order.quantity);
  /*
   * Whatever the items and the charge do not account for: the VAT the till
   * charged, or the money a cart-level discount took off the lines — an order
   * stores no discount of its own, so that is the only place it can have gone.
   *
   * Zero on a legacy order, and on a job rung up with VAT switched off, so
   * nothing extra prints and the block reads exactly as it did before. The rate
   * is derived from the amounts, the same way a reprint of a sale whose record
   * carries no rate derives one: the figure is never estimated, only labelled.
   * The half-cent threshold keeps float dust (`500 - 500` arriving as 1e-13)
   * from printing a `VAT (0%) — ₱0.00` line.
   */
  const remainder = order.amount - itemsValue - printingCost;
  const remainderIsMoney = Math.abs(remainder) >= 0.005;
  /*
   * A stored whole-cart discount is money taken off the lines BEFORE the tax was
   * worked out, so the remainder above is the tax MINUS that discount. Adding it
   * back is what separates the two figures; with no stored discount this is
   * exactly the arithmetic this block has always done, so a pre-column order
   * prints as it did.
   */
  const cartDiscount = order.cartDiscount ?? 0;
  const taxableBase = Math.max(0, itemsValue - cartDiscount) + printingCost;
  const tax =
    cartDiscount > 0
      ? Math.max(0, remainder + cartDiscount)
      : remainder > 0 && remainderIsMoney
        ? remainder
        : 0;
  const discount =
    cartDiscount > 0 ? cartDiscount : remainder < 0 && remainderIsMoney ? -remainder : 0;
  const taxLabel =
    tax > 0 && taxableBase > 0 ? vatLabel((tax / taxableBase) * 100) : '';
  /*
   * The order's own payments, oldest first — the order they were handed over in.
   * The API returns them newest first, and the Payments block reads as a running
   * list of what came in, so the copy is sorted rather than printed backwards.
   */
  const orderPayments = (order.payments ?? [])
    .slice()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  /*
   * Change is read off the order's own payments, summed, and is **not** derived
   * from `order.amount - totalPaid`: that difference is also non-zero for an
   * order nobody has finished paying for, and printing it as change would tell a
   * customer they were owed money they still owe. Zero when the order carries no
   * payments — a job ticket built before this field existed prints unchanged.
   */
  const change = orderPayments.reduce((total, payment) => total + (payment.change ?? 0), 0);

  return {
    kind: 'order',
    reference: order.id,
    date: options.date ?? order.date,
    lines: lineItems.map((lineItem, index) => ({
      id: `${lineItem.itemId ?? lineItem.name}-${index}`,
      name: lineItem.name,
      qty: lineItem.quantity,
      /*
       * A line's own price when the order records a usable one, else the
       * order's average.
       *
       * The test is `> 0`, not `??`. `order_items.unit_price` is a non-null
       * column that older rows store as `0`, so `??` would let a stored zero
       * through and print "₱0.00" against a line on a ticket worth ₱95 — a
       * line that looks free. The average is the honest fallback here because
       * the order's own amount is what the customer was quoted; it keeps the
       * printed lines adding up to that amount.
       */
      unitPrice: lineItem.customerSupplied ? 0 : ((lineItem.unitPrice ?? 0) > 0 ? lineItem.unitPrice! : averageUnitPrice),
      designId: lineItem.designId ?? order.designId,
      // A job ticket shows the line discount too: it is part of what the
      // customer was quoted, and the totals below have already had it taken off.
      lineDiscount: lineItem.lineDiscount,
      // The process the shop floor runs for this line. The ticket is the paper
      // that reaches the press, so this is the field it exists for.
      printType: lineItem.printType,
      printSpecifications: printSpecificationsLabel({ printType: lineItem.printType, frontSize: lineItem.dtfFrontPrintSize, backSize: lineItem.dtfBackPrintSize, printSides: lineItem.printSides }),
      customerSupplied: lineItem.customerSupplied,
    })),
    totals: {
      // The order's own lines — the printed ITEMS block sums to this figure.
      subtotal: itemsValue,
      // Non-zero only when a cart-level discount took more off the lines than
      // the tax put on them; an order stores no discount of its own, so the
      // remainder line is where such a discount shows up on the paper.
      discount,
      printingCost,
      tax,
      taxLabel,
      total: order.amount,
    },
    payment: { method: 'Custom Order', settled: balanceDue <= 0 },
    customerName: order.customer,
    notes: order.notes,
    balance: {
      totalPaid,
      balanceDue,
      ...(change > 0 ? { change } : {}),
      /*
       * The rows the Payments block lists — omitted when there are none, so a
       * ticket for an order nobody has paid towards prints exactly as it did
       * before this field existed. Oldest first: that is the order the money
       * arrived in, and the API hands them back newest first.
       */
      ...(orderPayments.length > 0
        ? {
            payments: orderPayments.map((payment) => ({
              method: payment.method,
              amount: payment.amount,
            })),
          }
        : {}),
    },
  };
}
