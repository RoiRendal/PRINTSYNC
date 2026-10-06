import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { exportApi } from './exportApi';

/**
 * The download path builds a URL, hands it to `fetch`, and turns the response
 * into a file the browser saves. jsdom implements none of the last part, so the
 * object URL and the anchor click are stubbed — what is under test is the
 * request we make and the message we surface when it fails.
 */
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  Object.assign(URL, {
    createObjectURL: vi.fn(() => 'blob:mock'),
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function okDownload(filename = 'orders_all-time_2026-10-06.xlsx') {
  // A plain body, not a jsdom `Blob`: jsdom's Blob has no `.stream()`, which
  // undici's Response needs, and the failure reads as "object.stream is not a
  // function" rather than anything to do with this test.
  return new Response('x', {
    status: 200,
    headers: { 'content-disposition': `attachment; filename="${filename}"` },
  });
}

function failedDownload(body: string, contentType = 'application/json') {
  return new Response(body, { status: 503, headers: { 'content-type': contentType } });
}

/** The URL `fetch` was called with. */
function requestedUrl(): string {
  return String(fetchMock.mock.calls[0]?.[0] ?? '');
}

describe('exportApi', () => {
  describe('the download period', () => {
    it('asks for today when today is chosen', async () => {
      fetchMock.mockResolvedValue(okDownload());

      await exportApi.downloadOrders('today');

      expect(requestedUrl()).toContain('/export/orders?period=today');
    });

    // The whole history has to stay reachable, and spelled out — the server
    // treats anything it does not recognise as "all", but the client should not
    // rely on that.
    it('asks for the whole history when all time is chosen', async () => {
      fetchMock.mockResolvedValue(okDownload());

      await exportApi.downloadTransactions('all');

      expect(requestedUrl()).toContain('/export/transactions?period=all');
    });

    it('passes the period to inventory as well', async () => {
      fetchMock.mockResolvedValue(okDownload());

      await exportApi.downloadInventory('today');

      expect(requestedUrl()).toContain('/export/inventory?period=today');
    });
  });

  describe('saving the file', () => {
    /** The anchor the module built and clicked, captured as it was created. */
    function captureAnchor() {
      const created: HTMLAnchorElement[] = [];
      const original = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
        const element = original(tag);
        if (element instanceof HTMLAnchorElement) created.push(element);
        return element;
      }) as typeof document.createElement);
      return created;
    }

    // The server names the file, and the name carries the period — `orders_today`
    // and `orders_all-time` are different files in the same downloads folder.
    it('names the download after the filename the server sent', async () => {
      fetchMock.mockResolvedValue(okDownload('stock-movements_2026-10-06.xlsx'));
      const anchors = captureAnchor();

      await exportApi.downloadInventory('today');

      expect(anchors).toHaveLength(1);
      expect(anchors[0]?.download).toBe('stock-movements_2026-10-06.xlsx');
    });

    it('revokes the object URL it created', async () => {
      fetchMock.mockResolvedValue(okDownload());

      await exportApi.downloadOrders('all');

      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock');
    });
  });

  describe('failures', () => {
    /*
     * The bug this replaced: the code threw the raw response body, so a failure
     * put `{"error":{"code":"...","message":"..."}}` in front of the user
     * instead of a sentence.
     */
    it('surfaces the plain-English message the server sent', async () => {
      fetchMock.mockResolvedValue(
        failedDownload(
          JSON.stringify({
            error: {
              code: 'TRANSACTION_ITEMS_LOOKUP_FAILED',
              message: "We couldn't read the items on these sales. Please try again.",
            },
          }),
        ),
      );

      const error = await exportApi.downloadTransactions('all').catch((caught: unknown) => caught);

      // Exact equality, not a substring match: the old code threw the whole JSON
      // body, which *contains* the message, so `toThrow(message)` would have
      // passed while the user was still looking at a blob.
      expect((error as Error).message).toBe(
        "We couldn't read the items on these sales. Please try again.",
      );
    });

    it('never shows the user a raw JSON body', async () => {
      fetchMock.mockResolvedValue(failedDownload(JSON.stringify({ error: { message: '' } })));

      await expect(exportApi.downloadOrders('all')).rejects.toThrow(/couldn't prepare that download/i);
    });

    it('falls back to plain English when the failure is not JSON at all', async () => {
      fetchMock.mockResolvedValue(failedDownload('<html>502 Bad Gateway</html>', 'text/html'));

      const error = await exportApi.downloadOrders('all').catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe("We couldn't prepare that download. Please try again.");
      expect((error as Error).message).not.toContain('<html>');
    });
  });

  describe('fetchSummary', () => {
    it('asks the summary endpoint for the chosen period', async () => {
      fetchMock.mockResolvedValue(
        new Response(
          JSON.stringify({
            data: {
              period: 'today',
              date: '2026-10-06',
              orders: { count: 1, total: 6470 },
              transactions: { count: 0, total: 0 },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

      const summary = await exportApi.fetchSummary('today');

      expect(requestedUrl()).toContain('/export/summary');
      expect(requestedUrl()).toContain('period=today');
      expect(summary.orders).toEqual({ count: 1, total: 6470 });
      expect(summary.transactions).toEqual({ count: 0, total: 0 });
    });
  });
});
