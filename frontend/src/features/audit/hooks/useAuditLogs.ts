import { useCallback, useEffect, useRef, useState } from 'react';
import { auditApi } from '../api/auditApi';
import { describeApiError } from '../../../shared/api/errors';
import { subscribeToDataChanges } from '../../../shared/store/dataEvents';
import { DEFAULT_PAGE_SIZE } from '../../../shared/store/createListStore';
import type { AuditLogListResult, AuditLogRecord } from '../types';
import { useUrlFilter } from '../../../shared/hooks/useUrlFilter';

/** Coalesces a burst of mutations into one refetch. */
const AUDIT_RELOAD_DEBOUNCE_MS = 400;

export function useAuditLogs() {
  const [branchParam] = useUrlFilter('branch', '');
  const [result, setResult] = useState<AuditLogListResult | null>(null);
  const [items, setItems] = useState<AuditLogRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [actionFilter, setActionFilter] = useState('');
  const [entityTypeFilter, setEntityTypeFilter] = useState('');

  /*
   * Only the newest request may write state.
   *
   * Turning the page or changing a filter re-runs `fetchLogs`, and a slower
   * earlier request can land *after* the one that replaced it. Without this
   * guard the later response is overwritten by the older one and the table shows
   * a page the reader has already left — with no error and no loading state to
   * say so. `createListStore` guards its own fetches the same way; this hook
   * predates it and was the one data path that never got the guard.
   */
  const requestIdRef = useRef(0);

  const fetchLogs = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const data = await auditApi.list({
        page,
        pageSize,
        action: actionFilter || undefined,
        entityType: entityTypeFilter || undefined,
        branch: branchParam || undefined,
      });
      // A superseded response is discarded whole — rows and the total together,
      // so the pager can never describe a different page than the rows show.
      if (requestId !== requestIdRef.current) return;
      setResult(data);
      setItems(data.items);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      // Through `describeApiError`, not `err.message`: this screen is admin-only,
      // so a 403 is the most likely failure and the sentence a person needs is the
      // one keyed to the status, not a bare string off the error object.
      setError(describeApiError(err, 'Audit logs could not be loaded.'));
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false);
    }
  }, [page, pageSize, actionFilter, entityTypeFilter, branchParam]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  /*
   * Nearly every privileged action writes an audit row, so any announced change
   * means this page may already be out of date. Rather than map each domain to
   * the audit actions it produces, a single debounced refetch covers all of
   * them — this is an admin-only, low-traffic screen, so the extra call is
   * cheaper than the mapping would be to maintain.
   */
  const reloadTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeToDataChanges(() => {
      if (reloadTimerRef.current !== null) window.clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = window.setTimeout(() => {
        reloadTimerRef.current = null;
        void fetchLogs();
      }, AUDIT_RELOAD_DEBOUNCE_MS);
    });

    return () => {
      unsubscribe();
      if (reloadTimerRef.current !== null) {
        window.clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
    };
  }, [fetchLogs]);

  const totalPages = result ? Math.ceil(result.total / result.pageSize) : 0;

  return {
    items,
    isLoading,
    error,
    page,
    pageSize,
    total: result?.total ?? 0,
    totalPages,
    actionFilter,
    entityTypeFilter,
    setPage,
    setPageSize,
    setActionFilter,
    setEntityTypeFilter,
    refresh: fetchLogs,
  };
}
