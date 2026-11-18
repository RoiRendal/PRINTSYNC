import type { OrderPayment } from '../modules/orderPayments/orderPayments.service.js';
import type { OrderRecord } from '../modules/orders/orders.service.js';
import { DEFAULT_BUSINESS_DISPLAY_NAME, DEFAULT_CURRENCY_SYMBOL } from '@printsync/shared-types';

export interface PublicReceiptBranding {
  businessName: string;
  address: string;
  currencySymbol: string;
}

/** Build the same order document data used by staff receipts without exposing internal notes or actors. */
export function publicOrderReceipt(order: OrderRecord, payments: OrderPayment[], branding: PublicReceiptBranding) {
  return {
    order: {
      id: order.id,
      customer: order.customer,
      item: order.item,
      lineItems: order.lineItems.map((line) => ({
        itemId: line.itemId,
        customerSupplied: line.customerSupplied ?? false,
        name: line.name,
        quantity: line.quantity,
        designId: line.designId,
        unitPrice: line.unitPrice,
        lineDiscount: line.lineDiscount ?? 0,
        printType: line.printType,
        dtfFrontPrintSize: line.dtfFrontPrintSize,
        dtfBackPrintSize: line.dtfBackPrintSize,
        printSides: line.printSides,
      })),
      quantity: order.quantity,
      status: order.status,
      date: order.date,
      updatedAt: order.updatedAt,
      amount: order.amount,
      totalPaid: order.totalPaid,
      balanceDue: order.balanceDue,
      ...(order.designId ? { designId: order.designId } : {}),
      // Internal production notes stay outside the public tracking response.
      notes: '',
      isCustom: order.isCustom,
      printingCost: order.printingCost ?? 0,
      ...(order.cartDiscount !== undefined ? { cartDiscount: order.cartDiscount } : {}),
      payments: payments.map((payment) => ({
        id: payment.id,
        orderId: payment.orderId,
        amount: payment.amount,
        method: payment.method,
        notes: '',
        change: payment.change,
        createdAt: payment.createdAt,
      })),
    },
    branding: {
      businessName: DEFAULT_BUSINESS_DISPLAY_NAME,
      address: branding.address,
      currencySymbol: DEFAULT_CURRENCY_SYMBOL,
    },
  };
}
