// @vitest-environment node
/**
 * How the till's catalogue store is wired into the app.
 *
 * Two integration points, and both fail quietly if they are dropped:
 *
 *   1. `resetDataStores()` must clear the catalogue. A till session ends with
 *      sign-out like everything else, and the next user must not inherit the
 *      previous cashier's shelf.
 *   2. An `inventory` domain change must revalidate the catalogue. A retail
 *      sale emits exactly that, and the stock figures on the till's tiles are
 *      what the cashier is selling against — a stale pill is a sale the server
 *      will refuse at the last step.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '../../features/inventory/types';
import { makeInventoryItem } from '../../test/fixtures';
import { resetDataStores, revalidateDataDomains } from './index';
import { useCatalogStore } from './useCatalogStore';

const h = vi.hoisted(() => {
  const listAll = vi.fn<() => Promise<InventoryItem[]>>(() => Promise.resolve([]));
  return { listAll };
});

vi.mock('../../features/inventory/api/inventoryApi', () => ({
  inventoryApi: {
    listAll: () => h.listAll(),
  },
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

  it('does not fetch the catalogue for a session that never opened the till', () => {
    revalidateDataDomains(['inventory'], { force: true });

    // `hasLoaded` is false, so the revalidator skips it — a staff member who
    // signs in and never visits the till must not pay for the till's read.
    // The call is synchronous inside the revalidator, so this asserts both
    // now and, by implication, after the fire-and-forget settles.
    expect(h.listAll).not.toHaveBeenCalled();
  });
});
