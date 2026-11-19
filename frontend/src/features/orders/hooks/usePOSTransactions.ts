import { useEffect, useMemo } from 'react';
import { usePayments, usePaymentStore } from '../../../app/stores/usePaymentStore';
import { useAuthStore } from '../../../app/stores/useAuthStore';
import type { InventoryItem } from '../../inventory/types';
import type { PaymentTransaction } from '../api/paymentsApi';
import type { Transaction } from '../types';

/**
 * Turns a raw server transaction into the shape the history table renders.
 *
 * Pure function of its inputs on purpose — it is tested on its own, and the
 * checkout flow reuses the *same* mapping both when a sale is first recorded and
 * when one is reconciled after a dropped response, so a sale and its reprint can
 * never disagree about what was sold.
 *
 * The only thing it cannot recover is an item the catalogue no longer carries;
 * rather than drop the line it synthesises one from the server's own figures, so
 * the row still adds up.
 */
export function mapPaymentTransaction(
  transaction: PaymentTransaction,
  inventory: InventoryItem[],
): Transaction {
  return {
    id: transaction.id,
    branchId: transaction.branchId,
    date: transaction.date,
    items: transaction.items.map((item) => {
      const inventoryItem = inventory.find((candidate) => candidate.id === item.itemId);
      return inventoryItem
        ? { ...inventoryItem, qty: item.quantity }
        : ({
            id: item.itemId ?? `transaction-${item.name}`,
            sku: item.itemId ?? `transaction-${item.name}`,
            name: item.name,
            description: '',
            category: '',
            stock: 0,
            reorderLevel: 0,
            price: item.unitPrice,
            // The catalogue row is gone, so there is no cost to recover; the
            // field is required by the contract and zero is the honest value.
            costPrice: 0,
            // A sale LINE carries no unit — `uom` lives on the inventory item,
            // which is exactly the row that is missing here. 'pc' is the
            // column's own default, so the synthesised line reads the same as a
            // real one created before units existed.
            uom: 'pc',
            // `null`, not `undefined`: `imageUrl` is a nullable column, and a
            // key set to `undefined` would vanish from the JSON round-trip.
            imageUrl: null,
            createdAt: transaction.date,
            updatedAt: transaction.date,
            qty: item.quantity,
          } satisfies Transaction['items'][number]);
    }),
    subtotal: transaction.subtotal,
    discount: transaction.discount > 0 ? transaction.discount : undefined,
    vatRatePercent:
      transaction.subtotal > transaction.discount
        ? (transaction.tax / (transaction.subtotal - transaction.discount)) * 100
        : 0,
    tax: transaction.tax,
    total: transaction.total,
    paymentMethod: transaction.paymentMethod,
    // Carried through, not dropped: the history table names the sale's customer
    // in its own column, and a record that arrived without the field would show
    // every named sale as a walk-in.
    customer: transaction.customer,
    status: transaction.status,
  };
}

export interface UsePOSTransactionsOptions {
  /** Used to put a price and a category back on a line the record only names. */
  inventory: InventoryItem[];
  branchScope?: string;
}

export interface POSTransactionsController {
  transactions: Transaction[];
  error: string | null;
  isLoading: boolean;
  refresh: () => Promise<void>;
  /** Reverses a recorded sale. Voiding restores the stock it consumed. */
  voidTransaction: (id: string, branch?: string) => Promise<void>;
  /**
   * Erases a voided sale from the history.
   *
   * Distinct from `voidTransaction`, and it rejects rather than reporting through
   * the store: the retail table deletes in a loop and has to name the rows that
   * failed. See `deleteTransaction` in `usePaymentStore`.
   */
  deleteTransaction: (id: string, branch?: string) => Promise<void>;
  /**
   * Hides a receipt from the history without touching stock or revenue.
   *
   * Distinct from `deleteTransaction`, which reverses the sale first and returns
   * its stock — right for a mistake, wrong for a real sale being tidied away.
   */
  archiveTransaction: (id: string, branch?: string) => Promise<void>;
}

/**
 * The till's transaction history.
 *
 * Reads from `usePaymentStore` rather than calling `paymentsApi` directly — the
 * one place `POSPage` reached past the store layer (R11). Mapping happens here,
 * not in the store, because it needs the catalogue and the store must stay
 * endpoint-shaped. Sales are prepended optimistically so the history updates the
 * instant a till commits, and the central `payments` revalidator reconciles the
 * full list after its staleness window — which is why this hook no longer
 * subscribes to the bus itself.
 */
export function usePOSTransactions({ inventory, branchScope }: UsePOSTransactionsOptions): POSTransactionsController {
  const { transactions: raw, error, isLoading, branch, setFilters, refresh, voidTransaction, deleteTransaction, archiveTransaction } = usePayments();
  const ownBranch = useAuthStore((state) => state.currentUser?.branchId ?? undefined);
  const hasAllBranches = useAuthStore((state) => state.currentUser?.canViewAllBranches);
  const requestedBranch = branchScope ?? ownBranch ?? (hasAllBranches ? 'all' : undefined);

  useEffect(() => {
    const store = usePaymentStore.getState();
    if (store.filters.branch !== requestedBranch) store.resetList();
    void setFilters({ branch: requestedBranch });
  }, [requestedBranch, setFilters]);

  const transactions = useMemo(
    () => branch === requestedBranch ? raw.map((transaction) => mapPaymentTransaction(transaction, inventory)) : [],
    [raw, inventory, branch, requestedBranch],
  );

  return { transactions, error, isLoading, refresh, voidTransaction, deleteTransaction, archiveTransaction };
}
