import { describe, expect, it } from 'vitest';

import {
  documentFromOrder,
  documentFromSale,
  documentFromTransaction,
  vatLabel,
} from './printableDocument';
import { makeCartItem, makeTotals } from '../../../test/fixtures';
import type { CartItem, Order, Transaction } from '../types';

/**
 * The mappers are where a document can lie about money.
 *
 * A retail receipt that prints "Balance Due" for a sale that was paid in full,
 * or a custom job that prints "Paid via Cash" for money nobody collected, are
 * both worse than a blank page — the customer reads them as a record. So these
 * tests are written around *what the paper asserts*, not around shapes.
 *
 * `now` is injected rather than mocked so the assertions are about behaviour and
 * not about the clock.
 */

const FIXED_DATE = new Date('2026-09-17T09:30:00.000Z');

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ORD-000123',
    customer: 'Acme Trading',
    item: 'Business Cards',
    lineItems: [],
    quantity: 500,
    status: 'Pending',
    date: '2026-09-15T02:00:00.000Z',
    updatedAt: '2026-09-15T02:00:00.000Z',
    amount: 5000,
    totalPaid: 0,
    balanceDue: 0,
    notes: '',
    isCustom: true,
    ...overrides,
  };
}

function makeTransaction(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 'TRX-ABCD1234',
    date: '2026-09-16T04:00:00.000Z',
    items: [makeCartItem({ price: 100, qty: 2 })],
    subtotal: 200,
    discount: 0,
    vatRatePercent: 12,
    tax: 24,
    total: 224,
    paymentMethod: 'Cash',
    // An anonymous walk-in is the unremarkable default for a counter sale.
    customer: '',
    ...overrides,
  };
}

describe('a retail sale is a settled receipt', () => {
  it('is labelled as a receipt and states the payment was taken', () => {
    const document = documentFromSale({
      cart: [makeCartItem({ price: 100, qty: 2 })],
      totals: makeTotals(),
      paymentMethod: 'Card',
      now: FIXED_DATE,
    });

    expect(document.kind).toBe('receipt');
    expect(document.payment).toEqual({ method: 'Card', settled: true });
    // A counter sale has no balance — nothing is owed on a paid receipt.
    expect(document.balance).toBeUndefined();
  });

  it('prices each line from the cart, not from the cart total', () => {
    const cart: CartItem[] = [
      makeCartItem({ id: 'a', name: 'Glossy Paper', price: 25.5, qty: 4 }),
      makeCartItem({ id: 'b', name: 'Ink Cartridge', price: 900, qty: 1 }),
    ];
    const document = documentFromSale({
      cart,
      totals: makeTotals({ subtotal: 1002, tax: 120.24, total: 1122.24 }),
      paymentMethod: 'Cash',
      now: FIXED_DATE,
    });

    expect(document.lines.map((line) => line.unitPrice)).toEqual([25.5, 900]);
    expect(document.lines.map((line) => line.qty)).toEqual([4, 1]);
  });
});

describe('a custom job is never presented as paid', () => {
  it('becomes an order document when the sale carries an order id', () => {
    const document = documentFromSale({
      cart: [makeCartItem({ price: 5000, qty: 1 })],
      totals: makeTotals({ subtotal: 5000, tax: 600, total: 5600 }),
      // Even though the till's toggle said Cash, an order id means this is a job.
      paymentMethod: 'Cash',
      customerName: 'Acme Trading',
      orderId: 'ORD-000123',
      now: FIXED_DATE,
    });

    expect(document.kind).toBe('order');
    expect(document.payment.method).toBe('Custom Order');
    // The single most important assertion in this file: no money was collected
    // at the till, so the document must not claim any was.
    expect(document.payment.settled).toBe(false);
    expect(document.reference).toBe('ORD-000123');
    expect(document.customerName).toBe('Acme Trading');
  });
});

describe('a recorded sale is labelled by what it was, not by the current screen', () => {
  it('reprints a past cash sale as a settled receipt', () => {
    const document = documentFromTransaction(makeTransaction());

    expect(document.kind).toBe('receipt');
    expect(document.payment).toEqual({ method: 'Cash', settled: true });
    expect(document.reference).toBe('TRX-ABCD1234');
  });

  it('reprints a past custom order as an unpaid order summary', () => {
    const document = documentFromTransaction(
      makeTransaction({ id: 'ORD-000123', paymentMethod: 'Custom Order', tax: 0, vatRatePercent: 0 }),
    );

    // This is the bug the whole change exists to prevent: a historical custom
    // order reprinted while the terminal sits in Retail must still come out as
    // an order summary, because the *record* says so.
    expect(document.kind).toBe('order');
    expect(document.payment.method).toBe('Custom Order');
    expect(document.payment.settled).toBe(false);
  });

  it('derives the VAT rate when the record does not carry one', () => {
    const document = documentFromTransaction(
      makeTransaction({ subtotal: 200, discount: 0, tax: 24, vatRatePercent: undefined }),
    );

    expect(document.totals.taxLabel).toBe('VAT (12%)');
  });
});

describe('a job ticket carries the money still owed', () => {
  it('reports the balance from the order itself', () => {
    const document = documentFromOrder(makeOrder({ amount: 5000, totalPaid: 2000, balanceDue: 3000 }));

    expect(document.kind).toBe('order');
    expect(document.balance).toEqual({ totalPaid: 2000, balanceDue: 3000 });
    expect(document.payment.settled).toBe(false);
  });

  it('marks a fully paid job as settled', () => {
    const document = documentFromOrder(makeOrder({ amount: 5000, totalPaid: 5000, balanceDue: 0 }));

    expect(document.payment.settled).toBe(true);
    expect(document.balance?.balanceDue).toBe(0);
  });

  it('falls back to amount minus paid when the API omits a balance', () => {
    const document = documentFromOrder(makeOrder({ amount: 5000, totalPaid: 1500, balanceDue: undefined }));

    // Never `NaN`, and never silently zero — a ticket that understates what is
    // owed is how a shop hands over goods it was not paid for.
    expect(document.balance?.balanceDue).toBe(3500);
  });

  it('treats an order with no payments at all as fully outstanding', () => {
    const document = documentFromOrder(makeOrder({ amount: 5000, totalPaid: undefined, balanceDue: undefined }));

    expect(document.balance).toEqual({ totalPaid: 0, balanceDue: 5000 });
  });

  /*
   * Change is read off the order's own payments and never derived from the
   * difference between value and paid. Those two are not the same number: an
   * order that is simply unpaid has a non-zero difference and no change at all,
   * so a slip that printed the difference as change would tell a customer they
   * were owed money they still owe.
   */
  it('prints the change given, summed across the order’s payments', () => {
    const document = documentFromOrder(
      makeOrder({
        amount: 2300,
        totalPaid: 2300,
        balanceDue: 0,
        payments: [
          { id: 'p1', orderId: 'o1', amount: 1000, method: 'Cash', notes: '', change: 0, createdAt: '2026-10-01T00:00:00Z' },
          { id: 'p2', orderId: 'o1', amount: 1300, method: 'Cash', notes: '', change: 200, createdAt: '2026-10-02T00:00:00Z' },
        ],
      }),
    );

    // Applied is still the order's own total — the change is *beside* it.
    expect(document.balance?.totalPaid).toBe(2300);
    expect(document.balance?.change).toBe(200);
  });

  it('omits the change line entirely when nothing was given back', () => {
    const document = documentFromOrder(makeOrder({ amount: 500, totalPaid: 500, balanceDue: 0, payments: [] }));

    // Absent, not zero: an ordinary ticket has to print exactly as it did before
    // this field existed.
    expect(document.balance).not.toHaveProperty('change');
  });

  /*
   * The Payments block used to print "No payment collected at the till." over
   * an `Amount Paid ₱200.00`, because nothing carried the payments down to the
   * paper. The block now lists them — the method and the amount, oldest first,
   * which is the order the money arrived in and the order the API hands them
   * back in reverse.
   */
  it('lists the order’s payments for the Payments block to print', () => {
    const document = documentFromOrder(
      makeOrder({
        amount: 2300,
        totalPaid: 1500,
        balanceDue: 800,
        payments: [
          { id: 'p2', orderId: 'o1', amount: 500, method: 'Card', notes: '', change: 0, createdAt: '2026-10-02T00:00:00Z' },
          { id: 'p1', orderId: 'o1', amount: 1000, method: 'Cash', notes: '', change: 0, createdAt: '2026-10-01T00:00:00Z' },
        ],
      }),
    );

    expect(document.balance?.payments).toEqual([
      { method: 'Cash', amount: 1000 },
      { method: 'Card', amount: 500 },
    ]);
  });

  it('carries no payments for an order nobody has paid towards', () => {
    const document = documentFromOrder(makeOrder({ payments: [] }));

    // Absent, not an empty array: a ticket for an unpaid job has to print
    // exactly as it did before the block learned to list them.
    expect(document.balance).not.toHaveProperty('payments');
  });

  it('does not read an unpaid difference as change', () => {
    // ₱5,000 owed, ₱1,500 paid, no payment carried any change. The ₱3,500
    // difference is a debt, not money owed back.
    const document = documentFromOrder(
      makeOrder({
        amount: 5000,
        totalPaid: 1500,
        balanceDue: 3500,
        payments: [
          { id: 'p1', orderId: 'o1', amount: 1500, method: 'Cash', notes: '', change: 0, createdAt: '2026-10-01T00:00:00Z' },
        ],
      }),
    );

    expect(document.balance?.change).toBeUndefined();
  });

  it('splits a multi-item job across its line items', () => {
    const document = documentFromOrder(
      makeOrder({
        item: 'Business Cards, Flyers',
        quantity: 600,
        amount: 6000,
        lineItems: [
          { name: 'Business Cards', quantity: 500, unitPrice: 4, lineDiscount: 0 },
          { name: 'Flyers', quantity: 100, unitPrice: 40, lineDiscount: 0 },
        ],
      }),
    );

    expect(document.lines.map((line) => line.name)).toEqual(['Business Cards', 'Flyers']);
    // A line price, when the order records one, is what prints — an average
    // across lines would misstate each one even though the total matched.
    expect(document.lines.map((line) => line.unitPrice)).toEqual([4, 40]);
  });

  it('spreads a single value across lines when the order has no line prices', () => {
    const document = documentFromOrder(
      makeOrder({ item: 'Business Cards, Flyers', quantity: 600, amount: 6000, lineItems: undefined }),
    );

    // 6000 / 600 units = 10 a unit, so each generated line balances the order.
    expect(document.lines).toHaveLength(2);
    expect(document.lines.every((line) => line.unitPrice === 10)).toBe(true);
    expect(document.lines.reduce((sum, line) => sum + line.unitPrice * line.qty, 0)).toBe(6000);
  });
});

describe('a stored zero price is not a free item', () => {
  it('falls back to the order average rather than printing ₱0.00', () => {
    // Real data does this: `order_items.unit_price` is non-null and older rows
    // hold 0. A `??` guard lets the zero through and the ticket shows a line
    // that appears free on an order worth ₱95.20.
    const document = documentFromOrder(
      makeOrder({
        amount: 95.2,
        quantity: 1,
        lineItems: [{ name: 'Acrylic Keychain', quantity: 1, unitPrice: 0, lineDiscount: 0 }],
      }),
    );

    expect(document.lines[0].unitPrice).toBe(95.2);
  });

  it('keeps a real price even when it differs from the average', () => {
    const document = documentFromOrder(
      makeOrder({
        amount: 1400,
        quantity: 100,
        lineItems: [
          { name: 'Cards', quantity: 50, unitPrice: 4, lineDiscount: 0 },
          { name: 'Flyers', quantity: 50, unitPrice: 24, lineDiscount: 0 },
        ],
      }),
    );

    expect(document.lines.map((line) => line.unitPrice)).toEqual([4, 24]);
    expect(document.lines.reduce((sum, line) => sum + line.unitPrice * line.qty, 0)).toBe(1400);
  });
});

describe('a reversed sale reprints as reversed', () => {
  it('marks a voided transaction', () => {
    const document = documentFromTransaction(makeTransaction({ status: 'voided' }));

    // The counter reprints a voided sale to prove which one was reversed. If the
    // paper does not say so, it reads as a live receipt.
    expect(document.voided).toBe(true);
  });

  it('leaves a completed sale unmarked', () => {
    expect(documentFromTransaction(makeTransaction({ status: 'completed' })).voided).toBe(false);
    expect(documentFromTransaction(makeTransaction({ status: undefined })).voided).toBe(false);
  });
});

describe('the tax line only appears when there is tax to show', () => {
  it('formats a whole rate without a trailing decimal', () => {
    expect(vatLabel(12)).toBe('VAT (12%)');
  });

  it('rounds a rate derived from stored amounts', () => {
    // 24 / 200 * 100 is 11.999999999999998 in floating point. Printing that on a
    // receipt would be absurd.
    expect(vatLabel(11.999999999999998)).toBe('VAT (12%)');
  });

  it('drops the line entirely at a zero rate', () => {
    expect(vatLabel(0)).toBe('');
    expect(vatLabel(Number.NaN)).toBe('');
  });
});

describe('the printing charge and process', () => {
  it('prints the charge from the till and the process on its line', () => {
    const document = documentFromSale({
      cart: [makeCartItem({ id: 'a', name: 'Jersey', price: 500, qty: 1, printType: 'dtf' })],
      // 500 items + 350 printing, taxed at 12%: 850 + 102.
      totals: makeTotals({ subtotal: 500, afterDiscount: 500, printingCost: 350, tax: 102, total: 952 }),
      paymentMethod: 'Cash',
      customerName: 'Acme Trading',
      orderId: 'ORD-000123',
      now: FIXED_DATE,
    });

    expect(document.totals.printingCost).toBe(350);
    expect(document.lines[0]?.printType).toBe('dtf');
    // The block has to add up: items + charge + tax = total.
    expect(document.totals.subtotal + 350 + document.totals.tax).toBe(document.totals.total);
  });

  it('prints nothing extra when the sale carries no charge and no process', () => {
    const document = documentFromSale({
      cart: [makeCartItem({ price: 100, qty: 2 })],
      totals: makeTotals(),
      paymentMethod: 'Cash',
      now: FIXED_DATE,
    });

    expect(document.totals.printingCost).toBe(0);
    expect(document.lines[0]?.printType).toBeUndefined();
  });

  /*
   * An order stores one figure — `amount` — and it includes the charge. The
   * ticket splits it back out so the printed block adds up; an order that
   * printed the whole amount as its subtotal AND a charge beneath it would be
   * showing the customer two totals.
   */
  it('splits an order into items plus charge on the job ticket', () => {
    const document = documentFromOrder(
      makeOrder({
        amount: 850,
        printingCost: 350,
        lineItems: [{ name: 'Jersey', quantity: 1, unitPrice: 500, printType: 'sublimation' }],
      }),
    );

    expect(document.totals.printingCost).toBe(350);
    expect(document.totals.subtotal).toBe(500);
    expect(document.totals.total).toBe(850);
    expect(document.totals.subtotal + 350).toBe(document.totals.total);
    expect(document.lines[0]?.printType).toBe('sublimation');
  });

  it('leaves an order written before the charge printed exactly as it was', () => {
    const document = documentFromOrder(makeOrder({ amount: 500, printingCost: undefined }));

    expect(document.totals.printingCost).toBe(0);
    expect(document.totals.subtotal).toBe(500);
    expect(document.totals.total).toBe(500);
  });

  it('keeps a printing charge out of the fallback line price', () => {
    // A legacy order: no line prices, so each line falls back to the order's
    // average. That average is the ITEMS value — a line must not be priced as if
    // it carried a share of the printing service.
    const document = documentFromOrder(
      makeOrder({
        amount: 850,
        printingCost: 350,
        quantity: 2,
        lineItems: [{ name: 'Jersey', quantity: 2, unitPrice: 0 }],
      }),
    );

    expect(document.lines[0]?.unitPrice).toBe(250);
  });

  it('reprints a custom-order row with its charge', () => {
    const document = documentFromTransaction(
      makeTransaction({
        subtotal: 500,
        printingCost: 350,
        total: 850,
        paymentMethod: 'Custom Order',
        items: [makeCartItem({ name: 'Jersey', price: 500, qty: 1, printType: 'dtf' })],
      }),
    );

    expect(document.totals.printingCost).toBe(350);
    expect(document.totals.subtotal + 350).toBe(document.totals.total);
    expect(document.lines[0]?.printType).toBe('dtf');
  });
});

/*
 * The job ticket's totals block has to add up — on the paper, where a customer
 * reads it as the record of what they were charged.
 *
 * Every order is rung up at the till, and the checkout sends `amount: total`
 * off the cart, whose total is `net + tax`. The ticket used to split only the
 * printing charge out and leave the VAT inside the subtotal, so a sheet showed
 * ₱770.00 of goods under a ₱862.40 subtotal with no line to explain the ₱92.40 —
 * and disagreed with the counter receipt for the same sale, which showed the
 * VAT line. These tests pin the split the till itself performs.
 */
describe('a job ticket splits the quoted amount the way the till did', () => {
  it('prints the VAT instead of folding it into the subtotal', () => {
    // The order that surfaced this: one shirt at ₱770, quoted ₱862.40 by a till
    // running 12% VAT, ₱200 already paid.
    const document = documentFromOrder(
      makeOrder({
        amount: 862.4,
        totalPaid: 200,
        balanceDue: 662.4,
        quantity: 1,
        lineItems: [
          { name: 'Single Sports T-Shirt (White)', quantity: 1, unitPrice: 770, lineDiscount: 0 },
        ],
      }),
    );

    expect(document.totals.subtotal).toBe(770);
    expect(document.totals.tax).toBeCloseTo(92.4, 2);
    expect(document.totals.taxLabel).toBe('VAT (12%)');
    expect(document.totals.total).toBe(862.4);
    // The block adds up…
    expect(document.totals.subtotal + document.totals.tax).toBeCloseTo(document.totals.total, 2);
    // …and the printed ITEMS block sums to the printed subtotal.
    expect(
      document.lines.reduce((sum, line) => sum + line.unitPrice * line.qty, 0),
    ).toBe(document.totals.subtotal);
  });

  it('taxes the printing charge with the goods, as the cart did', () => {
    // ₱1,400 of goods + ₱250 of printing = ₱1,650 net, taxed at 12%: ₱198.
    const document = documentFromOrder(
      makeOrder({
        amount: 1848,
        printingCost: 250,
        quantity: 2,
        lineItems: [
          { name: 'Jersey', quantity: 1, unitPrice: 1000, printType: 'dtf' },
          { name: 'Shorts', quantity: 1, unitPrice: 400 },
        ],
      }),
    );

    expect(document.totals.subtotal).toBe(1400);
    expect(document.totals.printingCost).toBe(250);
    expect(document.totals.tax).toBeCloseTo(198, 2);
    // 198 / 1650 — the charge is inside the taxable base, so the derived rate is
    // the shop's 12% and not 14.1%.
    expect(document.totals.taxLabel).toBe('VAT (12%)');
    expect(document.totals.total).toBe(1848);
  });

  it('prints the money a cart-level discount took off as a discount', () => {
    // An order stores no discount of its own, so the only place a cart-level
    // discount can show up is the gap between the lines and the quoted total.
    // Printing the gap as what it is is what keeps the block adding up.
    const document = documentFromOrder(
      makeOrder({
        amount: 800,
        quantity: 1,
        lineItems: [{ name: 'Banner', quantity: 1, unitPrice: 1000, lineDiscount: 0 }],
      }),
    );

    expect(document.totals.discount).toBe(200);
    expect(document.totals.tax).toBe(0);
    expect(document.totals.subtotal - document.totals.discount).toBe(document.totals.total);
  });

  it('separates a stored cart discount from the VAT instead of folding one into the other', () => {
    // ₱500 of goods, ₱100 off the whole cart, 8% on the ₱400 that remains: ₱32
    // of VAT and a ₱432 quote. The gap between the lines and the total is only
    // ₱32 — reading it as the discount alone would hide the tax, and reading it
    // as the tax alone would put the discount on the paper as 6.4% VAT.
    const document = documentFromOrder(
      makeOrder({
        amount: 432,
        vatRate: 8,
        cartDiscount: 100,
        quantity: 1,
        lineItems: [{ name: 'Jersey', quantity: 1, unitPrice: 500, lineDiscount: 0 }],
      }),
    );

    expect(document.totals.subtotal).toBe(500);
    expect(document.totals.discount).toBe(100);
    expect(document.totals.tax).toBeCloseTo(32, 2);
    expect(document.totals.taxLabel).toBe('VAT (8%)');
    expect(document.totals.total).toBe(432);
    // The block still adds up: goods − discount + tax = what was quoted.
    expect(
      document.totals.subtotal - document.totals.discount + document.totals.tax,
    ).toBeCloseTo(document.totals.total, 2);
  });

  it('prints nothing extra when the amounts leave nothing to explain', () => {
    // A priced line whose order carries no VAT and no charge — the legacy shape
    // — must not grow a `VAT (0%) — ₱0.00` line.
    const document = documentFromOrder(
      makeOrder({
        amount: 500,
        lineItems: [{ name: 'Cards', quantity: 1, unitPrice: 500, lineDiscount: 0 }],
      }),
    );

    expect(document.totals.tax).toBe(0);
    expect(document.totals.taxLabel).toBe('');
    expect(document.totals.discount).toBe(0);
    expect(document.totals.subtotal).toBe(document.totals.total);
  });
});
