import type { InventoryItem } from '../inventory/types';
// Bound locally as well as re-exported below: `CartItem` names the union, and a
// re-export alone does not bring the name into this file's scope.
import type { DtfBackPrintSize, DtfFrontPrintSize, PrintSides, PrintType } from '@printsync/shared-types';

// The order contract lives in `@printsync/shared-types` — `Order`, `OrderStatus`,
// `OrderLineItem`, `CreateOrder` and `UpdateOrder` are re-exported from there so the
// version token (`updatedAt`) can never be silently dropped by a local re-copy.
// `OrderStatusCount` and `OrdersSummary` join them for the same reason: the
// Workspace's counts are a server result, and a local copy of the shape would let
// the page and the endpoint disagree without anything failing. The types below are
// frontend-only: the POS basket, the till's transaction row, and the checkout
// method union.
export type {
  OrderLineItem,
  OrderStatus,
  Order,
  OrderStatusCount,
  OrdersSummary,
  WorklistOrder,
  LowStockItem,
  CreateOrder,
  UpdateOrder,
  PaymentMethod,
  PrintType,
  DtfFrontPrintSize,
  DtfBackPrintSize,
  PrintSides,
} from '@printsync/shared-types';

export interface CartItem extends InventoryItem {
  qty: number;
  isCustom?: boolean;
  /** This garment belongs to the customer and must not reserve shop stock. */
  customerSupplied?: boolean;
  designId?: string;
  notes?: string;
  /**
   * What the catalogue said this line's rate was when it was staged.
   *
   * `price` is the line's LIVE rate — the till can override it per line, and
   * both checkout paths send it as `unitPrice`. Keeping the catalogue value
   * alongside is what lets the item-details surface say "this was overridden"
   * and offer a way back. Without it an override is invisible and irreversible,
   * and a cashier who mistypes a rate has no way to notice or undo it.
   *
   * Client-only: it is never sent. The stored order carries `unitPrice`, which
   * is the overridden figure — the right thing to persist.
   */
  cataloguePrice?: number;
  /**
   * Discount applied to this line alone, in currency.
   *
   * Part of the GRAND discount, not a separate deduction: `useCartTotals` adds
   * the line discounts to the cart-level one and the sale RPC checks that the
   * grand total covers them. That is the model the database enforces — see
   * `20260930000200_sale_customer_and_line_discounts.sql` — so a line discount
   * can never be claimed without being taken off the total.
   */
  lineDiscount?: number;
  /** Whether the quantity based discount is applied to this cart line. */
  quantityDiscountEnabled?: boolean;
  /** Whether a custom-order line earns one free unit per configured quantity. Retail lines disable this. */
  buy12Get1Enabled?: boolean;
  /** Keeps the 101+ custom rate available while the discount is toggled off. */
  customDiscountPercent?: number;
  /**
   * The apparel printing charge for this line, in currency.
   *
   * Per line, alongside the print type: one job can mix a sublimated jersey and
   * a DTF-printed shirt, and each line carries its own cost. The order's figure
   * is the sum of these, computed by the RPC, so it can never disagree with the
   * lines it came from.
   */
  printingCost?: number;
  /**
   * Which apparel printing process this line runs on, or absent for a line that
   * is not printed.
   *
   * Held per line, not per cart, because one job can carry a sublimated jersey
   * and a DTF-printed shirt. It travels to the order RPC inside the line item,
   * which is what makes the process survive a reopen — a value held only in the
   * browser would vanish the moment the order was loaded again.
   */
  printType?: PrintType;
  dtfFrontPrintSize?: DtfFrontPrintSize;
  dtfBackPrintSize?: DtfBackPrintSize;
  printSides?: PrintSides;
}

export interface Transaction {
  id: string;
  /** Branch that owns this record; present on API reads. */
  branchId?: string;
  date: string;
  items: CartItem[];
  subtotal: number;
  discount?: number;
  vatRatePercent?: number;
  tax: number;
  total: number;
  /**
   * The apparel printing charge on a custom-order row, in currency.
   *
   * Present only on the rows this app synthesises from an order — a retail sale
   * has no printing step, so the API's own transaction rows never carry it. The
   * row's `subtotal` is the items value, so `subtotal + printingCost` is the
   * order's amount, which is what a reprint has to add up to.
   */
  printingCost?: number;
  paymentMethod: 'Cash' | 'Card' | 'Custom Order';
  /**
   * Who the sale was for.
   *
   * Carried through from the contract rather than looked up, because the server
   * stores it on the sale itself (`not null default ''`): a blank value means a
   * walk-in, never "unknown". The Retail Sales list shows it in its own column,
   * and a custom order synthesises it from the order it came from.
   */
  customer: string;
  status?: 'completed' | 'voided';
}

export interface OrderPaymentRecord {
  id: string;
  orderId: string;
  amount: number;
  method: 'Cash' | 'Card' | 'Other';
  notes: string;
  createdAt: string;
}
