/**
 * The notification generator: what it speaks up about, and what it must not.
 *
 * Both halves watch a WHOLE-LIST read: the catalogue store for the shelf, the
 * whole-board store for the jobs. The point of these tests is that an item's or
 * a job's position on the Inventory/Orders table's page has no bearing on
 * whether its moves get reported. The shared `useInventoryStore` and
 * `useOrderStore` are deliberately exercised too: a move recorded on either
 * page alone must produce nothing, because a page is not what this hook
 * watches. If someone ever swaps a read back, the "ignores the … page" tests
 * fail.
 *
 * The second thing pinned here is restraint: the first sight of an item (the
 * sign-in read, a deleted item's return) is recorded silently, so a shop that
 * signs in with twenty-two low items gets no twenty-two bells. Only changes
 * ring — and the one change that must survive a sign-out round-trip (a move
 * made while nobody was watching) still does.
 */
import { act, renderHook } from '@testing-library/react';
import type { PaginatedResponse } from '@printsync/shared-types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '../../features/inventory/types';
import type { Order } from '../../features/orders/types';
import { makeInventoryItem, makeOrder } from '../../test/fixtures';
import { useNotificationGenerator } from './useNotificationGenerator';
import {
  resetDataStores,
  useAllOrdersStore,
  useCatalogStore,
  useInventoryStore,
  useOrderStore,
} from '../stores';

const h = vi.hoisted(() => {
  const listAll = vi.fn<() => Promise<InventoryItem[]>>(() => Promise.resolve([]));
  const inventoryList = vi.fn<(query?: unknown) => Promise<PaginatedResponse<InventoryItem>>>(
    () => Promise.resolve({ data: [], total: 0, page: 1, limit: 20 }),
  );
  const ordersList = vi.fn<(query?: unknown) => Promise<PaginatedResponse<Order>>>(
    () => Promise.resolve({ data: [], total: 0, page: 1, limit: 20 }),
  );
  // The whole-board read the generator actually watches. The read's own paging
  // is pinned in `ordersApi.test.ts`; here it only has to return a board.
  const ordersListAll = vi.fn<() => Promise<Order[]>>(() => Promise.resolve([]));
  const addNotification = vi.fn();
  // Boxed so the mocked provider can read the live value on every render —
  // a `let` could not cross the hoisting boundary the factory closure needs.
  const stockAlertsEnabled = { value: true };
  return { listAll, inventoryList, ordersList, ordersListAll, addNotification, stockAlertsEnabled };
});

vi.mock('../../features/inventory/api/inventoryApi', () => ({
  inventoryApi: {
    list: (query?: unknown) => h.inventoryList(query),
    listAll: () => h.listAll(),
  },
}));

vi.mock('../../features/orders/api/ordersApi', () => ({
  ordersApi: {
    list: (query?: unknown) => h.ordersList(query),
    listAll: () => h.ordersListAll(),
  },
}));

vi.mock('../providers/NotificationProvider', () => {
  // One stable wrapper, the way the provider's own `useCallback` keeps
  // `addNotification` referentially stable in the app.
  const addNotification = (n: unknown) => h.addNotification(n);
  return {
    useNotifications: () => ({
      addNotification,
      settings: { stockAlertsEnabled: h.stockAlertsEnabled.value, exportAlertsEnabled: true },
    }),
  };
});

beforeEach(() => {
  resetDataStores();
  h.listAll.mockClear();
  h.listAll.mockResolvedValue([]);
  h.inventoryList.mockClear();
  h.inventoryList.mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 });
  h.ordersList.mockClear();
  h.ordersList.mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 });
  h.ordersListAll.mockClear();
  h.ordersListAll.mockResolvedValue([]);
  h.addNotification.mockClear();
  h.stockAlertsEnabled.value = true;
});

/** Puts a whole shelf in front of the generator, the way a login read does. */
async function loadShelf(shelf: InventoryItem[]): Promise<void> {
  h.listAll.mockResolvedValue(shelf);
  await act(async () => {
    await useCatalogStore.getState().fetchList();
  });
}

/**
 * Puts jobs in front of the generator the way the whole-board read does — the
 * read this hook watches.
 */
async function loadBoard(orders: Order[]): Promise<void> {
  h.ordersListAll.mockResolvedValue(orders);
  await act(async () => {
    await useAllOrdersStore.getState().fetchList();
  });
}

/**
 * Puts jobs on the Orders board's own page — the read this hook must NOT be
 * watching. A decoy: whatever happens here is nobody's news.
 */
async function loadBoardPage(orders: Order[]): Promise<void> {
  h.ordersList.mockResolvedValue({ data: orders, total: orders.length, page: 1, limit: 20 });
  await act(async () => {
    await useOrderStore.getState().fetchList();
  });
}

const CRITICAL = { title: 'Stock Level Critical', type: 'stock', link: '/inventory' };

describe('useNotificationGenerator — stock alerts watch the whole shelf', () => {
  it('announces an item that drops to its reorder level, wherever it sits on the shelf', async () => {
    const filler = Array.from({ length: 24 }, (_, index) =>
      makeInventoryItem({ id: `filler-${index + 1}`, name: `Filler ${index + 1}`, stock: 100, reorderLevel: 20 }),
    );
    const vinyl = makeInventoryItem({ id: 'vinyl', name: 'Vinyl Roll', stock: 30, reorderLevel: 20 });
    // Twenty-five items: the vinyl is page two of the Inventory table.
    const shelf = [...filler, vinyl];

    renderHook(() => useNotificationGenerator());
    await loadShelf(shelf);
    expect(h.addNotification).not.toHaveBeenCalled();

    // The whole shelf drops below the line, not "the visible page".
    await loadShelf(shelf.map((item) => (item.id === 'vinyl' ? { ...item, stock: 15 } : item)));

    expect(h.addNotification).toHaveBeenCalledTimes(1);
    expect(h.addNotification).toHaveBeenCalledWith({
      ...CRITICAL,
      message: 'Vinyl Roll dropped to 15 units (reorder level: 20).',
    });
  });

  it('stays quiet while stock moves without crossing the line', async () => {
    renderHook(() => useNotificationGenerator());

    await loadShelf([makeInventoryItem({ id: 'paper', stock: 120, reorderLevel: 20 })]);
    await loadShelf([makeInventoryItem({ id: 'paper', stock: 90, reorderLevel: 20 })]);

    expect(h.addNotification).not.toHaveBeenCalled();
  });

  it('meets an item that is already low as a first sight, not as news', async () => {
    renderHook(() => useNotificationGenerator());

    // The sign-in read of a shelf that happens to hold low items. Announcing
    // each of them would ring one bell per low item — a shop with twenty-two
    // would empty the notification list for a state nobody just changed.
    await loadShelf([makeInventoryItem({ id: 'paper', stock: 10, reorderLevel: 20 })]);

    expect(h.addNotification).not.toHaveBeenCalled();
  });

  it('does not repeat itself when stock sinks further below the line', async () => {
    renderHook(() => useNotificationGenerator());

    await loadShelf([makeInventoryItem({ id: 'paper', stock: 25, reorderLevel: 20 })]);
    await loadShelf([makeInventoryItem({ id: 'paper', stock: 10, reorderLevel: 20 })]);
    await loadShelf([makeInventoryItem({ id: 'paper', stock: 5, reorderLevel: 20 })]);

    expect(h.addNotification).toHaveBeenCalledTimes(1);
  });

  it('announces again after a recovery and a second crossing', async () => {
    renderHook(() => useNotificationGenerator());

    await loadShelf([makeInventoryItem({ id: 'paper', stock: 25, reorderLevel: 20 })]);
    await loadShelf([makeInventoryItem({ id: 'paper', stock: 10, reorderLevel: 20 })]);
    await loadShelf([makeInventoryItem({ id: 'paper', stock: 30, reorderLevel: 20 })]);
    await loadShelf([makeInventoryItem({ id: 'paper', stock: 5, reorderLevel: 20 })]);

    expect(h.addNotification).toHaveBeenCalledTimes(2);
  });

  it('ignores the Inventory table\'s page entirely', async () => {
    renderHook(() => useNotificationGenerator());

    // The shared store is the table's page. A crossing recorded there is not
    // this generator's business — if the read ever swaps back to it, the
    // whole-shelf test above fails, and this one fails on its own terms.
    h.inventoryList.mockResolvedValue({
      data: [makeInventoryItem({ id: 'page-item', name: 'Table Only', stock: 30, reorderLevel: 20 })],
      total: 1,
      page: 1,
      limit: 20,
    });
    await act(async () => {
      await useInventoryStore.getState().fetchList();
    });
    h.inventoryList.mockResolvedValue({
      data: [makeInventoryItem({ id: 'page-item', name: 'Table Only', stock: 10, reorderLevel: 20 })],
      total: 1,
      page: 1,
      limit: 20,
    });
    await act(async () => {
      await useInventoryStore.getState().fetchList();
    });

    expect(h.addNotification).not.toHaveBeenCalled();
  });

  it('forgets an item the shelf no longer carries', async () => {
    const doomed = makeInventoryItem({ id: 'doomed', name: 'Doomed', stock: 30, reorderLevel: 20 });
    const survivor = makeInventoryItem({ id: 'survivor', name: 'Survivor', stock: 50, reorderLevel: 20 });

    renderHook(() => useNotificationGenerator());
    await loadShelf([doomed, survivor]);

    // Deleted: the shelf still carries something, so the missing id is really
    // gone and its memory can go with it.
    await loadShelf([survivor]);

    // A new item reuses the id at a level that would cross the old memory.
    // With the entry pruned this is a first sight; unpruned it would ring.
    await loadShelf([{ ...doomed, stock: 10 }, survivor]);

    expect(h.addNotification).not.toHaveBeenCalled();
  });

  it('keeps its memory through an empty read, so a move made while signed out still reports', async () => {
    renderHook(() => useNotificationGenerator());
    await loadShelf([makeInventoryItem({ id: 'ink', name: 'Ink', stock: 25, reorderLevel: 20 })]);
    expect(h.addNotification).not.toHaveBeenCalled();

    // Sign-out resets the catalogue. An empty read means "unknown", not
    // "everything was deleted" — wiping the memory here would swallow the
    // move below.
    await act(async () => {
      resetDataStores();
    });

    // Sign-in: the ink crossed the line while nobody was watching.
    await loadShelf([makeInventoryItem({ id: 'ink', name: 'Ink', stock: 15, reorderLevel: 20 })]);

    expect(h.addNotification).toHaveBeenCalledTimes(1);
    expect(h.addNotification).toHaveBeenCalledWith({
      ...CRITICAL,
      message: 'Ink dropped to 15 units (reorder level: 20).',
    });
  });

  it('stays silent while stock alerts are off, and does not replay them when back on', async () => {
    h.stockAlertsEnabled.value = false;
    const { rerender } = renderHook(() => useNotificationGenerator());

    await loadShelf([makeInventoryItem({ id: 'ink', name: 'Ink', stock: 10, reorderLevel: 20 })]);
    expect(h.addNotification).not.toHaveBeenCalled();

    h.stockAlertsEnabled.value = true;
    rerender();

    // The setting-off pass cleared the memory, so the shelf is met again as a
    // first sight: nothing that was low in the meantime is replayed.
    expect(h.addNotification).not.toHaveBeenCalled();
  });
});

describe('useNotificationGenerator — order status alerts', () => {
  it('records the first sight of an order without announcing it', async () => {
    renderHook(() => useNotificationGenerator());

    await loadBoard([makeOrder({ id: 'order-1', status: 'Pending' })]);

    expect(h.addNotification).not.toHaveBeenCalled();
  });

  it('announces a status move the moment it lands on the board', async () => {
    renderHook(() => useNotificationGenerator());

    await loadBoard([makeOrder({ id: 'order-1', status: 'Pending' })]);
    await loadBoard([makeOrder({ id: 'order-1', status: 'In Production' })]);

    expect(h.addNotification).toHaveBeenCalledTimes(1);
    expect(h.addNotification).toHaveBeenCalledWith({
      title: 'Order Status Updated',
      message: 'Order #order-1 for Ada Lovelace moved from "Pending" to "In Production".',
      type: 'order',
      link: '/orders',
    });
  });

  it('announces a move for a job that was never on the board\'s page', async () => {
    renderHook(() => useNotificationGenerator());

    // The whole board holds the job; the page the user is looking at does not.
    await loadBoard([makeOrder({ id: 'order-off-page', status: 'Pending' })]);
    await loadBoardPage([]);
    await loadBoard([makeOrder({ id: 'order-off-page', status: 'Ready for Pickup' })]);

    expect(h.addNotification).toHaveBeenCalledTimes(1);
    expect(h.addNotification).toHaveBeenCalledWith({
      title: 'Order Status Updated',
      message: 'Order #order-off-page for Ada Lovelace moved from "Pending" to "Ready for Pickup".',
      type: 'order',
      link: '/orders',
    });
  });

  it('ignores a move that happened only on the board\'s page', async () => {
    // The decoy half: a job that exists nowhere but the page the Orders board
    // is showing is not what this hook watches, and its moves are nobody's news.
    renderHook(() => useNotificationGenerator());

    await loadBoard([]);
    await loadBoardPage([makeOrder({ id: 'decoy-1', status: 'Pending' })]);
    await loadBoardPage([makeOrder({ id: 'decoy-1', status: 'Completed' })]);

    expect(h.addNotification).not.toHaveBeenCalled();
  });

  it('still reports a move made while the board was parked on another page', async () => {
    renderHook(() => useNotificationGenerator());

    await loadBoard([makeOrder({ id: 'order-1', status: 'Pending' })]);
    // The user pages away; the job moves in the meantime, unseen.
    await loadBoardPage([makeOrder({ id: 'other', status: 'Pending' })]);
    await loadBoard([makeOrder({ id: 'order-1', status: 'In Production' })]);

    expect(h.addNotification).toHaveBeenCalledTimes(1);
    expect(h.addNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Order Status Updated',
        message: 'Order #order-1 for Ada Lovelace moved from "Pending" to "In Production".',
      }),
    );
  });
});
