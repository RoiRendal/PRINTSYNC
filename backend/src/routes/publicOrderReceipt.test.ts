import assert from 'node:assert/strict';
import test from 'node:test';
import type { OrderPayment } from '../modules/orderPayments/orderPayments.service.js';
import type { OrderRecord } from '../modules/orders/orders.service.js';
import { publicOrderReceipt } from './publicOrderReceipt.js';

test('builds staff-formatted receipt data while withholding internal notes, design names and payment actors', () => {
  const order = {
    id: 'ce579737-723b-4823-b28f-51ed46b06f34',
    branchId: 'balayan',
    customer: 'Fixture Customer',
    item: 'Team shirt',
    lineItems: [{ name: 'Team shirt', designName: 'Internal design name', quantity: 2, unitPrice: 250, lineDiscount: 25, printType: 'dtf' as const, dtfFrontPrintSize: 'a4' as const }],
    quantity: 2,
    status: 'In Transit' as const,
    date: '2026-09-15',
    updatedAt: '2026-09-20T12:00:00Z',
    amount: 500,
    totalPaid: 250,
    balanceDue: 250,
    notes: 'Internal production note',
    isCustom: true,
    printingCost: 20,
    cartDiscount: 10,
  } satisfies OrderRecord;
  const payments = [{
    id: 'payment-1', orderId: order.id, amount: 250, method: 'Cash' as const,
    notes: 'Internal payment note', createdBy: 'staff-1', change: 5, createdAt: '2026-09-16T12:00:00Z',
  }] satisfies OrderPayment[];

  const receipt = publicOrderReceipt(order, payments, {
    businessName: 'Legacy Company Name - Balayan',
    address: 'Balayan, Batangas',
    currencySymbol: '$',
  });

  const receiptPayment = receipt.order.payments[0];
  const receiptLine = receipt.order.lineItems[0];
  assert.ok(receiptPayment);
  assert.ok(receiptLine);
  assert.equal(receipt.order.id, order.id);
  assert.equal(receipt.order.notes, '');
  assert.equal('createdBy' in receiptPayment, false);
  assert.equal(receiptPayment.notes, '');
  assert.equal(receiptLine.dtfFrontPrintSize, 'a4');
  assert.equal('designName' in receiptLine, false);
  assert.equal(receipt.branding.businessName, 'IC Printing Services');
  assert.equal(receipt.branding.currencySymbol, '₱');
  assert.equal(receipt.branding.address, 'Balayan, Batangas');
});
