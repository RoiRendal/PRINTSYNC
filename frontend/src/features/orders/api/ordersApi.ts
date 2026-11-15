import { apiClient, type ApiClient } from '../../../shared/api/client';
import { ApiError, readApiErrorBody } from '../../../shared/api/errors';
import type { OrderCalendar, OrderCalendarAnchor, OrderConflictDetails, PaginatedResponse } from '@printsync/shared-types';
import type { CreateOrder, Order, OrderStatus, UpdateOrder } from '../types';

/**
 * Reads the conflict context off a refused order save.
 *
 * The API answers a lost race with `409 ORDER_CONFLICT` and both versions, so the
 * UI can say what happened and pull the other person's edit. Returns `null` for
 * every other failure, letting the caller fall back to the generic message rather
 * than mistaking an unrelated error for a conflict.
 */
export function readOrderConflict(error: unknown): OrderConflictDetails | null {
  const body = readApiErrorBody(error);
  if (!body || body.code !== 'ORDER_CONFLICT') return null;

  const details = body.details;
  if (!details || typeof details !== 'object') return null;

  const candidate = details as Record<string, unknown>;
  if (
    typeof candidate.orderId !== 'string' ||
    typeof candidate.expectedUpdatedAt !== 'string' ||
    typeof candidate.currentUpdatedAt !== 'string'
  ) {
    return null;
  }

  return {
    orderId: candidate.orderId,
    expectedUpdatedAt: candidate.expectedUpdatedAt,
    currentUpdatedAt: candidate.currentUpdatedAt,
  };
}

/**
 * The orders list's domain filter, declared next to the request that sends it.
 *
 * `status` travels as the `status` query parameter, which the server applies
 * (`GET /orders?status=…`) — so the envelope's `total` counts *matching* orders
 * rather than the whole table, and pagination cannot lie about how many match.
 * An absent `status` means "every status"; there is deliberately no `'All'`
 * member, because the server would reject it as an unknown status.
 *
 * ### The three scheduling filters (2026-10-24)
 *
 * `dueToday`, `overdue` and `openOnly` are **booleans here and literal tokens on
 * the wire** — `?due=today`, `?overdue=true`, `?open=true` — for the same reason
 * `archived` and `unpaid` are: a boolean `false` would serialize as the string
 * `"false"`, which the server rejects, and `list()` spreads this type straight
 * into the query string. They are translated below, never spread.
 *
 * They exist because the Workspace's three new tiles are links: a count is only
 * worth showing if the list behind it can reproduce it. `dueToday` and `overdue`
 * also imply "open only" on the server, so the two never disagree with the tile
 * about finished work.
 */
export type OrderListFilters = {
  status?: OrderStatus;
  unpaid?: boolean;
  dueToday?: boolean;
  overdue?: boolean;
  openOnly?: boolean;
  /**
   * `'all'`, a branch id, or absent for the caller's own branch.
   *
   * Unlike the three flags above this one is a STRING on the wire already, so it
   * travels with `...rest` rather than needing a translation — there is no
   * `"false"` trap for a value that is never a boolean.
   */
  branch?: string;
};

/**
 * The server's own ceiling for `limit` — the shared `paginationQuerySchema`
 * rejects more (`limit.max(100)`), so a page asked for any larger fails with a
 * 400 rather than silently returning fewer rows.
 */
const MAX_LIMIT = 100;

/**
 * A guard, not a limit anyone should reach: 100 pages of 100 rows is ten
 * thousand jobs. It exists so a server that somehow never returns a short page
 * cannot spin forever; the failure it raises is deliberate, because a board
 * quietly missing its tail is the exact gap this read exists to close.
 */
const MAX_PAGES = 100;

export function createOrdersApi(client: ApiClient = apiClient) {
  return {
    /**
     * `query.archived` reads the archive instead of the board.
     *
     * Kept OUT of `OrderListFilters` deliberately: the stores spread that type
     * straight into the query string, and a boolean `false` would serialize as
     * `archived=false` — which the server rejects, because only `archived=true` is
     * a value it accepts. Translating here means a store filter can never carry it.
     */
    list: (query?: { page?: number; limit?: number } & OrderListFilters & { archived?: boolean }) => {
      const { archived, unpaid, dueToday, overdue, openOnly, ...rest } = query ?? {};
      const params: Record<string, string | number | undefined> = { ...rest };
      // Every flag translates to the literal the server accepts, for the same
      // reason `archived` does: a boolean `false` serializes as the string
      // `"false"`, which the server rejects.
      if (archived) params.archived = 'true';
      if (unpaid) params.unpaid = 'true';
      if (dueToday) params.due = 'today';
      if (overdue) params.overdue = 'true';
      if (openOnly) params.open = 'true';
      return client.get<PaginatedResponse<Order>>('/orders', params);
    },
    get: (id: string) => client.get<Order>(`/orders/${id}`),

    /**
     * The jobs inside a date window, for the calendar view.
     *
     * `from`/`to` are the first and last day of the **visible grid**, not the
     * calendar month: a month grid starts on the Sunday before the 1st, and a job
     * due in that leading week is on screen. The server reads the window and
     * nothing else — see `listOrderCalendar`.
     *
     * `unpaid` translates to the literal `'true'` for the same reason the list's
     * flags do: a boolean serialises as `"false"`, which the server rejects.
     */
    calendar: (query: {
      from: string;
      to: string;
      anchor?: OrderCalendarAnchor;
      status?: OrderStatus;
      unpaid?: boolean;
      /** `'all'`, a branch id, or absent for the caller's own branch. */
      branch?: string;
      /*
       * The three scheduling filters, in the same shape the list takes them —
       * booleans here, literal tokens on the wire, for the reason `archived`
       * documents: a boolean `false` would serialise as `"false"`, which the server
       * rejects. Translated below rather than spread.
       */
      dueToday?: boolean;
      overdue?: boolean;
      openOnly?: boolean;
    }) => {
      const { unpaid, dueToday, overdue, openOnly, ...rest } = query;
      const params: Record<string, string | number | undefined> = { ...rest };
      if (unpaid) params.unpaid = 'true';
      if (dueToday) params.due = 'today';
      if (overdue) params.overdue = 'true';
      if (openOnly) params.open = 'true';
      return client.get<OrderCalendar>('/orders/calendar', params);
    },
    /**
     * Reads **the whole job board**, not one page of it.
     *
     * The same read `inventoryApi.listAll()` gives stock, for the same reason:
     * the list endpoint is paginated with a capped `limit`, so a caller that
     * genuinely needs every job — the notification generator, which must be able
     * to notice a status move on a job nobody is looking at — has to page until
     * a short page says the board ended. A read that returned only its first
     * page would look complete while missing jobs, which is exactly the gap it
     * exists to close.
     *
     * No filters: this is the whole board. The paged board keeps its
     * server-side `status` narrowing (`useOrderStore`'s filters); narrowing a
     * whole-board read would defeat the purpose.
     */
    listAll: async (): Promise<Order[]> => {
      const orders: Order[] = [];
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const response = await client.get<PaginatedResponse<Order>>('/orders', {
          page,
          limit: MAX_LIMIT,
        });
        orders.push(...response.data);
        // A short page is the end of the table.
        if (response.data.length < MAX_LIMIT) return orders;
      }
      throw new ApiError(
        'The job board is too large to load all at once. Please contact your administrator.',
        503,
      );
    },
    create: (payload: CreateOrder) => client.post<Order, CreateOrder>('/orders', payload),
    cancel: (id: string, branch?: string) => client.post<Order, Record<string, never>>(`/orders/${id}/cancel${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, {}),
    /**
     * @param expectedUpdatedAt the version this edit was based on, taken from the
     *   order as it was loaded. The server refuses the save if the order has moved
     *   on since, so two staff editing the same order cannot silently overwrite
     *   each other.
     */
    update: (id: string, payload: UpdateOrder, expectedUpdatedAt: string, branch?: string) =>
      client.patch<Order, UpdateOrder & { expectedUpdatedAt: string }>(`/orders/${id}${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, {
        ...payload,
        expectedUpdatedAt,
      }),
    remove: (id: string, branch?: string) => client.delete<void>(`/orders/${id}${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`),
    /**
     * Hides a finished job from the board without destroying it.
     *
     * The deliberate sibling of `remove`, not a softer name for it: `remove` runs
     * `delete_order_with_items`, which returns the job's stock to inventory. That
     * is right for a job that was a mistake and never went out, but wrong for one
     * that simply finished — the material was used and is gone, and putting it
     * back would overstate what is on the shelf. A delete also drops the job out
     * of reporting; this does not.
     */
    archive: (id: string, branch?: string) => client.post<void, Record<string, never>>(`/orders/${id}/archive${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, {}),
    /**
     * Puts an archived job back on the board.
     *
     * The counterpart of `archive`, and why archiving is reversible: nothing was
     * destroyed, so only the flag is cleared. No stock moves — archiving never
     * released any.
     */
    restore: (id: string, branch?: string) => client.post<void, Record<string, never>>(`/orders/${id}/restore${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, {}),
  };
}

export const ordersApi = createOrdersApi();
