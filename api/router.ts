/**
 * Vercel sends every API path to this single Function. Restore the original
 * Express route path from the internal rewrite query before dispatching.
 */
// @ts-expect-error The backend build emits JavaScript without declaration files.
import { createApp } from '../backend/dist/app.js';

const app = createApp();
type ExpressRequest = Parameters<typeof app>[0];
type ExpressResponse = Parameters<typeof app>[1];

export default function handler(request: ExpressRequest, response: ExpressResponse) {
  const routedUrl = new URL(request.url, 'https://vercel.invalid');
  const route = routedUrl.searchParams.get('__vercel_route');

  if (route !== null) {
    routedUrl.searchParams.delete('__vercel_route');
    const query = routedUrl.searchParams.toString();
    request.url = `/api/${route}${query ? `?${query}` : ''}`;
  }

  return app(request, response);
}
