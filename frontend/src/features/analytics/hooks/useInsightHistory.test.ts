import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { InsightHistoryRecord, InsightReport } from '@printsync/shared-types';
import { useInsightHistory } from './useInsightHistory';

/*
 * The "View History" page's data layer.
 *
 * What it pins: the page and scope reach the API (a page change re-asks, it
 * does not slice in memory); only the newest response may write state, so a
 * slow earlier page cannot overwrite a later one; and a failure is a sentence,
 * not an empty table that reads as "nothing has ever been generated".
 */
vi.mock('../api/analyticsApi', () => ({
  analyticsApi: { insightHistory: vi.fn() },
}));

import { analyticsApi } from '../api/analyticsApi';

const listCall = vi.mocked(analyticsApi.insightHistory);

const REPORT: InsightReport = {
  overview: 'Revenue rose week over week.',
  keyFindings: ['The leader doubled its units.', 'Two items stalled.', 'The newest week is still running.'],
  riskWatchout: 'The current week is a partial period.',
  recommendedAction: 'Restock the leading product.',
  confidence: 82.5,
};

const record = (id: string): InsightHistoryRecord => ({
  id,
  feature: 'sales',
  report: REPORT,
  branchId: null,
  createdBy: 'profile-1',
  createdByName: 'Owner',
  createdAt: '2026-10-12T01:00:00.000Z',
});

function page(items: InsightHistoryRecord[], total: number) {
  return { items, page: 1, pageSize: 20, total };
}

describe('useInsightHistory — one page of the saved reports at a time', () => {
  beforeEach(() => {
    listCall.mockReset();
    listCall.mockResolvedValue(page([record('insight-1')], 1));
  });

  it('asks for the first page of the feature, in the given branch scope', async () => {
    const { result } = renderHook(() => useInsightHistory('sales', 'branch-bal'));
    await act(async () => {});

    expect(listCall).toHaveBeenCalledWith('sales', 1, 20, 'branch-bal', '');
    expect(result.current.items).toHaveLength(1);
    expect(result.current.total).toBe(1);
    expect(result.current.isLoading).toBe(false);
  });

  it('re-asks the server when the page changes, rather than slicing in memory', async () => {
    const { result } = renderHook(() => useInsightHistory('sales'));
    await act(async () => {});

    act(() => {
      result.current.setPage(3);
    });
    await act(async () => {});

    expect(listCall).toHaveBeenLastCalledWith('sales', 3, 20, undefined, '');
  });

  it('keeps only the newest response — a slow earlier page cannot overwrite a later one', async () => {
    // The first call resolves AFTER the second, the way a slow network would.
    let resolveFirst: (value: ReturnType<typeof page>) => void = () => {};
    listCall.mockReset();
    listCall
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(page([record('insight-newer')], 1));

    const { result } = renderHook(() => useInsightHistory('sales'));
    await act(async () => {});
    act(() => {
      result.current.setPage(2);
    });
    await act(async () => {});

    // The stale page lands last and must be discarded whole.
    await act(async () => {
      resolveFirst(page([record('insight-stale')], 1));
    });

    expect(result.current.items.map((item) => item.id)).toEqual(['insight-newer']);
  });

  it('passes the search term to the server, and asks page one of the matches', async () => {
    // The search is the server's: it must reach the API (so the total and the
    // pager describe the matches, not one page of them), and it must put the
    // reader back on page one — page 3 of the old result is meaningless in the
    // new one.
    const { result, rerender } = renderHook(
      ({ search }: { search: string }) => useInsightHistory('sales', undefined, search),
      { initialProps: { search: '' } },
    );
    await act(async () => {});

    act(() => {
      result.current.setPage(3);
    });
    await act(async () => {});
    expect(listCall).toHaveBeenLastCalledWith('sales', 3, 20, undefined, '');

    rerender({ search: 'restock' });
    await act(async () => {});

    expect(listCall).toHaveBeenLastCalledWith('sales', 1, 20, undefined, 'restock');
  });

  it('reports a failed read as a sentence and keeps the pager honest', async () => {
    listCall.mockRejectedValue(new Error('503'));
    const { result } = renderHook(() => useInsightHistory('sales'));
    await act(async () => {});

    expect(result.current.error).not.toBeNull();
    expect(result.current.items).toEqual([]);
    expect(result.current.total).toBe(0);
  });

  it('re-reads the current page when refreshed', async () => {
    const { result } = renderHook(() => useInsightHistory('sales'));
    await act(async () => {});
    listCall.mockClear();

    await act(async () => {
      await result.current.refresh();
    });

    expect(listCall).toHaveBeenCalledWith('sales', 1, 20, undefined, '');
  });
});
