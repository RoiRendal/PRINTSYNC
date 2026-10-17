import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { InsightFeature, InsightHistoryRecord, InsightReport } from '@printsync/shared-types';
import { useInsightState } from './insightHistory';

/*
 * `useInsightState` is now a live view over two endpoints (the history list
 * and the generate), so the API client is the seam and is mocked whole. What
 * these tests protect is the CONTRACT between the hook and those endpoints,
 * which is the whole upgrade:
 *
 *   - the panel's history is the server's, read on mount — the same rows the
 *     "View History" page pages through, so a reload re-reads them and there
 *     is no browser-local copy to disagree;
 *   - a generation prepends the SAVED ROW the server returns (its id, its
 *     timestamp), not a locally-constructed one;
 *   - "Clear Insights" clears the report TEXT and keeps the records — it is a
 *     local act with no endpoint, which is the Boss's correction: the earlier
 *     build deleted the saved history itself;
 *   - the localStorage history PR #141 shipped is removed on mount, so a
 *     later build cannot resurrect rows the database never held.
 */
vi.mock('../api/analyticsApi', () => ({
  analyticsApi: {
    insight: vi.fn(),
    insightHistory: vi.fn(),
  },
}));

import { analyticsApi } from '../api/analyticsApi';

const insightCall = vi.mocked(analyticsApi.insight);
const listCall = vi.mocked(analyticsApi.insightHistory);

const REPORT: InsightReport = {
  overview: 'Revenue rose week over week.',
  keyFindings: ['The leader doubled its units.', 'Two items stalled.', 'The newest week is still running.'],
  riskWatchout: 'The current week is a partial period.',
  recommendedAction: 'Restock the leading product.',
  confidence: 82.5,
};

const record = (
  id: string,
  overview: string,
  createdAt: string,
  feature: InsightFeature = 'sales',
): InsightHistoryRecord => ({
  id,
  feature,
  report: { ...REPORT, overview },
  branchId: null,
  createdBy: 'profile-1',
  createdByName: 'Owner',
  createdAt,
});

const RECORD_A = record('insight-1', 'First look.', '2026-10-10T01:00:00.000Z');
const RECORD_B = record('insight-2', 'A later look.', '2026-10-12T01:00:00.000Z');

/** One page of the history endpoint, as the server shapes it. */
function page(items: InsightHistoryRecord[]) {
  return { items, page: 1, pageSize: 50, total: items.length };
}

const SALES_CONTEXT = {
  feature: 'sales',
  totalA: 5818,
  totalB: 6535,
  growth: 12.3,
  selectionA: '2026 W36',
  selectionB: '2026 W37',
} as const;

describe('useInsightState — the history is the database\'s, not the browser\'s', () => {
  beforeEach(() => {
    window.localStorage.clear();
    insightCall.mockReset();
    listCall.mockReset();
    listCall.mockResolvedValue(page([]));
  });

  it('reads the saved history on mount, newest first', async () => {
    listCall.mockResolvedValue(page([RECORD_B, RECORD_A]));

    const { result } = renderHook(() => useInsightState('sales'));
    await act(async () => {});

    expect(listCall).toHaveBeenCalledWith('sales', 1, 50, undefined);
    expect(result.current.state.history).toEqual([RECORD_B, RECORD_A]);
    // The newest report is the one on screen, so a reload shows what the last
    // generation produced.
    expect(result.current.state.viewingId).toBeNull();
    expect(result.current.isLoadingHistory).toBe(false);
  });

  it('passes the branch scope through, so the history matches the data beside it', async () => {
    const { result } = renderHook(() => useInsightState('sales', 'branch-bal'));

    expect(listCall).toHaveBeenCalledWith('sales', 1, 50, 'branch-bal');
    await act(async () => {});
    expect(result.current.state.history).toEqual([]);
  });

  it('reports a failed read as one line and keeps the section usable', async () => {
    listCall.mockRejectedValue(new Error('503'));
    const { result } = renderHook(() => useInsightState('sales'));
    await act(async () => {});

    expect(result.current.historyError).not.toBeNull();
    expect(result.current.state.history).toEqual([]);
    // The chart behind the panel is unaffected; generate still works.
    expect(result.current.state.error).toBeNull();
  });

  it('prepends the saved row a generation returns', async () => {
    const { result } = renderHook(() => useInsightState('sales'));
    await act(async () => {});

    const saved = record('insight-3', 'Fresh.', '2026-10-13T01:00:00.000Z');
    insightCall.mockResolvedValue(saved);
    await act(async () => {
      await result.current.generate(SALES_CONTEXT);
    });

    expect(result.current.state.history).toEqual([saved]);
    expect(result.current.state.viewingId).toBe('insight-3');
    expect(result.current.state.isLoading).toBe(false);
  });

  it('shows a sentence and no history change when a generation fails', async () => {
    listCall.mockResolvedValue(page([RECORD_B, RECORD_A]));
    const { result } = renderHook(() => useInsightState('sales'));
    await act(async () => {});

    insightCall.mockRejectedValue(new Error('503'));
    await act(async () => {
      await result.current.generate(SALES_CONTEXT);
    });

    expect(result.current.state.error).not.toBeNull();
    // The reports already saved are still there — a failed call adds nothing.
    expect(result.current.state.history).toEqual([RECORD_B, RECORD_A]);
  });

  it('clears the report text and keeps every record', async () => {
    listCall.mockResolvedValue(page([RECORD_B, RECORD_A]));
    const { result } = renderHook(() => useInsightState('sales'));
    await act(async () => {});

    act(() => {
      result.current.clear();
    });

    // The panel's text goes; the records stay — the Boss's correction was
    // exactly this: clear the text, not the history.
    expect(result.current.state.isReportCleared).toBe(true);
    expect(result.current.state.history).toEqual([RECORD_B, RECORD_A]);
    // Nothing left the database, and nothing was asked of it: the error line
    // goes too, because it is panel text like the report is.
    expect(result.current.state.error).toBeNull();
  });

  it('fills the panel again when an older report is picked after a clear', async () => {
    listCall.mockResolvedValue(page([RECORD_B, RECORD_A]));
    const { result } = renderHook(() => useInsightState('sales'));
    await act(async () => {});

    act(() => {
      result.current.clear();
    });
    act(() => {
      result.current.view('insight-1');
    });

    expect(result.current.state.isReportCleared).toBe(false);
    expect(result.current.state.viewingId).toBe('insight-1');
  });

  it('fills the panel again when a new report is generated after a clear', async () => {
    const { result } = renderHook(() => useInsightState('sales'));
    await act(async () => {});
    act(() => {
      result.current.clear();
    });

    const saved = record('insight-3', 'Fresh.', '2026-10-13T01:00:00.000Z');
    insightCall.mockResolvedValue(saved);
    await act(async () => {
      await result.current.generate(SALES_CONTEXT);
    });

    expect(result.current.state.isReportCleared).toBe(false);
    expect(result.current.state.viewingId).toBe('insight-3');
  });

  it('views an older report by its row id, and ignores an id it does not have', async () => {
    listCall.mockResolvedValue(page([RECORD_B, RECORD_A]));
    const { result } = renderHook(() => useInsightState('sales'));
    await act(async () => {});

    act(() => {
      result.current.view('insight-1');
    });
    expect(result.current.state.viewingId).toBe('insight-1');

    act(() => {
      result.current.view('insight-does-not-exist');
    });
    expect(result.current.state.viewingId).toBe('insight-1');
  });

  it('removes the browser-only history PR #141 left behind', async () => {
    window.localStorage.setItem('printsync.analyticsInsights.sales', '[{"report":{"overview":"old"}}]');
    window.localStorage.setItem('printsync.analyticsInsights.forecast', '[]');

    renderHook(() => useInsightState('sales'));
    await act(async () => {});

    // Gone from every feature's key, not just this section's: a later build
    // that still read them would resurrect a history the database never held.
    expect(window.localStorage.getItem('printsync.analyticsInsights.sales')).toBeNull();
    expect(window.localStorage.getItem('printsync.analyticsInsights.forecast')).toBeNull();
  });
});

/**
 * The Boss's follow-up (2026-10-17): "Clear Insights" cleared the text, but a
 * refresh brought it back — the flag lived in React state, and every mount
 * re-showed the newest report, so the clear looked undone. The panel now
 * remembers WHICH report was cleared (per feature and branch scope) and
 * reopens on the hint while that report is still the newest.
 */
describe('useInsightState — a cleared panel stays cleared across a refresh', () => {
  beforeEach(() => {
    window.localStorage.clear();
    insightCall.mockReset();
    listCall.mockReset();
    listCall.mockResolvedValue(page([]));
  });

  it('reopens cleared after a remount, with every record still saved', async () => {
    listCall.mockResolvedValue(page([RECORD_B, RECORD_A]));
    const first = renderHook(() => useInsightState('sales'));
    await act(async () => {});
    act(() => {
      first.result.current.clear();
    });
    first.unmount();

    // The refresh: a fresh mount re-reads the same history from the server.
    const second = renderHook(() => useInsightState('sales'));
    await act(async () => {});

    expect(second.result.current.state.isReportCleared).toBe(true);
    expect(second.result.current.state.history).toEqual([RECORD_B, RECORD_A]);
    // Still no endpoint call: the clear is text, and it stayed text — the
    // records are untouched in the database and on the history page.
    expect(insightCall).not.toHaveBeenCalled();
  });

  it('scopes the marker per feature, so clearing one section leaves the others alone', async () => {
    listCall.mockResolvedValue(page([RECORD_B, RECORD_A]));
    const first = renderHook(() => useInsightState('sales'));
    await act(async () => {});
    act(() => {
      first.result.current.clear();
    });
    first.unmount();

    const trend = renderHook(() => useInsightState('trend'));
    await act(async () => {});

    expect(trend.result.current.state.isReportCleared).toBe(false);
  });

  it('fills again once a report newer than the cleared one exists', async () => {
    listCall.mockResolvedValue(page([RECORD_B, RECORD_A]));
    const first = renderHook(() => useInsightState('sales'));
    await act(async () => {});
    act(() => {
      first.result.current.clear();
    });
    first.unmount();

    // Another visit, another generation: the newest row is now newer than the
    // one that was cleared, so the panel opens on it.
    const saved = record('insight-3', 'Fresh.', '2026-10-13T01:00:00.000Z');
    listCall.mockResolvedValue(page([saved, RECORD_B, RECORD_A]));
    const second = renderHook(() => useInsightState('sales'));
    await act(async () => {});

    expect(second.result.current.state.isReportCleared).toBe(false);
    expect(second.result.current.state.viewingId).toBeNull();
    // The stale marker is cleaned up rather than left to outlive its meaning.
    expect(window.localStorage.getItem('printsync.insightCleared.sales.own')).toBeNull();
  });
});
