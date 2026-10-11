import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useAuditLogs } from './useAuditLogs';
import { ApiError } from '../../../shared/api/errors';
import type { AuditLogListResult } from '../types';

/**
 * `useAuditLogs` must only ever show the response to its **newest** request.
 *
 * Turning a page or changing a filter re-runs the fetch, and two requests can be
 * in flight at once. Before the guard existed, whichever resolved *last* won —
 * so a slow first request landing after a faster second one overwrote the newer
 * rows with the older page. Nothing failed: no error, no loading state, and the
 * table simply showed a page the reader had already navigated away from. On an
 * audit screen that is the worst possible failure, because the rows look
 * authoritative.
 *
 * These tests resolve the two requests **out of order** on purpose. A test that
 * resolved them in order would pass against the buggy code too, since the last
 * writer and the newest request would coincide — which is why the deferred
 * promise below exists rather than a plain mock.
 *
 * `createListStore` guards its own fetches with a `latestRequestId`; this hook
 * predates it and was the one data path that never got the guard.
 */

const api = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock('../api/auditApi', () => ({
  auditApi: { list: api.list },
}));

function log(id: string): AuditLogListResult['items'][number] {
  return {
    id,
    actorId: 'u1',
    actorName: 'Ada Reyes',
    action: 'inventory.stock_adjusted',
    entityType: 'inventory_item',
    entityId: 'item-1',
    entityName: 'Glossy Paper A4',
    metadata: {},
    ipAddress: '10.0.0.1',
    userAgent: 'test',
    /*
     * Deliberately a branch this hook never sends and never chooses: the branch
     * a row belongs to is decided by the backend from the caller's profile, so
     * the fixture simply carries whatever the API returned. See the scoping test
     * below — the hook must not derive it from anything the client controls.
     */
    branchId: 'b0000000-0000-0000-0000-00000000000a',
    branchName: 'Balayan',
    createdAt: '2026-10-11T02:00:00.000Z',
  };
}

/** A result whose single row is identifiable, so tests can say *which* landed. */
function page(id: string, total = 1): AuditLogListResult {
  return { items: [log(id)], page: 1, pageSize: 20, total };
}

/** A promise plus its resolver, so a test controls when each request settles. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (cause: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  api.list.mockReset();
});

describe('useAuditLogs — a superseded response is discarded', () => {
  it('keeps the newer rows when an older request resolves last', async () => {
    const first = deferred<AuditLogListResult>();
    const second = deferred<AuditLogListResult>();
    api.list.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const { result } = renderHook(() => useAuditLogs());

    // The mount fetch is the first request. Trigger a second while it is open.
    await act(async () => {
      result.current.refresh();
    });
    expect(api.list).toHaveBeenCalledTimes(2);

    // The NEWER request resolves first, then the older one — the out-of-order
    // landing that the bug depended on.
    await act(async () => {
      second.resolve(page('newer'));
    });
    await act(async () => {
      first.resolve(page('older'));
    });

    // The older response must not have overwritten the newer one.
    expect(result.current.items.map((item) => item.id)).toEqual(['newer']);
  });

  it('ignores a superseded failure, so a stale error cannot blank a good screen', async () => {
    const first = deferred<AuditLogListResult>();
    const second = deferred<AuditLogListResult>();
    api.list.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const { result } = renderHook(() => useAuditLogs());
    await act(async () => {
      result.current.refresh();
    });

    await act(async () => {
      second.resolve(page('newer'));
    });
    // The abandoned request then fails. Its failure belongs to a page nobody is
    // looking at, so it must not raise an error over the rows that are showing.
    await act(async () => {
      first.reject(new ApiError('Audit logs failed', 503));
    });

    expect(result.current.error).toBeNull();
    expect(result.current.items.map((item) => item.id)).toEqual(['newer']);
  });

  it('leaves the loading flag down once the newest request has settled', async () => {
    const first = deferred<AuditLogListResult>();
    const second = deferred<AuditLogListResult>();
    api.list.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const { result } = renderHook(() => useAuditLogs());
    await act(async () => {
      result.current.refresh();
    });

    await act(async () => {
      second.resolve(page('newer'));
    });
    expect(result.current.isLoading).toBe(false);

    // The superseded request settling later must not flip the flag back on or off
    // for the request that actually owns it.
    await act(async () => {
      first.resolve(page('older'));
    });
    expect(result.current.isLoading).toBe(false);
  });
});

describe('useAuditLogs — the branch is never chosen by the client', () => {
  /**
   * NEGATIVE TEST for the Wave 4 scoping rule.
   *
   * The branch a reader may see is decided on the server from their profile —
   * `canViewAllBranches` decides whether the query is narrowed at all. If this
   * hook ever sent a branch, a caller could widen or narrow their own view by
   * editing a request, which is exactly the hole `check-branch-source` exists to
   * catch. The gate runs over source, not over a request, so this asserts the
   * other half: the query object the hook builds carries no branch key.
   */
  it('sends no branch parameter, whichever filters are set', async () => {
    api.list.mockResolvedValue(page('any'));

    const { result } = renderHook(() => useAuditLogs());

    await waitFor(() => expect(api.list).toHaveBeenCalled());
    await act(async () => {
      result.current.setActionFilter('inventory.adjusted');
      result.current.setEntityTypeFilter('inventory_item');
    });
    await waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(1));

    for (const [params] of api.list.mock.calls) {
      expect(params).not.toHaveProperty('branch');
      expect(params).not.toHaveProperty('branchId');
    }
  });
});

describe('useAuditLogs — failures are described, not stringified', () => {
  it('uses the sentence keyed to the status for a 403', async () => {
    // This screen is admin-only, so a 403 is the most likely failure — and the
    // message a person needs is the one keyed to the status, not a bare string.
    api.list.mockRejectedValue(new ApiError('Forbidden', 403));

    const { result } = renderHook(() => useAuditLogs());

    await waitFor(() => expect(result.current.error).not.toBeNull());
    // Not the raw "Forbidden" body: `describeApiError` maps the status to words
    // written for a staff member.
    expect(result.current.error).not.toBe('Forbidden');
    expect(result.current.error).toMatch(/admin|permission|not allowed/i);
  });

  it('reports a non-ApiError as an unreachable server rather than its own text', async () => {
    api.list.mockRejectedValue(new Error('socket closed'));

    const { result } = renderHook(() => useAuditLogs());

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).not.toBe('socket closed');
    expect(result.current.error).toMatch(/reach|could not be/i);
  });
});
