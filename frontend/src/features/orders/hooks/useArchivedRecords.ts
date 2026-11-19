import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readListPages } from '../../../shared/api/readListPages';
import { emitDataChange } from '../../../shared/store/dataEvents';
import { useCatalog } from '../../../app/stores/useCatalogStore';
import { ordersApi } from '../api/ordersApi';
import { paymentsApi } from '../api/paymentsApi';
import type { PaymentTransaction } from '../api/paymentsApi';
import type { Order, Transaction } from '../types';
import { mapPaymentTransaction } from './usePOSTransactions';

/**
 * A record the archive can put back.
 *
 * Carries which endpoint will do it — a receipt and a job are restored by
 * different routes — so the caller's batch does not have to re-derive the kind
 * from the id at restore time.
 */
export interface RestorableRecord {
  kind: 'receipt' | 'order';
  id: string;
  branchId?: string;
}

export interface ArchivedRecordsController {
  /** Archived receipts, in the same shape the history table renders. */
  transactions: Transaction[];
  /** Archived jobs, shown alongside them. */
  orders: Order[];
  isLoading: boolean;
  error: string | null;
  /** Re-reads both halves of the archive. */
  refresh: () => Promise<void>;
  /**
   * Puts a record back on its list, and rejects if the server refuses.
   *
   * Rethrown rather than swallowed for the same reason `archiveTransaction` is:
   * the table restores a batch in a loop and has to name the rows that did not
   * come back.
   */
  restoreRecord: (record: RestorableRecord, branch?: string) => Promise<void>;
  /**
   * Erases a voided receipt from the archive for good, and rejects if the
   * server refuses.
   *
   * Rethrown rather than swallowed for the same reason `restoreRecord` is:
   * the table erases in a loop and has to name the rows that survived.
   *
   * The archive re-reads on success — the row has left this list entirely.
   * Nothing is announced, unlike a restore: a restore puts a record back on a
   * live list somebody else owns, while an erased receipt lands on no list.
   */
  deleteReceipt: (id: string, branch?: string) => Promise<void>;
}

/**
 * The archive: receipts and jobs that have been taken off their lists.
 *
 * ### Why this does not read through the stores
 *
 * `usePaymentStore` and `useOrderStore` are module-level singletons holding the
 * LIVE lists that the till, the board and the dashboard all read. Pointing either
 * of them at the archive would clobber what every other screen is showing, and
 * switching back would leave them refetching. The archive is a small,
 * self-contained read that nothing else subscribes to, so it owns its own state
 * here — and the two live stores stay exactly as they were.
 *
 * ### Why a restore announces a change
 *
 * A restored record has to reappear on the live list, and that list is somebody
 * else's state. Emitting the domain change is how the archive tells it, without
 * the two ever sharing a store.
 */
export function useArchivedRecords(branchScope?: string): ArchivedRecordsController {
  /*
   * The whole shelf, never the Inventory table's page — the same read the live
   * history makes (see `RetailSalesTable`). An archived receipt's lines are
   * mapped back onto their catalogue row here; with the table's page an item
   * on page two fell into `mapPaymentTransaction`'s "the catalogue no longer
   * carries it" fallback — the recorded unit price, a synthesised sku, no image
   * or category — so the archive's own copy of the same receipt carried
   * different line data than the live list's, depending on where the table was
   * paged. The catalogue is primed at sign-in, so this needs no loading form of
   * its own.
   */
  const { items: inventory } = useCatalog();
  const [result, setResult] = useState<{
    branchScope?: string;
    sales: PaymentTransaction[];
    orders: Order[];
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setIsLoading(true);
    setError(null);
    try {
      const [sales, jobs] = await Promise.all([
        readListPages((query) => paymentsApi.list({ ...query, archived: true, branch: branchScope }), controller.signal),
        readListPages((query) => ordersApi.list({ ...query, archived: true, branch: branchScope }), controller.signal),
      ]);
      if (!controller.signal.aborted) setResult({ branchScope, sales, orders: jobs });
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(caught instanceof Error ? caught.message : 'The archive could not be loaded.');
        controller.abort();
      }
    } finally {
      if (request.current === controller) setIsLoading(false);
    }
  }, [branchScope]);

  useEffect(() => {
    void load();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [load]);

  const restoreRecord = useCallback(
    async (record: RestorableRecord, branch?: string) => {
      if (record.kind === 'receipt') await paymentsApi.restore(record.id, branch);
      else await ordersApi.restore(record.id, branch);
      /*
       * Both halves of the archive are re-read, not just the restored row's: a
       * restore moves a record out of the archive, and the list it lands in is
       * owned by another store. The announcement is what tells that store to
       * refetch, so the record appears where the user expects it.
       */
      emitDataChange(record.kind === 'receipt' ? 'payments' : 'orders');
      await load();
    },
    [load],
  );

  /**
   * Erases a receipt, then re-reads the archive.
   *
   * The re-read is what takes the row off this screen — the same reason
   * `restoreRecord` re-reads, since both move a record out of the archive's
   * own window. What it deliberately does NOT do is announce a change: a
   * restore has to tell the live stores to pick the record up, while an
   * erased receipt lands on no list at all, so the event would be a refetch
   * for nothing.
   */
  const deleteReceipt = useCallback(
    async (id: string, branch?: string) => {
      await paymentsApi.remove(id, branch);
      await load();
    },
    [load],
  );

  const scopedResult = result?.branchScope === branchScope ? result : null;
  const transactions = useMemo(
    () => scopedResult?.sales.map((transaction) => mapPaymentTransaction(transaction, inventory)) ?? [],
    [scopedResult, inventory],
  );

  return { transactions, orders: scopedResult?.orders ?? [], isLoading, error, refresh: load, restoreRecord, deleteReceipt };
}
