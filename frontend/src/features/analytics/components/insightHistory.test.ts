import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { analyticsApi } from '../api/analyticsApi';
import {
  loadInsightHistory,
  saveInsightHistory,
  useInsightState,
} from './insightHistory';
import {
  INSIGHT_HISTORY_LIMIT,
  type InsightHistoryEntry,
  type InsightReport,
} from './analytics-types';

/*
 * `useInsightState` ends at the HTTP client on the way out and at
 * `localStorage` on the way down. The client is mocked; the store is the real
 * jsdom one, because surviving a reload IS the behaviour under test — mocking
 * `localStorage` would test the mock.
 */
vi.mock('../api/analyticsApi', () => ({
  analyticsApi: { insight: vi.fn() },
}));

const insightCall = vi.mocked(analyticsApi.insight);

const REPORT: InsightReport = {
  overview: 'Revenue rose week over week.',
  keyFindings: ['The leader doubled its units.', 'Two items stalled.', 'The newest week is still running.'],
  riskWatchout: 'The current week is a partial period.',
  recommendedAction: 'Restock the leading product.',
  confidence: 82.5,
};

const ENTRY_A: InsightHistoryEntry = { report: REPORT, generatedAt: '2026-10-10T01:00:00.000Z' };
const ENTRY_B: InsightHistoryEntry = {
  report: { ...REPORT, overview: 'A later look, with different figures.' },
  generatedAt: '2026-10-12T01:00:00.000Z',
};

const KEY_SALES = 'printsync.analyticsInsights.sales';
const KEY_TREND = 'printsync.analyticsInsights.trend';

describe('the saved insight history survives a reload', () => {
  beforeEach(() => {
    window.localStorage.clear();
    insightCall.mockReset();
  });

  /**
   * What this file protects, in one sentence: the report a manager generates
   * is still there after a refresh or a full reload, and disappears only when
   * "Clear Insights" is pressed.
   *
   * The pieces: the storage read/write must tolerate whatever is in
   * localStorage (an older build's payload, a stray devtools edit), each
   * feature's history is its own, and the hook must rehydrate the newest
   * report rather than a blank panel.
   */

  it('starts empty when nothing is stored', () => {
    const { result } = renderHook(() => useInsightState('sales'));

    expect(result.current.state.history).toEqual([]);
    expect(result.current.state.error).toBeNull();
  });

  it('rehydrates the saved history, newest first, showing the newest report', () => {
    window.localStorage.setItem(KEY_SALES, JSON.stringify([ENTRY_B, ENTRY_A]));

    const { result } = renderHook(() => useInsightState('sales'));

    expect(result.current.state.history).toEqual([ENTRY_B, ENTRY_A]);
    expect(result.current.state.viewingGeneratedAt).toBe(ENTRY_B.generatedAt);
  });

  it('persists each generated report, so a reload finds every instance', async () => {
    insightCall.mockResolvedValueOnce(REPORT);

    const { result } = renderHook(() => useInsightState('sales'));
    await act(async () => {
      await result.current.generate({
        feature: 'sales',
        totalA: 5818,
        totalB: 6535,
        growth: 12.3,
        selectionA: '2026 W36',
        selectionB: '2026 W37',
      });
    });

    expect(result.current.state.history).toHaveLength(1);
    const stored = loadInsightHistory('sales');
    expect(stored).toEqual(result.current.state.history);

    // A remount is what a browser tab reloading is.
    const reloaded = renderHook(() => useInsightState('sales'));
    expect(reloaded.result.current.state.history).toEqual(stored);
  });

  it('keeps features separate: the sales history is not the trend history', async () => {
    window.localStorage.setItem(KEY_TREND, JSON.stringify([ENTRY_A]));

    const { result } = renderHook(() => useInsightState('sales'));

    expect(result.current.state.history).toEqual([]);
    expect(loadInsightHistory('trend')).toEqual([ENTRY_A]);
    expect(result.current.state.isLoading).toBe(false);
  });

  it('shows an older report when one is picked from the history', () => {
    window.localStorage.setItem(KEY_SALES, JSON.stringify([ENTRY_B, ENTRY_A]));

    const { result } = renderHook(() => useInsightState('sales'));
    act(() => {
      result.current.view(ENTRY_A.generatedAt);
    });

    expect(result.current.state.viewingGeneratedAt).toBe(ENTRY_A.generatedAt);
    // The newest report stays the newest — viewing is a lens, not a reorder.
    // `toEqual`, not `toBe`: the reloaded entries were parsed from the JSON
    // copy, so they are equal to the fixtures but not the same objects.
    expect(result.current.state.history[0]).toEqual(ENTRY_B);
  });

  it('ignores a pick for an entry the history does not have', () => {
    window.localStorage.setItem(KEY_SALES, JSON.stringify([ENTRY_B]));

    const { result } = renderHook(() => useInsightState('sales'));
    act(() => {
      result.current.view('2026-01-01T01:00:00.000Z');
    });

    expect(result.current.state.viewingGeneratedAt).toBe(ENTRY_B.generatedAt);
  });

  it('clears the history from memory AND storage when Clear Insights is pressed', () => {
    window.localStorage.setItem(KEY_SALES, JSON.stringify([ENTRY_B, ENTRY_A]));

    const { result } = renderHook(() => useInsightState('sales'));
    act(() => {
      result.current.clear();
    });

    expect(result.current.state.history).toEqual([]);
    expect(result.current.state.viewingGeneratedAt).toBeNull();
    expect(window.localStorage.getItem(KEY_SALES)).toBeNull();

    // The reload after a clear must come back empty, not resurrect the reports.
    const reloaded = renderHook(() => useInsightState('sales'));
    expect(reloaded.result.current.state.history).toEqual([]);
  });
});

describe('loadInsightHistory refuses what it cannot use', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('returns an empty list when the key is absent', () => {
    expect(loadInsightHistory('forecast')).toEqual([]);
  });

  it('returns an empty list for text that is not JSON', () => {
    window.localStorage.setItem(KEY_SALES, '{not json');
    expect(loadInsightHistory('sales')).toEqual([]);
  });

  it('returns an empty list for JSON that is not a list', () => {
    window.localStorage.setItem(KEY_SALES, JSON.stringify({ history: [ENTRY_A] }));
    expect(loadInsightHistory('sales')).toEqual([]);
  });

  it('drops entries whose report is the wrong shape', () => {
    const broken = { report: { overview: 'Missing every other field.' }, generatedAt: '2026-10-12T01:00:00.000Z' };
    window.localStorage.setItem(KEY_SALES, JSON.stringify([broken, ENTRY_A]));

    expect(loadInsightHistory('sales')).toEqual([ENTRY_A]);
  });

  it('drops entries whose timestamp cannot be read', () => {
    const broken = { report: REPORT, generatedAt: 'last tuesday' };
    window.localStorage.setItem(KEY_SALES, JSON.stringify([broken, ENTRY_A]));

    expect(loadInsightHistory('sales')).toEqual([ENTRY_A]);
  });

  it('caps what it loads at the history limit', () => {
    const many = Array.from({ length: INSIGHT_HISTORY_LIMIT + 20 }, (_, index) => ({
      report: REPORT,
      generatedAt: new Date(Date.UTC(2026, 9, 1, 0, 0, index)).toISOString(),
    }));
    window.localStorage.setItem(KEY_SALES, JSON.stringify(many));

    expect(loadInsightHistory('sales')).toHaveLength(INSIGHT_HISTORY_LIMIT);
  });
});

describe('saveInsightHistory round-trips what it is given', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('writes the entries back in the same order', () => {
    saveInsightHistory('sales', [ENTRY_B, ENTRY_A]);

    expect(loadInsightHistory('sales')).toEqual([ENTRY_B, ENTRY_A]);
  });

  it('survives storage being unavailable without throwing', () => {
    // A full or blocked store (quota, private browsing) must not break the
    // panel — the report is readable for this session regardless.
    const setItem = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    expect(() => saveInsightHistory('sales', [ENTRY_A])).not.toThrow();
    setItem.mockRestore();
  });
});
