import { apiClient, type ApiClient } from '../api/client';

interface UploadIntent {
  uploadUrl: string;
  uploadTicket: string;
}

interface ImageUploadMetadata {
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

/**
 * Sends image bytes straight to the one-object Supabase upload URL returned by
 * the authenticated API. Only the small metadata and completion ticket go
 * through Vercel Functions, so Vercel's request-size ceiling does not reduce the
 * existing image-size limits.
 */
export async function uploadImageThroughApi<TResult>(
  endpoint: string,
  image: Blob,
  metadata: ImageUploadMetadata,
  client: ApiClient = apiClient,
): Promise<TResult> {
  const intent = await client.post<UploadIntent, ImageUploadMetadata>(endpoint, metadata);
  const response = await fetch(intent.uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': metadata.contentType,
      'cache-control': 'max-age=3600',
      'x-upsert': 'false',
    },
    body: image,
  });

  if (!response.ok) {
    throw new Error('The image could not be uploaded to secure storage. Please try again.');
  }

  return client.post<TResult, { uploadTicket: string }>(`${endpoint}/complete`, {
    uploadTicket: intent.uploadTicket,
  });
}

export function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  const contentType = match?.[1];
  const encodedData = match?.[2];
  if (!contentType || !encodedData) throw new Error('The selected image data is invalid.');

  const binary = atob(encodedData);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return Promise.resolve(new Blob([bytes], { type: contentType }));
}
