import { useCallback, useEffect, useRef, useState } from 'react';
import { analyticsApi } from '../api/analyticsApi';
import { describeApiError } from '../../../shared/api/errors';
import type { InsightFeature, InsightHistoryRecord } from '@printsync/shared-types';

/**
 * One section's saved insight reports, one page at a time.
 *
 * The "View History" page's data layer. It reads the same endpoint the section
 * panel's picker reads — the panel for its newest page, this for every page —
 * so a report generated in the section appears in the table without either
 * side knowing about the other.
 *
 * The fetch guard and the debounce-free reload follow `useAuditLogs`: a slower
 * earlier request must never overwrite a later one, or the table would show a
 * page the reader has already left.
 */
const PAGE_SIZE = 20;

export interface InsightHistoryState {
  items: InsightHistoryRecord[];
  total: number;
  page: number;
  pageSize: number;
  isLoading: boolean;
  error: string | null;
  setPage: (page: number) => void;
  refresh: () => Promise<void>;
}

export function useInsightHistory(
  feature: InsightFeature,
  branchScope?: string,
  search = '',
): InsightHistoryState {
  const [items, setItems] = useState<InsightHistoryRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** Only the newest request may write state — see the note above. */
  const requestIdRef = useRef(0);

  const fetchHistory = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const result = await analyticsApi.insightHistory(feature, page, PAGE_SIZE, branchScope, search);
      if (requestId !== requestIdRef.current) return;
      setItems(result.items);
      setTotal(result.total);
    } catch (cause) {
      if (requestId !== requestIdRef.current) return;
      setError(describeApiError(cause, 'The insight history could not be loaded.'));
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false);
    }
  }, [feature, page, branchScope, search]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  // A scope change, a new search or a new page all reset to page one of the new
  // result — a reader who narrowed the list is not "on page 3" of it, and one
  // who switched branches is not on page 3 of the other one either.
  useEffect(() => {
    setPage(1);
  }, [feature, branchScope, search]);

  return {
    items,
    total,
    page,
    pageSize: PAGE_SIZE,
    isLoading,
    error,
    setPage,
    refresh: fetchHistory,
  };
}
