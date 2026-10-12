import { apiClient, type ApiClient } from '../../../shared/api/client';
import { readApiErrorBody } from '../../../shared/api/errors';
import type { OrderConflictDetails, PaginatedResponse } from '@printsync/shared-types';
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
 */
export type OrderListFilters = { status?: OrderStatus; unpaid?: boolean };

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
      const { archived, unpaid, ...rest } = query ?? {};
      const params: Record<string, string | number | undefined> = { ...rest };
      // Both flags translate to the literal the server accepts, for the same
      // reason `archived` does: a boolean `false` serializes as the string
      // `"false"`, which the server rejects.
      if (archived) params.archived = 'true';
      if (unpaid) params.unpaid = 'true';
      return client.get<PaginatedResponse<Order>>('/orders', params);
    },
    get: (id: string) => client.get<Order>(`/orders/${id}`),
    create: (payload: CreateOrder) => client.post<Order, CreateOrder>('/orders', payload),
    /**
     * @param expectedUpdatedAt the version this edit was based on, taken from the
     *   order as it was loaded. The server refuses the save if the order has moved
     *   on since, so two staff editing the same order cannot silently overwrite
     *   each other.
     */
    update: (id: string, payload: UpdateOrder, expectedUpdatedAt: string) =>
      client.patch<Order, UpdateOrder & { expectedUpdatedAt: string }>(`/orders/${id}`, {
        ...payload,
        expectedUpdatedAt,
      }),
    remove: (id: string) => client.delete<void>(`/orders/${id}`),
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
    archive: (id: string) => client.post<void, Record<string, never>>(`/orders/${id}/archive`, {}),
    /**
     * Puts an archived job back on the board.
     *
     * The counterpart of `archive`, and why archiving is reversible: nothing was
     * destroyed, so only the flag is cleared. No stock moves — archiving never
     * released any.
     */
    restore: (id: string) => client.post<void, Record<string, never>>(`/orders/${id}/restore`, {}),
  };
}

export const ordersApi = createOrdersApi();
