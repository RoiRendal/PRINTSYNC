import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrderCalendarAnchor, OrderCalendarEvent } from '@printsync/shared-types';
import { ApiError } from '../../../shared/api/errors';
import { subscribeToDataChanges } from '../../../shared/store/dataEvents';
import { ordersApi } from '../api/ordersApi';
import type { OrderStatus } from '../types';

/**
 * What the calendar needs from a date window.
 *
 * `from`/`to` are the first and last day of the **visible grid** (see
 * `shared/lib/calendar.ts`), so paging a month or changing the anchor is a
 * different window and a different read.
 */
export interface UseOrderCalendarOptions {
  from: string;
  to: string;
  anchor?: OrderCalendarAnchor;
  status?: OrderStatus;
  unpaid?: boolean;
  /** `'all'`, a branch id, or absent for the caller's own branch. */
  branch?: string;
  /** The dashboard's scheduling filters — the same three the list takes. */
  dueToday?: boolean;
  overdue?: boolean;
  openOnly?: boolean;
}

export interface OrderCalendarState {
  events: OrderCalendarEvent[];
  /** Jobs with no due date at all — invisible to a due-date calendar. */
  undated: { count: number; events: OrderCalendarEvent[] };
  /** No rows yet, so the grid should say it is loading rather than look empty. */
  isLoading: boolean;
  /** Rows on screen and a read in flight, so the grid should dim rather than blank. */
  isRefreshing: boolean;
  error: string | null;
  refresh: () => void;
}

/**
 * Reads the jobs inside a window, and re-reads when the window moves.
 *
 * ### Why this is not the orders store
 *
 * The store pages the newest 20 orders and is shared with the till; a calendar
 * asks a different question entirely ("every job between these two days") and
 * would corrupt that page if it wrote its answer into the same list. So the
 * calendar owns its own read.
 *
 * ### Why a request counter instead of an abort signal
 *
 * The API client's `get` takes no `AbortSignal`, and a stale month must not land
 * on a fresh grid — paging quickly would otherwise paint August over September
 * whenever August happened to answer last. Each request takes a ticket; only the
 * newest ticket is allowed to set state. The request itself still completes,
 * which is the honest cost of not plumbing a signal through the client.
 */
export function useOrderCalendar({
  from,
  to,
  anchor = 'due',
  status,
  unpaid,
  branch,
  dueToday,
  overdue,
  openOnly,
}: UseOrderCalendarOptions): OrderCalendarState {
  const [events, setEvents] = useState<OrderCalendarEvent[]>([]);
  const [undated, setUndated] = useState<{ count: number; events: OrderCalendarEvent[] }>({
    count: 0,
    events: [],
  });
  const [isFetching, setIsFetching] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  /** The newest request's ticket. Anything older is not allowed to paint. */
  const latestTicket = useRef(0);

  const refresh = useCallback(() => setReloadToken((token) => token + 1), []);

  /*
   * Staying fresh without owning a store.
   *
   * The window read is deliberately not the orders store (see above), which used
   * to leave this hook with no way to hear that the board had moved: another
   * workstation advancing a job to Delivered, or a reschedule confirmed in this
   * tab, changed the data underneath a grid that had already read it. The chips
   * then disagreed with the table until the reader happened to page or remount.
   *
   * `dataEvents` exists for exactly this case — its own doc names "ad-hoc hooks
   * subscribe in order to refetch their own endpoints" as one of the three reasons
   * the bus exists — and `useDataRevalidation` only ever revalidated the *stores*,
   * so nothing was watching for this reader.
   *
   * `orders` is the only domain that can change this answer. `inventory` and
   * `payments` ride along on some writes, but neither moves a job to a different
   * day, and refetching a window because a stock level changed would be noise.
   *
   * This also replaces the manual `refresh()` that used to follow a successful
   * reschedule: `updateOrder` emits `orders` itself, so the grid re-reads once,
   * from the same path as every other change, instead of twice.
   */
  useEffect(
    () =>
      subscribeToDataChanges((domains) => {
        if (domains.includes('orders')) setReloadToken((token) => token + 1);
      }),
    [],
  );

  useEffect(() => {
    const ticket = latestTicket.current + 1;
    latestTicket.current = ticket;
    let cancelled = false;

    setIsFetching(true);

    ordersApi
      .calendar({ from, to, anchor, status, unpaid, branch, dueToday, overdue, openOnly })
      .then((result) => {
        if (cancelled || ticket !== latestTicket.current) return;
        setEvents(result.events);
        setUndated(result.undated);
        setError(null);
        setHasLoaded(true);
      })
      .catch((thrown: unknown) => {
        if (cancelled || ticket !== latestTicket.current) return;
        /*
         * A failed read says so rather than showing an empty month. An empty
         * grid and an unread grid look identical, and only one of them means
         * "nothing is due".
         */
        setError(
          thrown instanceof ApiError
            ? thrown.message
            : 'The calendar could not be loaded. Please try again.',
        );
        setEvents([]);
        setUndated({ count: 0, events: [] });
        setHasLoaded(true);
      })
      .finally(() => {
        if (cancelled || ticket !== latestTicket.current) return;
        setIsFetching(false);
      });

    return () => {
      cancelled = true;
    };
  }, [from, to, anchor, status, unpaid, reloadToken]);

  return {
    events,
    undated,
    isLoading: isFetching && !hasLoaded,
    isRefreshing: isFetching && hasLoaded,
    error,
    refresh,
  };
}
