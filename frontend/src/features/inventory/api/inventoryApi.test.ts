// @vitest-environment node
/**
 * `listAll` — the read that gives the till its whole catalogue.
 *
 * The list endpoint is paginated with `limit` capped at 100, so "every stock
 * item" is only ever assembled by paging until a short page says the table
 * ended. The failure this pins is a read that returns only its first page: it
 * looks like a complete catalogue while silently missing stock, which is how
 * the till's grid came to mirror the Inventory table's page in the first place.
 */

import { describe, expect, it, vi } from 'vitest';
import type { PaginatedResponse } from '@printsync/shared-types';
import type { ApiClient } from '../../../shared/api/client';
import { createInventoryApi } from './inventoryApi';
import type { InventoryItem } from '../types';

function item(index: number): InventoryItem {
  return {
    id: `item-${index}`,
    sku: `SKU-${index}`,
    name: `Material ${index}`,
    category: 'Paper',
    stock: 10,
    reorderLevel: 2,
    price: 100,
    costPrice: 50,
    uom: 'pc',
    imageUrl: null,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  };
}

function shelfPage(items: InventoryItem[]): PaginatedResponse<InventoryItem> {
  return { data: items, total: 9999, page: 1, limit: 100 };
}

/** A client whose `get` answers from a script of pages, one per call. */
function clientAnswering(pages: PaginatedResponse<InventoryItem>[]): ApiClient {
  let call = 0;
  const get = vi.fn(async () => {
    const page = pages[Math.min(call, pages.length - 1)];
    call += 1;
    return page;
  });
  return { get } as unknown as ApiClient;
}

describe('inventoryApi.listAll', () => {
  it('pages through the whole shelf until a short page ends the table', async () => {
    const client = clientAnswering([
      shelfPage(Array.from({ length: 100 }, (_, i) => item(i))),
      shelfPage(Array.from({ length: 100 }, (_, i) => item(100 + i))),
      shelfPage(Array.from({ length: 50 }, (_, i) => item(200 + i))),
    ]);
    const api = createInventoryApi(client);

    const items = await api.listAll();

    expect(items).toHaveLength(250);
    expect(items.map((entry) => entry.id)).toEqual([
      ...Array.from({ length: 100 }, (_, i) => `item-${i}`),
      ...Array.from({ length: 100 }, (_, i) => `item-${100 + i}`),
      ...Array.from({ length: 50 }, (_, i) => `item-${200 + i}`),
    ]);
    expect(client.get).toHaveBeenCalledTimes(3);
  });

  it('asks for the server\'s maximum page size, page by page', async () => {
    const client = clientAnswering([shelfPage([item(1)])]);
    const api = createInventoryApi(client);

    await api.listAll();

    expect(client.get).toHaveBeenCalledWith('/inventory', { page: 1, limit: 100 });
  });

  it('makes exactly one request when the whole shelf fits on the first page', async () => {
    const client = clientAnswering([shelfPage(Array.from({ length: 22 }, (_, i) => item(i)))]);
    const api = createInventoryApi(client);

    const items = await api.listAll();

    expect(items).toHaveLength(22);
    expect(client.get).toHaveBeenCalledTimes(1);
  });

  it('treats an empty shelf as one short page, not an error', async () => {
    const client = clientAnswering([shelfPage([])]);
    const api = createInventoryApi(client);

    expect(await api.listAll()).toEqual([]);
    expect(client.get).toHaveBeenCalledTimes(1);
  });

  it('refuses to call an endless stream of full pages a complete catalogue', async () => {
    // A server that never returns a short page would otherwise spin forever,
    // and the 10,000th item it eventually returned would not be the whole
    // shelf either — the read must fail loudly rather than truncate quietly.
    const fullPage = shelfPage(Array.from({ length: 100 }, (_, i) => item(i)));
    const client = clientAnswering([fullPage]);
    const api = createInventoryApi(client);

    await expect(api.listAll()).rejects.toThrow(
      'The stock catalogue is too large to load all at once. Please contact your administrator.',
    );
    // 100 pages of 100 — the guard, not a hang.
    expect(client.get).toHaveBeenCalledTimes(100);
  });

  it('propagates a failed page rather than returning the partial read', async () => {
    const client = {
      get: vi
        .fn<() => Promise<PaginatedResponse<InventoryItem>>>()
        .mockResolvedValueOnce(shelfPage(Array.from({ length: 100 }, (_, i) => item(i))))
        .mockRejectedValueOnce(new Error('network down')),
    } as unknown as ApiClient;
    const api = createInventoryApi(client);

    await expect(api.listAll()).rejects.toThrow('network down');
  });
});
