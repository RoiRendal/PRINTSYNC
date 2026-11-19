import { useShallow } from 'zustand/react/shallow';
import { paymentsApi, type PaymentTransaction } from '../../features/orders/api/paymentsApi';
import { createListStore } from '../../shared/store/createListStore';
import { emitDataChange } from '../../shared/store/dataEvents';
import { readListPages } from '../../shared/api/readListPages';

interface PaymentActions {
  /** Reverses a sale. Voiding restores the stock the sale consumed, so the
   *  inventory domain is announced alongside the payment one. */
  voidTransaction: (id: string, branch?: string) => Promise<void>;
  /**
   * Erases a voided sale from the history.
   *
   * Not `voidTransaction` under another name: a void reverses the sale and keeps
   * the record, while this removes the receipt entirely — which is why the server
   * refuses anything not already voided.
   */
  deleteTransaction: (id: string, branch?: string) => Promise<void>;
  /**
   * Hides a receipt from the history without touching stock or revenue.
   *
   * Distinct from `deleteTransaction`: that one reverses the sale first, returning
   * its stock, which is right for a mistake and wrong for a real sale the shop is
   * tidying away.
   */
  archiveTransaction: (id: string, branch?: string) => Promise<void>;
  /** Shows a just-recorded sale immediately, before the next refetch lands. */
  prependTransaction: (transaction: PaymentTransaction) => void;
}

/**
 * The till's transaction history, as a store.
 *
 * `POSPage` used to call `paymentsApi` directly for this list — the only
 * component in the frontend that reached past the store layer (R11). It now goes
 * through here, which is what lets the `payments` domain finally have a real
 * revalidator instead of the no-op the bus used to call.
 *
 * Retail history pages and searches locally, including in its calendar view.
 */
export const usePaymentStore = createListStore<PaymentTransaction, PaymentActions, { branch?: string }>({
  list: async ({ branch }) => {
    const data = await readListPages((query) => paymentsApi.list({ ...query, branch }));
    return { data, total: data.length, page: 1, limit: data.length };
  },
  fallbackErrorMessage: 'Transactions could not be loaded.',

  actions: ({ mutateItems, setError, snapshot }) => ({
    voidTransaction: async (id, branch) => {
      try {
        const voided = await paymentsApi.void(id, branch);
        // `replaceItem` is a store action, not part of the action context; the
        // context exposes `mutateItems`, which is the supported way to rewrite a
        // row in place.
        mutateItems((items) => items.map((item) => (item.id === voided.id ? voided : item)));
        setError(null);
        // Voiding restores the stock the sale consumed, so both domains reread.
        emitDataChange('payments', 'inventory');
      } catch (error) {
        setError(error instanceof Error ? error.message : 'The transaction could not be voided.');
      }
    },

    prependTransaction: (transaction) => {
      const { hasLoaded, filters } = snapshot();
      if (!hasLoaded || (filters.branch !== 'all' && filters.branch !== transaction.branchId)) return;
      mutateItems((items) => [transaction, ...items.filter((item) => item.id !== transaction.id)]);
      setError(null);
    },

    /**
     * Rejections are **rethrown**, unlike `voidTransaction`'s.
     *
     * The caller is a bulk loop that has to say *which* receipts survived, and it
     * can only do that if each row's failure reaches it. Swallowing here — as the
     * void path does, because a void is observed by re-reading the row's status —
     * would leave the loop with nothing to report and the user with a dialog that
     * simply closed.
     *
     * Only `payments` is announced. Voiding already returned the stock, so
     * deleting a voided receipt moves no inventory.
     */
    deleteTransaction: async (id, branch) => {
      await paymentsApi.remove(id, branch);
      mutateItems((items) => items.filter((item) => item.id !== id));
      setError(null);
      emitDataChange('payments');
    },

    /**
     * The row leaves the list, and nothing else moves.
     *
     * Only `payments` is announced: no stock is returned (so inventory must not
     * refetch) and the sale still counts in reporting. Rejects per row, like
     * `deleteTransaction`, so a bulk run can name what survived.
     */
    archiveTransaction: async (id, branch) => {
      await paymentsApi.archive(id, branch);
      mutateItems((items) => items.filter((item) => item.id !== id));
      setError(null);
      emitDataChange('payments');
    },
  }),
});

/** Drop-in reader for the POS history. */
export function usePayments() {
  return usePaymentStore(
    useShallow((state) => ({
      transactions: state.items,
      error: state.error,
      isLoading: state.isLoading,
      branch: state.filters.branch,
      setFilters: state.setFilters,
      refresh: state.refresh,
      voidTransaction: state.voidTransaction,
      deleteTransaction: state.deleteTransaction,
      archiveTransaction: state.archiveTransaction,
    })),
  );
}
