import { apiClient, type ApiClient } from '../../../shared/api/client';
import { ApiError } from '../../../shared/api/errors';
import type { PaginatedResponse } from '@printsync/shared-types';
import type { CreateInventoryItem, InventoryItem, UpdateInventoryItem } from '../types';
import { uploadImageThroughApi } from '../../../shared/lib/uploadImage';

/**
 * The inventory list's domain filter, declared next to the request that sends it.
 *
 * `lowStock: 1` asks the server for items at or below their reorder level
 * (`GET /inventory?lowStock=1`). It is the number `1` rather than a `boolean`
 * because the API client serialises primitives into query parameters, and the
 * server turns the filter on only for `1`/`true`. Omitting the key means "show
 * everything", which is how the filter is cleared.
 */
export type InventoryListFilters = { lowStock?: 1; branch?: string };

/**
 * Uploads a stock photo and returns its Storage URL.
 *
 * Separate from `create`/`update` because the file has to land in Storage before
 * there is a URL to put on the item — the same two-step the design repository
 * uses. The response is only `imageUrl`: `inventory_items` has no columns for the
 * asset's type or byte size, so returning them would be dead data.
 */
export type UnitOfMeasure = { id: string; name: string };
export type UpdateUnitOfMeasure = Pick<UnitOfMeasure, 'name'>;
export type InventoryCategory = { id: string; name: string };
export type UpdateInventoryCategory = Pick<InventoryCategory, 'name'>;

/**
 * The server's own ceiling for `limit` — `paginationQuerySchema` rejects
 * anything above it — so it is the largest page a read may ask for.
 */
const MAX_LIMIT = 100;

/**
 * A guard, not a limit anyone should reach: 100 pages of 100 rows is ten
 * thousand stock items. It exists so a server that somehow never returns a
 * short page cannot spin forever; the failure it raises is deliberate, because
 * a catalogue quietly missing its tail is the exact bug this read exists to
 * prevent.
 */
const MAX_PAGES = 100;

export function createInventoryApi(client: ApiClient = apiClient) {
  return {
    listUoms: () => client.get<UnitOfMeasure[]>('/inventory/uoms'),
    createUom: (name: string) => client.post<UnitOfMeasure, { name: string }>('/inventory/uoms', { name }),
    updateUom: (id: string, updates: UpdateUnitOfMeasure) => client.patch<UnitOfMeasure, UpdateUnitOfMeasure>(`/inventory/uoms/${id}`, updates),
    removeUom: (id: string) => client.delete<void>(`/inventory/uoms/${id}`),
    listCategories: () => client.get<InventoryCategory[]>('/inventory/categories'),
    createCategory: (name: string) => client.post<InventoryCategory, { name: string }>('/inventory/categories', { name }),
    updateCategory: (id: string, updates: UpdateInventoryCategory) => client.patch<InventoryCategory, UpdateInventoryCategory>(`/inventory/categories/${id}`, updates),
    removeCategory: (id: string) => client.delete<void>(`/inventory/categories/${id}`),
    uploadAsset: (file: File) =>
      uploadImageThroughApi<{ imageUrl: string }>(
        '/inventory/assets', file, { fileName: file.name, contentType: file.type, sizeBytes: file.size }, client,
      ),
    list: (query?: { page?: number; limit?: number } & InventoryListFilters) =>
      client.get<PaginatedResponse<InventoryItem>>('/inventory', query),
    /**
     * Reads **every** stock item, not one page of them.
     *
     * The list endpoint is paginated and its `limit` is capped at 100, so a
     * caller that genuinely needs the whole shelf — the till's catalogue, which
     * a cashier must be able to ring up in full — has to page until a short
     * page says the table ended. The same rule the backend's export pager
     * uses, for the same reason: a read that silently returns only its first
     * page would look complete while missing stock.
     */
    listAll: async (): Promise<InventoryItem[]> => {
      const items: InventoryItem[] = [];
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const response = await client.get<PaginatedResponse<InventoryItem>>('/inventory', {
          page,
          limit: MAX_LIMIT,
        });
        items.push(...response.data);
        // A short page is the end of the table.
        if (response.data.length < MAX_LIMIT) return items;
      }
      throw new ApiError(
        'The stock catalogue is too large to load all at once. Please contact your administrator.',
        503,
      );
    },
    create: (payload: CreateInventoryItem, branch?: string) => client.post<InventoryItem, CreateInventoryItem>(`/inventory${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, payload),
    update: (id: string, payload: UpdateInventoryItem, branch?: string) => client.patch<InventoryItem, UpdateInventoryItem>(`/inventory/${id}${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, payload),
    adjust: (id: string, payload: { quantity: number; reason: string }, branch?: string) =>
      client.post<InventoryItem, { quantity: number; reason: string }>(`/inventory/${id}/movements${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, payload),
    remove: (id: string, branch?: string) => client.delete<void>(`/inventory/${id}${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`),
  };
}

export const inventoryApi = createInventoryApi();
