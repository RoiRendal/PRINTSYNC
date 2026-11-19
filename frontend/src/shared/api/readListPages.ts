import type { PaginatedResponse } from '@printsync/shared-types';

export type ReadListPage<T> = (query: { page: number; limit: number }) => Promise<PaginatedResponse<T>>;

/** Collect the scoped list using the API's largest supported page size. */
export async function readListPages<T>(
  load: ReadListPage<T>,
  signal?: AbortSignal,
  limit = 100,
): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; ; page += 1) {
    signal?.throwIfAborted();
    const result = await load({ page, limit });
    items.push(...result.data);
    if ((page - 1) * result.limit + result.data.length >= result.total) return items;
    if (result.data.length !== limit || result.page !== page || result.limit !== limit) {
      throw new Error('The full list could not be loaded.');
    }
  }
}
