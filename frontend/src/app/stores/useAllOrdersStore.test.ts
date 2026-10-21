// @vitest-environment node
/**
 * The alert generator's own copy of the job board.
 *
 * It exists because the shared `useOrderStore` holds one page — the page the
 * Orders board is showing, narrowed by whatever status filter is on it — and the
 * notification generator runs on every screen, so it must be able to notice a
 * status move on a job nobody is looking at. What is pinned here is the read
 * behind that promise: the whole board arrives as one load, a failed read is
 * reported rather than swallowed, and the store plays by the same freshness
 * rules as every other list store (so a phase move can revalidate it through
 * the `orders` domain event without special-casing).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '../../features/orders/types';
import { makeOrder } from '../../test/fixtures';
import { useAllOrdersStore } from './useAllOrdersStore';

const h = vi.hoisted(() => {
  const listAll = vi.fn<() => Promise<Order[]>>(() => Promise.resolve([]));
  return { listAll };
});

vi.mock('../../features/orders/api/ordersApi', () => ({
  ordersApi: {
    // A plain function over a hoisted spy, never the spy itself: `restoreMocks`
    // resets a factory's mocks between tests, and a `listAll` that then
    // resolves to `undefined` would break every test that follows.
    listAll: () => h.listAll(),
  },
}));

afterEach(() => {
  useAllOrdersStore.getState().resetList();
  h.listAll.mockClear();
  h.listAll.mockResolvedValue([]);
});

describe('useAllOrdersStore — the whole board in one load', () => {
  it('puts every job of the read into items, with the full count as total', async () => {
    const board = Array.from({ length: 250 }, (_, index) => makeOrder({ id: `order-${index}` }));
    h.listAll.mockResolvedValue(board);

    await useAllOrdersStore.getState().fetchList();
    const state = useAllOrdersStore.getState();

    expect(state.items).toHaveLength(250);
    // The "one big page" envelope: total describes the whole read, not a slice
    // of it — a pager is never drawn from this store, but a total that
    // undercounted would be a lie dressed as bookkeeping.
    expect(state.total).toBe(250);
    expect(state.hasLoaded).toBe(true);
    expect(state.error).toBeNull();
  });

  it('loads once, however many sessions the generator runs in', async () => {
    h.listAll.mockResolvedValue([makeOrder()]);

    await useAllOrdersStore.getState().ensureLoaded();
    await useAllOrdersStore.getState().ensureLoaded();

    expect(h.listAll).toHaveBeenCalledTimes(1);
  });

  it('surfaces a failed read as a readable message and no items', async () => {
    h.listAll.mockRejectedValue(new Error('network down'));

    await useAllOrdersStore.getState().fetchList();
    const state = useAllOrdersStore.getState();

    expect(state.items).toEqual([]);
    expect(state.error).toBe('The job board could not be loaded.');
  });

  it('keeps the last good board when a background refresh fails', async () => {
    h.listAll.mockResolvedValue([makeOrder({ id: 'order-1' })]);
    await useAllOrdersStore.getState().fetchList();

    // A phase move reaches this store through forceRevalidate (the orders
    // domain event), and a refresh that times out must not blank the board the
    // generator is watching.
    h.listAll.mockRejectedValue(new Error('network down'));
    await useAllOrdersStore.getState().forceRevalidate();

    const state = useAllOrdersStore.getState();
    expect(state.items).toHaveLength(1);
    expect(state.error).toBeNull();
  });

  it('clears on reset, so a signed-out session leaves nothing behind', async () => {
    h.listAll.mockResolvedValue([makeOrder({ id: 'order-1' })]);
    await useAllOrdersStore.getState().fetchList();

    useAllOrdersStore.getState().resetList();

    expect(useAllOrdersStore.getState().items).toEqual([]);
    expect(useAllOrdersStore.getState().hasLoaded).toBe(false);
  });
});
