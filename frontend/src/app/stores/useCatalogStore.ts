import { useShallow } from 'zustand/react/shallow';
import { inventoryApi } from '../../features/inventory/api/inventoryApi';
import type { InventoryItem } from '../../features/inventory/types';
import { createListStore } from '../../shared/store/createListStore';

/**
 * The till's own copy of the catalogue: **every** stock item, not one page.
 *
 * The shared `useInventoryStore` deliberately holds the page the Inventory
 * table is showing — paging there rewrites `items`, which is correct for a
 * table and wrong for a till. A cashier ringing up a sale has to be able to
 * reach every item on the shelf, and the cart clamps quantities against the
 * catalogue, so a page-limited view would also let a line exceed the stock of
 * an item the store is not currently showing. This store therefore reads the
 * whole list through `inventoryApi.listAll()`, which pages until the table
 * ends.
 *
 * It is a `createListStore` like every other collection, so it inherits the
 * freshness machinery (`ensureLoaded`, `revalidate`, `forceRevalidate`) — and
 * because `DOMAIN_REVALIDATORS.inventory` revalidates it alongside the shared
 * store, a sale that emits an `inventory` change updates the stock figures on
 * the tiles without a page reload. It is primed at sign-in now:
 * `loadDataStores()` fetches it for every session, because the alert generator
 * (`useNotificationGenerator`) runs app-wide and watches the whole shelf — a
 * till that opens later finds the same read already done and pays nothing
 * extra for its own `ensureLoaded`.
 */
export const useCatalogStore = createListStore<InventoryItem>({
  // The envelope is synthesised from the full read: the whole list in one
  // "page". Nothing here renders a pager, so `page`/`limit` are bookkeeping.
  list: async () => {
    const items = await inventoryApi.listAll();
    return { data: items, total: items.length, page: 1, limit: items.length };
  },
  fallbackErrorMessage: 'The stock catalogue could not be loaded.',
});

/**
 * What the till (and only the till) reads: the whole catalogue, the state of
 * the read that fetched it, and the two entry points every list store offers.
 *
 * No pagination surface is exposed — this store has no pages. No writer either:
 * stock changes go through `useInventoryStore`'s actions, which emit the
 * `inventory` domain event this store revalidates on.
 */
export function useCatalog() {
  return useCatalogStore(
    useShallow((state) => ({
      items: state.items,
      isLoading: state.isLoading,
      error: state.error,
      refresh: state.refresh,
      ensureLoaded: state.ensureLoaded,
    })),
  );
}
