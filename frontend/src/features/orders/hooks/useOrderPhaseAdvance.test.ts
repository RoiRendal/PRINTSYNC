import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useOrderPhaseAdvance } from './useOrderPhaseAdvance';
import { ApiError } from '../../../shared/api/errors';
import { makeOrder } from '../../../test/fixtures';
import type { Order } from '../types';

/*
 * Moving a job along the board.
 *
 * This was `OrdersPage`'s own function until the order's page needed it too.
 * What it must keep — now that two screens call it — is the version token (a
 * move cannot land on top of someone else's edit), the in-flight guard (a second
 * click must not send the same version twice), and a sentence that says what
 * happened when the server refuses.
 */

const h = vi.hoisted(() => ({
  updateOrder: vi.fn(),
  refreshOrder: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('../../../app/stores/useOrderStore', () => ({
  useOrders: () => ({
    updateOrder: h.updateOrder,
    refreshOrder: h.refreshOrder,
    refresh: h.refresh,
  }),
}));

beforeEach(() => {
  h.updateOrder.mockReset();
  h.updateOrder.mockResolvedValue(undefined);
  h.refreshOrder.mockReset();
  h.refreshOrder.mockImplementation((id: string) => Promise.resolve(makeOrder({ id })));
  h.refresh.mockReset();
  h.refresh.mockResolvedValue(undefined);
});

describe('useOrderPhaseAdvance', () => {
  it('moves one phase on, sending the version the screen is showing', async () => {
    const { result } = renderHook(() => useOrderPhaseAdvance());
    const order = makeOrder({ status: 'Pending', updatedAt: '2026-10-20T01:00:00.000Z' });

    let fresh: Order | null = null;
    await act(async () => {
      fresh = await result.current.advance(order, 1);
    });

    // The version travels with the write, so the server can refuse a move based
    // on a row that has already changed.
    expect(h.updateOrder).toHaveBeenCalledWith(
      order.id,
      { status: 'In Production' },
      '2026-10-20T01:00:00.000Z',
    );
    expect(h.refreshOrder).toHaveBeenCalledWith(order.id);
    expect(fresh).not.toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('moves one phase back', async () => {
    const { result } = renderHook(() => useOrderPhaseAdvance());
    const order = makeOrder({ status: 'Designing' });

    await act(async () => {
      await result.current.advance(order, -1);
    });

    expect(h.updateOrder).toHaveBeenCalledWith(order.id, { status: 'In Production' }, order.updatedAt);
  });

  it('does not move past either end of the board', async () => {
    const { result } = renderHook(() => useOrderPhaseAdvance());

    await act(async () => {
      await result.current.advance(makeOrder({ status: 'Completed' }), 1);
      await result.current.advance(makeOrder({ status: 'Pending' }), -1);
    });

    expect(h.updateOrder).not.toHaveBeenCalled();
  });

  it('drops a second click while the first move is still in flight', async () => {
    const { result } = renderHook(() => useOrderPhaseAdvance());
    const order = makeOrder({ status: 'Pending' });
    // Held open, so the second call lands while the first is unanswered.
    h.updateOrder.mockReturnValue(new Promise<void>(() => {}));

    await act(async () => {
      void result.current.advance(order, 1);
      void result.current.advance(order, 1);
    });

    // One write, not two: the same version sent twice would be refused by the
    // server and reported as a conflict against the user's own first click.
    expect(h.updateOrder).toHaveBeenCalledTimes(1);
  });

  it('says a lost race in words, and re-reads the board', async () => {
    const { result } = renderHook(() => useOrderPhaseAdvance());
    const order = makeOrder({ status: 'Pending', customer: 'Ada Lovelace' });
    h.updateOrder.mockRejectedValue(
      new ApiError('conflict', 409, {
        error: {
          code: 'ORDER_CONFLICT',
          message: 'conflict',
          details: {
            orderId: order.id,
            expectedUpdatedAt: '2026-09-01T00:00:00.000Z',
            currentUpdatedAt: '2026-09-02T00:00:00.000Z',
          },
        },
      }),
    );

    let fresh: Order | null = null;
    await act(async () => {
      fresh = await result.current.advance(order, 1);
    });

    expect(fresh).toBeNull();
    expect(result.current.error).toContain("Someone else changed Ada Lovelace's order first");
    // The other person's version is shown rather than leaving stale phases up.
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it('reports any other refusal as a sentence, not as a stack trace', async () => {
    const { result } = renderHook(() => useOrderPhaseAdvance());
    h.updateOrder.mockRejectedValue(new ApiError('The order could not be saved.', 400));

    await act(async () => {
      await result.current.advance(makeOrder({ status: 'Pending' }), 1);
    });

    expect(result.current.error).toBe('The order could not be saved.');
  });
});
