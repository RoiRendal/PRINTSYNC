import { useShallow } from 'zustand/react/shallow';
import { ordersApi } from '../../features/orders/api/ordersApi';
import type { Order } from '../../features/orders/types';
import { createListStore } from '../../shared/store/createListStore';

/**
 * The whole job board, not one page of it.
 *
 * The shared `useOrderStore` deliberately holds the page the Orders board is
 * showing — paging there rewrites `items`, and its `status` filter narrows the
 * list server-side. Both are correct for a table and wrong for a watcher that
 * must not depend on what the user is looking at. The notification generator
 * (`useNotificationGenerator`) is exactly that: it runs on every screen and
 * announces a job's status move, so a job sitting on page two of the board —
 * or filtered out of the page by a status search — used to be invisible until
 * somebody paged it into view, and invisible for good to a user who never did.
 *
 * This store therefore reads the whole board through `ordersApi.listAll()`,
 * the same whole-list read the catalogue store gives shelf items. It is a
 * `createListStore`, so it inherits the freshness machinery — and
 * `DOMAIN_REVALIDATORS.orders` revalidates it alongside the paged store, so a
 * phase move (or any job write) updates it without a page reload. It is primed
 * at sign-in, because the generator cannot report a change it never saw a
 * first version of.
 */
export const useAllOrdersStore = createListStore<Order>({
  // The envelope is synthesised from the full read: the whole board in one
  // "page". Nothing here renders a pager, so `page`/`limit` are bookkeeping.
  list: async () => {
    const items = await ordersApi.listAll();
    return { data: items, total: items.length, page: 1, limit: items.length };
  },
  fallbackErrorMessage: 'The job board could not be loaded.',
});

/**
 * What the alert generator reads: every job on the board, the state of the read
 * that fetched it, and the two entry points every list store offers.
 *
 * No pagination surface and no writer: job writes go through
 * `useOrderStore`'s actions, which emit the `orders` domain event this store
 * revalidates on.
 */
export function useAllOrders() {
  return useAllOrdersStore(
    useShallow((state) => ({
      items: state.items,
      isLoading: state.isLoading,
      error: state.error,
      refresh: state.refresh,
      ensureLoaded: state.ensureLoaded,
    })),
  );
}
