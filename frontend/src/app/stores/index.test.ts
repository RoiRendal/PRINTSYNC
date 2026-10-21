// @vitest-environment node
/**
 * How the till's catalogue store is wired into the app.
 *
 * Three integration points, and all fail quietly if they are dropped:
 *
 *   1. `resetDataStores()` must clear the catalogue. A till session ends with
 *      sign-out like everything else, and the next user must not inherit the
 *      previous cashier's shelf.
 *   2. `loadDataStores()` must prime the catalogue at sign-in. The alert
 *      generator runs app-wide and watches the whole shelf from the first
 *      read; a session that never fetches it would have nothing to watch.
 *   3. An `inventory` domain change must revalidate the catalogue. A retail
 *      sale emits exactly that, and the stock figures on the till's tiles are
 *      what the cashier is selling against — a stale pill is a sale the server
 *      will refuse at the last step.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '../../features/inventory/types';
import { makeInventoryItem } from '../../test/fixtures';
import { loadDataStores, resetDataStores, revalidateDataDomains } from './index';
import { useCatalogStore } from './useCatalogStore';

const h = vi.hoisted(() => {
  const listAll = vi.fn<() => Promise<InventoryItem[]>>(() => Promise.resolve([]));
  // The collections `loadDataStores()` primes alongside the catalogue. They are
  // not under test here; they only need to answer so the sign-in path runs.
  const emptyPage = () => Promise.resolve({ data: [], total: 0, page: 1, limit: 20 });
  return { listAll, emptyPage };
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
  ordersApi: { list: () => h.emptyPage() },
}));

beforeEach(() => {
  resetDataStores();
  h.listAll.mockClear();
  h.listAll.mockResolvedValue([]);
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
