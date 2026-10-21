import { useEffect, useRef } from 'react';
import { useCatalog } from '../stores/useCatalogStore';
import { useOrders } from '../stores/useOrderStore';
import { useNotifications } from '../providers/NotificationProvider';

/**
 * Watches the shelf and the job board, and raises a notification whenever
 * something the user cares about *changes*.
 *
 * The shelf is read through the catalogue store — the same whole-shelf read the
 * till sells from — and never through `useInventory`, which holds only the page
 * the Inventory table happens to be showing. That distinction is the whole point
 * of this hook: it runs in the background on every screen, so paging the table
 * (or never opening it) must not narrow what it watches. Until the catalogue
 * store existed, an item that dropped below its reorder level while it sat on
 * page two was invisible here until someone paged it into view — and invisible
 * for good to a user who never did.
 *
 * Only changes are announced. The first sight of an item — the sign-in read, or
 * the return of an item that had been deleted — records its level silently:
 * announcing every item that is already below its reorder level would empty the
 * notification list into a flood the moment a shop signs in (a shelf with
 * twenty-two low items would ring twenty-two bells for a state nobody changed).
 * What rings is the news: "this one just crossed the line".
 *
 * The order half still watches the board's current page, because the orders
 * store has no whole-list read to give it; see the note on the second effect.
 */
export function useNotificationGenerator() {
  const { items } = useCatalog();
  const { orders } = useOrders();
  const { addNotification, settings } = useNotifications();

  const prevStockRef = useRef<Record<string, number>>({});
  const prevOrderStatusesRef = useRef<Record<string, string>>({});

  // Stock level alerts
  useEffect(() => {
    if (!settings.stockAlertsEnabled) {
      // Clear the memory with the setting, so switching alerts back on cannot
      // look like "everything moved while you were gone": the shelf is then
      // met as a first sight and re-seeded silently.
      prevStockRef.current = {};
      return;
    }

    const prevStock = prevStockRef.current;

    /*
     * Forget items that are no longer on the shelf.
     *
     * The catalogue is the whole collection, so an entry whose id the shelf no
     * longer carries describes a deleted item; keeping it would grow the map
     * for as long as the session lasts. An empty read is the one case that
     * must NOT prune: `resetList()` — sign-out — empties `items`, and an empty
     * read means "unknown", not "nothing left". Wiping the memory there would
     * silently swallow every move that happened while nobody was signed in,
     * which is exactly the change a returning cashier should be told about.
     */
    if (items.length > 0) {
      const onShelf = new Set(items.map((item) => item.id));
      for (const id of Object.keys(prevStock)) {
        if (!onShelf.has(id)) delete prevStock[id];
      }
    }

    for (const item of items) {
      const prev = prevStock[item.id];

      if (prev !== undefined && prev > item.reorderLevel && item.stock <= item.reorderLevel) {
        // Stock just dropped to or below reorder level
        addNotification({
          title: 'Stock Level Critical',
          message: `${item.name} dropped to ${item.stock} units (reorder level: ${item.reorderLevel}).`,
          type: 'stock',
          link: '/inventory',
        });
      }

      prevStock[item.id] = item.stock;
    }
  }, [items, settings.stockAlertsEnabled, addNotification]);

  // Order status alerts
  useEffect(() => {
    /*
     * This map is deliberately never pruned, unlike the stock map above, and
     * the reason is the source: `orders` is the board's current page, not the
     * whole board. Paging there rewrites the list, so an off-page job's last
     * known status is what keeps a move made in the meantime reportable —
     * paging back to it still says it moved. Pruning would keep the map the
     * size of one page and lose that. The two maps look alike and behave
     * differently because their sources are different; closing the order-side
     * gap needs a whole-board read for orders, the way the catalogue store
     * gave inventory one.
     */
    const prevStatuses = prevOrderStatusesRef.current;

    for (const order of orders) {
      const prevStatus = prevStatuses[order.id];

      if (prevStatus && prevStatus !== order.status) {
        addNotification({
          title: 'Order Status Updated',
          message: `Order #${order.id} for ${order.customer} moved from "${prevStatus}" to "${order.status}".`,
          type: 'order',
          link: '/orders',
        });
      }

      prevStatuses[order.id] = order.status;
    }
  }, [orders, addNotification]);
}
