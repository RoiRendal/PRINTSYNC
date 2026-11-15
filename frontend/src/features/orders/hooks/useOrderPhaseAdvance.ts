import { useCallback, useRef, useState } from 'react';
import { useOrders } from '../../../app/stores/useOrderStore';
import { readOrderConflict } from '../api/ordersApi';
import { ApiError } from '../../../shared/api/errors';
import { workPhases } from '../components/orders/PhaseProgress';
import { orderBalanceDue } from '../utils/orderBalance';
import { showErrorToast } from '../../../shared/lib/toast';
import type { Order } from '../types';

/**
 * Moving a job along the production board.
 *
 * This was `OrdersPage`'s own `updateOrderStatusByStep` until the order gained a
 * page of its own: the dialog and the page both move phases, and two copies of
 * the write would drift in the ways that cost money — the version token, the
 * double-click guard, the conflict sentence.
 *
 * The version token is the point. `order.updatedAt` is sent with the write, so a
 * phase change cannot land on top of an edit someone else made while the row was
 * on screen. The server refuses the stale write, and this hook says WHY — the
 * board has already moved under the user — rather than reporting a failure they
 * cannot act on.
 */
export interface OrderPhaseAdvance {
  /** Moves the order one phase along; resolves to the fresh order, or `null` when the move was refused. */
  advance: (order: Order, direction: -1 | 1, branch?: string) => Promise<Order | null>;
  /** Orders whose move has been sent but not yet answered. */
  pendingOrderIds: ReadonlySet<string>;
  /** The sentence describing the last refused move, or `null`. */
  error: string | null;
  dismissError: () => void;
}

export function useOrderPhaseAdvance(): OrderPhaseAdvance {
  const { updateOrder, refreshOrder, refresh } = useOrders();
  const [pendingOrderIds, setPendingOrderIds] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  /*
   * The guard is a REF, not the state above.
   *
   * State is read from the render that created this callback, so two clicks
   * dispatched before React re-renders would both see an empty set and both
   * send the same version — exactly the double write the guard exists to stop.
   * The ref is written synchronously, so the second call sees the first. The
   * state is still what the board renders from.
   */
  const inFlight = useRef<Set<string>>(new Set());

  const advance = useCallback(
    async (order: Order, direction: -1 | 1, branch?: string): Promise<Order | null> => {
      const currentIndex = workPhases.indexOf(order.status);
      if (currentIndex < 0) return null;
      const nextIndex = Math.max(0, Math.min(workPhases.length - 1, currentIndex + direction));
      if (nextIndex === currentIndex) return null;
      const nextStatus = workPhases[nextIndex];
      if (!nextStatus) return null;
      if (nextStatus === 'Delivered' && orderBalanceDue(order) > 0) {
        setError('Pay the remaining balance before moving this order to Delivered.');
        return null;
      }

      /*
       * The board applies this move the moment it is clicked, which makes a
       * second click on the same row much more tempting than it was when the row
       * sat unchanged until the server answered. A second click would send the
       * same `updatedAt` version twice, so the server would refuse the second
       * write and the board would report a conflict against the user's own first
       * click. Dropping the repeat while one is in flight is what prevents that.
       */
      if (inFlight.current.has(order.id)) return null;
      inFlight.current.add(order.id);
      setPendingOrderIds((previous) => new Set(previous).add(order.id));

      try {
        await updateOrder(order.id, { status: nextStatus }, order.updatedAt, branch);
        setError(null);
        return await refreshOrder(order.id);
      } catch (updateError) {
        // Worth saying out loud rather than only logging: the row the user
        // clicked was out of date, so their change was not applied — and now
        // that the phases move the moment they are clicked, the row visibly
        // springs back, which needs the reason attached to it.
        const conflict = readOrderConflict(updateError);
        const message = conflict
          ? `Someone else changed ${order.customer}'s order first, so this move was not applied. The board has been refreshed — check the current phase and try again.`
          : updateError instanceof ApiError
            ? updateError.message
            : 'The order status could not be updated.';
        setError(message);
        if (conflict) showErrorToast(message);
        // Show the other person's version rather than leaving stale phases on screen.
        await refresh();
        return null;
      } finally {
        inFlight.current.delete(order.id);
        setPendingOrderIds((previous) => {
          const next = new Set(previous);
          next.delete(order.id);
          return next;
        });
      }
    },
    [refresh, refreshOrder, updateOrder],
  );

  const dismissError = useCallback(() => setError(null), []);

  return { advance, pendingOrderIds, error, dismissError };
}
