// @vitest-environment node
/**
 * The till's catalogue store.
 *
 * It exists because the shared `useInventoryStore` holds one page — the page
 * the Inventory table is showing — and the till must be able to sell every
 * item on the shelf. What is pinned here is the read behind that promise:
 * the whole list arrives as one load, a failed read is reported rather than
 * swallowed, and the store plays by the same freshness rules as every other
 * list store (so the sale path can revalidate it through the `inventory`
 * domain event without special-casing).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '../../features/inventory/types';
import { makeInventoryItem } from '../../test/fixtures';
import { useCatalogStore } from './useCatalogStore';

const h = vi.hoisted(() => {
  const listAll = vi.fn<() => Promise<InventoryItem[]>>(() => Promise.resolve([]));
  return { listAll };
});

vi.mock('../../features/inventory/api/inventoryApi', () => ({
  inventoryApi: {
    // A plain function over a hoisted spy, never the spy itself: `restoreMocks`
    // resets a factory's mocks between tests, and a `listAll` that then
    // resolves to `undefined` would break every test that follows.
    listAll: () => h.listAll(),
  },
}));

afterEach(() => {
  useCatalogStore.getState().resetList();
  h.listAll.mockClear();
  h.listAll.mockResolvedValue([]);
});

describe('useCatalogStore — the whole shelf in one load', () => {
  it('puts every item of the read into items, with the full count as total', async () => {
    const shelf = Array.from({ length: 250 }, (_, index) => makeInventoryItem({ id: `item-${index}` }));
    h.listAll.mockResolvedValue(shelf);

    await useCatalogStore.getState().fetchList();
    const state = useCatalogStore.getState();

    expect(state.items).toHaveLength(250);
    // The "one big page" envelope: total describes the whole read, not a
    // slice of it — a pager is never drawn from this store, but a total that
    // undercounted would be a lie dressed as bookkeeping.
    expect(state.total).toBe(250);
    expect(state.hasLoaded).toBe(true);
    expect(state.error).toBeNull();
  });

  it('loads once, however many times the till is opened in a session', async () => {
    h.listAll.mockResolvedValue([makeInventoryItem()]);

    await useCatalogStore.getState().ensureLoaded();
    await useCatalogStore.getState().ensureLoaded();

    expect(h.listAll).toHaveBeenCalledTimes(1);
  });

  it('surfaces a failed read as a readable message and no items', async () => {
    h.listAll.mockRejectedValue(new Error('network down'));

    await useCatalogStore.getState().fetchList();
    const state = useCatalogStore.getState();

    expect(state.items).toEqual([]);
    expect(state.error).toBe('The stock catalogue could not be loaded.');
  });

  it('keeps the last good catalogue when a background refresh fails', async () => {
    h.listAll.mockResolvedValue([makeInventoryItem({ id: 'item-1' })]);
    await useCatalogStore.getState().fetchList();

    // The sale path reaches this store through forceRevalidate (the inventory
    // domain event), and a refresh that times out must not blank the grid the
    // cashier is selling from.
    h.listAll.mockRejectedValue(new Error('network down'));
    await useCatalogStore.getState().forceRevalidate();

    const state = useCatalogStore.getState();
    expect(state.items).toHaveLength(1);
    expect(state.error).toBeNull();
  });

  it('clears on reset, so a signed-out session leaves nothing behind', async () => {
    h.listAll.mockResolvedValue([makeInventoryItem({ id: 'item-1' })]);
    await useCatalogStore.getState().fetchList();

    useCatalogStore.getState().resetList();

    expect(useCatalogStore.getState().items).toEqual([]);
    expect(useCatalogStore.getState().hasLoaded).toBe(false);
  });
});
