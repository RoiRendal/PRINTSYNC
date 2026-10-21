// @vitest-environment node
/**
 * How the till's catalogue store and the alert generator's whole-board store
 * are wired into the app.
 *
 * Three integration points per store, and all fail quietly if they are dropped:
 *
 *   1. `resetDataStores()` must clear each. A session ends with sign-out like
 *      everything else, and the next user must not inherit the previous
 *      one's data.
 *   2. `loadDataStores()` must prime each at sign-in. The alert generator runs
 *      app-wide and watches the whole shelf and the whole board from the first
 *      read; a session that never fetches them would have nothing to watch.
 *   3. A domain change must revalidate each: `inventory` for the catalogue (a
 *      retail sale emits exactly that, and the stock figures on the till's
 *      tiles are what the cashier is selling against), `orders` for the board
 *      (a phase move is the write, and the generator must not go on watching a
 *      board the writer has already moved past).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '../../features/inventory/types';
import type { Order } from '../../features/orders/types';
import { makeInventoryItem, makeOrder } from '../../test/fixtures';
import { loadDataStores, resetDataStores, revalidateDataDomains } from './index';
import { useAllOrdersStore } from './useAllOrdersStore';
import { useCatalogStore } from './useCatalogStore';

const h = vi.hoisted(() => {
  const listAll = vi.fn<() => Promise<InventoryItem[]>>(() => Promise.resolve([]));
  const ordersListAll = vi.fn<() => Promise<Order[]>>(() => Promise.resolve([]));
  // The collections `loadDataStores()` primes alongside these two. They are
  // not under test here; they only need to answer so the sign-in path runs.
  const emptyPage = () => Promise.resolve({ data: [], total: 0, page: 1, limit: 20 });
  return { listAll, ordersListAll, emptyPage };
});

vi.mock('../../features/inventory/api/inventoryApi', () => ({
  inventoryApi: {
    listAll: () => h.listAll(),
  },
}));

vi.mock('../../features/customers/api/customersApi', () => ({
  customersApi: { list: () => h.emptyPage() },
}));

vi.mock('../../features/designs/api/designsApi', () => ({
  designsApi: { list: () => h.emptyPage() },
}));

vi.mock('../../features/orders/api/ordersApi', () => ({
  ordersApi: {
    list: () => h.emptyPage(),
    listAll: () => h.ordersListAll(),
  },
}));

beforeEach(() => {
  resetDataStores();
  h.listAll.mockClear();
  h.listAll.mockResolvedValue([]);
  h.ordersListAll.mockClear();
  h.ordersListAll.mockResolvedValue([]);
});

describe('stores/index — the catalogue store\'s wiring', () => {
  it('clears a loaded catalogue when the session ends', async () => {
    h.listAll.mockResolvedValue([makeInventoryItem({ id: 'item-1' })]);
    await useCatalogStore.getState().fetchList();
    expect(useCatalogStore.getState().items).toHaveLength(1);

    resetDataStores();

    expect(useCatalogStore.getState().items).toEqual([]);
    expect(useCatalogStore.getState().hasLoaded).toBe(false);
  });

  it('revalidates the catalogue on an inventory change, once the till has loaded it', async () => {
    h.listAll.mockResolvedValue([makeInventoryItem({ id: 'item-1' })]);
    await useCatalogStore.getState().fetchList();
    expect(h.listAll).toHaveBeenCalledTimes(1);

    // What a committed retail sale emits — and the stock it just moved.
    h.listAll.mockResolvedValue([makeInventoryItem({ id: 'item-1', stock: 7 })]);
    revalidateDataDomains(['inventory'], { force: true });

    // The revalidation is fire-and-forget by design; the figure it fetched is
    // what has to land on the tile.
    await vi.waitFor(() =>
      expect(useCatalogStore.getState().items[0]?.stock).toBe(7),
    );
  });

  it('primes the catalogue at sign-in, because the alert generator watches the whole shelf', async () => {
    h.listAll.mockResolvedValue([makeInventoryItem({ id: 'item-1' })]);
    loadDataStores(false);

    // The generator is mounted app-wide; without the priming line it would sit
    // on an empty shelf until someone opened the till and never report a move
    // that happened first.
    await vi.waitFor(() => expect(useCatalogStore.getState().hasLoaded).toBe(true));
    expect(useCatalogStore.getState().items).toHaveLength(1);
    expect(h.listAll).toHaveBeenCalledTimes(1);
  });

  it('still skips the catalogue revalidation when nothing has loaded it', () => {
    revalidateDataDomains(['inventory'], { force: true });

    // A store the session never loaded — here, after the sign-out reset — is
    // left alone rather than fetched on the bus's behalf.
    expect(h.listAll).not.toHaveBeenCalled();
  });
});

describe('stores/index — the whole-board store\'s wiring', () => {
  it('clears a loaded board when the session ends', async () => {
    h.ordersListAll.mockResolvedValue([makeOrder({ id: 'order-1' })]);
    await useAllOrdersStore.getState().fetchList();
    expect(useAllOrdersStore.getState().items).toHaveLength(1);

    resetDataStores();

    expect(useAllOrdersStore.getState().items).toEqual([]);
    expect(useAllOrdersStore.getState().hasLoaded).toBe(false);
  });

  it('revalidates the board on an orders change, once the generator has loaded it', async () => {
    h.ordersListAll.mockResolvedValue([makeOrder({ id: 'order-1', status: 'Pending' })]);
    await useAllOrdersStore.getState().fetchList();
    expect(h.ordersListAll).toHaveBeenCalledTimes(1);

    // What a phase move emits — and the status it just wrote.
    h.ordersListAll.mockResolvedValue([makeOrder({ id: 'order-1', status: 'In Production' })]);
    revalidateDataDomains(['orders'], { force: true });

    await vi.waitFor(() =>
      expect(useAllOrdersStore.getState().items[0]?.status).toBe('In Production'),
    );
  });

  it('primes the board at sign-in, because the generator watches the whole board', async () => {
    h.ordersListAll.mockResolvedValue([makeOrder({ id: 'order-1' })]);
    loadDataStores(false);

    await vi.waitFor(() => expect(useAllOrdersStore.getState().hasLoaded).toBe(true));
    expect(useAllOrdersStore.getState().items).toHaveLength(1);
    expect(h.ordersListAll).toHaveBeenCalledTimes(1);
  });

  it('still skips the board revalidation when nothing has loaded it', () => {
    revalidateDataDomains(['orders'], { force: true });

    expect(h.ordersListAll).not.toHaveBeenCalled();
  });
});
