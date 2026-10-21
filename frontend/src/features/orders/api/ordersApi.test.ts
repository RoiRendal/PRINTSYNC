/**
 * `listAll` — the read that gives the alert generator the whole job board.
 *
 * The list endpoint is paginated with `limit` capped at 100, so "every job" is
 * only ever assembled by paging until a short page says the board ended. The
 * failure this pins is the same one the shelf's read pins: a read that returns
 * only its first page looks like a complete board while silently missing jobs
 * — which is exactly the gap the whole-board store exists to close.
 */

import { describe, expect, it, vi } from 'vitest';
import type { PaginatedResponse } from '@printsync/shared-types';
import type { ApiClient } from '../../../shared/api/client';
import { makeOrder } from '../../../test/fixtures';
import { createOrdersApi } from './ordersApi';
import type { Order } from '../types';

function boardPage(orders: Order[]): PaginatedResponse<Order> {
  return { data: orders, total: 9999, page: 1, limit: 100 };
}

function order(index: number): Order {
  return makeOrder({ id: `order-${index}`, customer: `Customer ${index}` });
}

/** A client whose `get` answers from a script of pages, one per call. */
function clientAnswering(pages: PaginatedResponse<Order>[]): ApiClient {
  let call = 0;
  const get = vi.fn(async () => {
    const page = pages[Math.min(call, pages.length - 1)];
    call += 1;
    return page;
  });
  return { get } as unknown as ApiClient;
}

describe('ordersApi.listAll', () => {
  it('pages through the whole board until a short page ends the table', async () => {
    const client = clientAnswering([
      boardPage(Array.from({ length: 100 }, (_, i) => order(i))),
      boardPage(Array.from({ length: 100 }, (_, i) => order(100 + i))),
      boardPage(Array.from({ length: 10 }, (_, i) => order(200 + i))),
    ]);
    const api = createOrdersApi(client);

    const orders = await api.listAll();

    expect(orders).toHaveLength(210);
    expect(orders[0].id).toBe('order-0');
    expect(orders[209].id).toBe('order-209');
    expect(client.get).toHaveBeenCalledTimes(3);
  });

  it("asks for the server's maximum page size, page by page", async () => {
    const client = clientAnswering([boardPage([order(1)])]);
    const api = createOrdersApi(client);

    await api.listAll();

    expect(client.get).toHaveBeenCalledWith('/orders', { page: 1, limit: 100 });
  });

  it('makes exactly one request when the whole board fits on the first page', async () => {
    // The live board's shape: a shop with ten jobs reads once, not ten times.
    const client = clientAnswering([boardPage(Array.from({ length: 10 }, (_, i) => order(i)))]);
    const api = createOrdersApi(client);

    expect(await api.listAll()).toHaveLength(10);
    expect(client.get).toHaveBeenCalledTimes(1);
  });

  it('treats an empty board as one short page, not an error', async () => {
    const client = clientAnswering([boardPage([])]);
    const api = createOrdersApi(client);

    expect(await api.listAll()).toEqual([]);
    expect(client.get).toHaveBeenCalledTimes(1);
  });

  it('refuses to call an endless stream of full pages a complete board', async () => {
    // A server that never returns a short page would otherwise spin forever,
    // and the 10,000th job it eventually returned would not be the whole board
    // either — the read must fail loudly rather than truncate quietly.
    const fullPage = boardPage(Array.from({ length: 100 }, (_, i) => order(i)));
    const client = clientAnswering([fullPage]);
    const api = createOrdersApi(client);

    await expect(api.listAll()).rejects.toThrow(
      'The job board is too large to load all at once. Please contact your administrator.',
    );
    // 100 pages of 100 — the guard, not a hang.
    expect(client.get).toHaveBeenCalledTimes(100);
  });

  it('propagates a failed page rather than returning the partial read', async () => {
    const client = {
      get: vi
        .fn<() => Promise<PaginatedResponse<Order>>>()
        .mockResolvedValueOnce(boardPage(Array.from({ length: 100 }, (_, i) => order(i))))
        .mockRejectedValueOnce(new Error('network down')),
    } as unknown as ApiClient;
    const api = createOrdersApi(client);

    await expect(api.listAll()).rejects.toThrow('network down');
    expect(client.get).toHaveBeenCalledTimes(2);
  });
});
