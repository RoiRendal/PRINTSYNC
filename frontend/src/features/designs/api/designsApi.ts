import { apiClient, type ApiClient } from '../../../shared/api/client';
import type { PaginatedResponse } from '@printsync/shared-types';
import type { CreateDesign, Design, UpdateDesign } from '../types';
import { uploadImageThroughApi } from '../../../shared/lib/uploadImage';

export function createDesignsApi(client: ApiClient = apiClient) {
  return {
    uploadAsset: (file: File) =>
      uploadImageThroughApi<{ imageUrl: string; assetType: string; assetSizeBytes: number }>(
        '/designs/assets', file, { fileName: file.name, contentType: file.type, sizeBytes: file.size }, client,
      ),
    list: (query?: { page?: number; limit?: number; branch?: string }) => client.get<PaginatedResponse<Design>>('/designs', query),
    create: (payload: CreateDesign) => client.post<Design, CreateDesign>('/designs', payload),
    update: (id: string, payload: UpdateDesign) => client.patch<Design, UpdateDesign>(`/designs/${id}`, payload),
    remove: (id: string) => client.delete<void>(`/designs/${id}`),
  };
}

export const designsApi = createDesignsApi();
