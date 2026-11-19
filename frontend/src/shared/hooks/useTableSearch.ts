import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api/errors';
import { readListPages, type ReadListPage } from '../api/readListPages';
import { useDebouncedValue } from './useDebouncedValue';

type SearchResult<T> = {
  load: ReadListPage<T>;
  source: T[];
  rows: T[];
  error: string | null;
};

/**
 * Keeps normal browsing server-paged. While searching, read the scoped list
 * once and apply the table's own matcher before slicing the results.
 */
export function useTableSearch<T>({
  query, rows, total, page, limit, goToPage, load, matches,
}: {
  query: string;
  rows: T[];
  total: number;
  page: number;
  limit: number;
  goToPage: (page: number) => void;
  load: ReadListPage<T>;
  matches: (row: T, query: string) => boolean;
}) {
  const term = query.trim().toLowerCase();
  const active = Boolean(term);
  const ready = useDebouncedValue(active, 250);
  const [result, setResult] = useState<SearchResult<T> | null>(null);
  const [position, setPosition] = useState({ term, load, page: 1 });
  useEffect(() => setPosition({ term, load, page: 1 }), [term, load]);

  useEffect(() => {
    if (!active || !ready) return;
    const controller = new AbortController();
    void readListPages(load, controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) setResult({ load, source: rows, rows: items, error: null });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          const detail = error instanceof ApiError && error.status < 500 ? error.message : '';
          setResult({
            load,
            source: rows,
            rows: [],
            error: detail || 'Search results could not be loaded. Try refreshing the table.',
          });
        }
      },
    );
    return () => controller.abort();
  }, [active, ready, load, rows]);

  const scopedResult = result?.load === load ? result : null;
  const matchesAcrossPages = useMemo(
    () => active ? scopedResult?.rows.filter((row) => matches(row, term)) ?? [] : [],
    [active, scopedResult, matches, term],
  );
  if (!active) return { rows, total, page, goToPage, isSearching: false, error: null };

  const requestedPage = position.term === term && position.load === load ? position.page : 1;
  const searchPage = Math.min(requestedPage, Math.max(1, Math.ceil(matchesAcrossPages.length / limit)));
  return {
    rows: matchesAcrossPages.slice((searchPage - 1) * limit, searchPage * limit),
    total: matchesAcrossPages.length,
    page: searchPage,
    goToPage: (next: number) => setPosition({ term, load, page: next }),
    isSearching: scopedResult?.source !== rows,
    error: scopedResult?.source === rows ? scopedResult.error : null,
  };
}
