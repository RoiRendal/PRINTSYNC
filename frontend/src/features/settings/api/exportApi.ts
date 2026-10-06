import { apiClient } from '../../../shared/api/client';
import { API_BASE_URL } from '../../../shared/api/baseUrl';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** How much history a download covers. */
export type ExportPeriod = 'today' | 'all';

export interface ExportTotal {
  count: number;
  total: number;
}

export interface ExportSummary {
  period: ExportPeriod;
  date: string;
  /**
   * `null` when the signed-in account may not read orders — the server decides,
   * because `settings.read` (which guards this page) is held by staff as well as
   * admin, while the figures themselves are guarded by `orders.read` and
   * `payments.read`.
   */
  orders: ExportTotal | null;
  transactions: ExportTotal | null;
}

/**
 * Spreadsheet downloads.
 *
 * These bypass the shared `apiClient` deliberately: that client parses JSON
 * responses, whereas an export returns a binary blob whose filename arrives in a
 * `content-disposition` header. The base URL and `credentials: 'include'` are the
 * same, so the auth behaviour is identical — which is why the unused `client`
 * parameter that used to be threaded through here has been dropped.
 *
 * `fetchSummary` is JSON, so it goes through `apiClient` like every other read.
 */
export const exportApi = {
  downloadOrders: (period: ExportPeriod) =>
    downloadWorkbook(`${API_BASE_URL}/export/orders`, 'orders', period),
  downloadInventory: (period: ExportPeriod) =>
    downloadWorkbook(`${API_BASE_URL}/export/inventory`, 'inventory', period),
  downloadTransactions: (period: ExportPeriod) =>
    downloadWorkbook(`${API_BASE_URL}/export/transactions`, 'transactions', period),
  /** The same totals the files carry, so they can be shown before anything is downloaded. */
  fetchSummary: (period: ExportPeriod) => apiClient.get<ExportSummary>('/export/summary', { period }),
};

/**
 * A failed request answers with `{ error: { message } }`.
 *
 * ⚠ This used to throw the raw response body, so any failure put a JSON blob in
 * front of the user instead of a sentence. It now reads the message the server
 * wrote — which is already plain English — and falls back to one of ours.
 */
async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body.error?.message?.trim() || fallback;
  } catch {
    return fallback;
  }
}

async function downloadWorkbook(url: string, prefix: string, period: ExportPeriod) {
  const response = await fetch(`${url}?period=${period}`, {
    method: 'GET',
    headers: { Accept: XLSX_MIME },
    credentials: 'include',
  });
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, "We couldn't prepare that download. Please try again."),
    );
  }
  const blob = await response.blob();
  const filename =
    response.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ??
    `${prefix}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(objectUrl);
}
