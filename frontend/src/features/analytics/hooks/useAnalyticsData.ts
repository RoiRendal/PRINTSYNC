import { useEffect, useMemo, useRef, useState } from 'react';
import {
  analyticsApi,
  type AnalyticsSummary,
  type BranchComparison,
  type BranchScope,
  type InventoryForecast,
  type ProductTrends,
  type SalesTimeline,
} from '../api/analyticsApi';
import { ApiError } from '../../../shared/api/errors';
import {
  includesAnyDomain,
  subscribeToDataChanges,
  type DataDomain,
} from '../../../shared/store/dataEvents';
import { periodToBucket, periodToHorizonDays, type Period } from '../components/analytics-types';

/**
 * Domains that can move a number on any analytics screen. Analytics is fully
 * derived from the operational tables, so any of them changing invalidates
 * whichever panel is on screen.
 */
const ANALYTICS_DOMAINS: readonly DataDomain[] = [
  'orders',
  'inventory',
  'payments',
  'customers',
  'designs',
  'settings',
];

/**
 * One user action can announce several domains in quick succession (a POS sale
 * touches payments and inventory; saving an order touches orders and
 * inventory). Coalescing them into a single reload keeps one action from firing
 * several parallel analytics queries twice over.
 */
const RELOAD_DEBOUNCE_MS = 400;
const OVERVIEW_POLL_MS = 60_000;

/**
 * One fetched panel: the value, the sentence to show if it failed, and whether
 * it is still in flight.
 */
export interface AnalyticsResource<T> {
  data: T | null;
  error: string | null;
  isLoading: boolean;
}

/**
 * The window every analytics figure is reported over.
 *
 * Year-to-date, and **not a control** — which is why there is no period state
 * here. The inventory forecast uses this window for its historical inputs.
 */
function useAnalyticsDateRange(): { from: string; to: string } {
  return useMemo(() => {
    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), 0, 1)).toISOString().slice(0, 10);
    const to = now.toISOString().slice(0, 10);
    return { from, to };
  }, []);
}

/**
 * How far back a period-bucketed analytics series reaches, per period.
 *
 * Both period-bucketed sections need at least TWO periods of the chosen size
 * to offer, so the window is sized per period rather than shared
 * year-to-date: twelve years is more than two years can ever need, twelve
 * months is the least that holds two months, twelve weeks the least that
 * holds two weeks.
 *
 * Every other analytics panel keeps the shared year-to-date window above — the
 * two series sections are the ones whose whole question is "these periods",
 * and a year-to-date window can only ever hold a single year.
 */
const PERIOD_WINDOW_DAYS: Record<Period, number> = {
  weekly: 84,
  monthly: 365,
  yearly: 1095,
};

/** The window a period-bucketed series is drawn over — enough for two periods. */
function useSeriesDateRange(period: Period): { from: string; to: string } {
  return useMemo(() => {
    const now = new Date();
    const to = now.toISOString().slice(0, 10);
    const from = new Date(now.getTime() - PERIOD_WINDOW_DAYS[period] * 86_400_000)
      .toISOString()
      .slice(0, 10);
    return { from, to };
  }, [period]);
}

/**
 * A token that changes when the underlying data changes, so whichever fetch is
 * watching it re-runs.
 *
 * The panels stay mounted while the reader is on a screen, so without a trigger
 * they would keep rendering whatever the numbers were at mount time — and the
 * only way to refresh them would be to navigate away and back.
 */
function useAnalyticsReloadToken(refreshOverview = false): number {
  const [reloadToken, setReloadToken] = useState(0);
  const reloadTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const cancelPendingReload = () => {
      if (reloadTimerRef.current !== null) {
        window.clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
    };

    const scheduleReload = () => {
      cancelPendingReload();
      reloadTimerRef.current = window.setTimeout(() => {
        reloadTimerRef.current = null;
        setReloadToken((token) => token + 1);
      }, RELOAD_DEBOUNCE_MS);
    };
    const unsubscribe = subscribeToDataChanges((domains) => {
      if (includesAnyDomain(domains, ANALYTICS_DOMAINS)) scheduleReload();
    });

    // The live stream only carries the signed-in user's branch. Check the
    // overview again on return and periodically while it is visible.
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') scheduleReload();
    };
    const poll = refreshOverview ? window.setInterval(refreshIfVisible, OVERVIEW_POLL_MS) : undefined;
    if (refreshOverview) {
      window.addEventListener('focus', refreshIfVisible);
      document.addEventListener('visibilitychange', refreshIfVisible);
    }

    return () => {
      unsubscribe();
      cancelPendingReload();
      if (poll !== undefined) window.clearInterval(poll);
      window.removeEventListener('focus', refreshIfVisible);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [refreshOverview]);

  return reloadToken;
}

/**
 * Runs one analytics request and folds the outcome into an `AnalyticsResource`.
 *
 * Shared by every panel because they differ only in *what* they ask for — the
 * loading flag, the error sentence and the "only apply this if we are still
 * mounted" guard behave identically, and four copies of that is four places for
 * the error path to be forgotten in.
 *
 * `deps` is the caller's dependency list; `enabled` gates the request entirely
 * (used for the head-office-only comparison, so a staff session never issues a
 * request the server would refuse). It is folded into the dependency list rather
 * than checked inside the effect so that flipping it re-runs the fetch.
 */
function useAnalyticsResource<T>(
  load: () => Promise<T>,
  deps: readonly unknown[],
  fallbackMessage: string,
  enabled = true,
): AnalyticsResource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(enabled);

  /*
   * The loader is read through a ref so the effect can depend on `deps` alone.
   * A caller passing an inline arrow would otherwise get a fresh function on
   * every render, and a re-run here is a network request.
   */
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (!enabled) {
      setIsLoading(false);
      return;
    }
    let mounted = true;
    setIsLoading(true);
    void loadRef
      .current()
      .then((next) => {
        if (mounted) {
          setData(next);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (mounted) setError(cause instanceof ApiError ? cause.message : fallbackMessage);
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [...deps, enabled]);

  return { data, error, isLoading };
}

export interface AnalyticsOverviewState {
  liveSummary: AnalyticsSummary | null;
  liveSummaryError: string | null;
  isLiveSummaryLoading: boolean;
  branchComparison: BranchComparison | null;
  branchComparisonError: string | null;
  isBranchComparisonLoading: boolean;
}

/**
 * The two panels that belong to the analytics INDEX rather than to any one
 * analysis: the operational summary and the per-branch comparison.
 *
 * This is the whole of what the index page fetches. The three headline figures
 * on its link cards are read out of the summary payload, so opening Analytics
 * costs two requests, not five — which was the point of splitting the page.
 *
 * @param includeBranchComparison True only for a head-office account. The request
 *   is not made at all otherwise, rather than made and refused, so the network log
 *   never shows a call the server was always going to reject.
 */
export function useAnalyticsOverview(
  branchScope: BranchScope = undefined,
  includeBranchComparison = false,
): AnalyticsOverviewState {
  const reloadToken = useAnalyticsReloadToken(true);

  const summary = useAnalyticsResource(
    () => analyticsApi.summary(branchScope),
    [branchScope, reloadToken],
    'Analytics could not be loaded.',
  );

  /*
   * Deliberately not keyed on `branchScope`: the comparison shows every branch
   * regardless of which one the selector is on, because "compare" is the question
   * it answers. The combined figure in its payload is computed by the server, not
   * derived from the selected branch.
   */
  const comparison = useAnalyticsResource(
    () => analyticsApi.branchComparison(),
    [reloadToken],
    'The branch comparison could not be loaded.',
    includeBranchComparison,
  );

  return {
    liveSummary: summary.data,
    liveSummaryError: summary.error,
    isLiveSummaryLoading: summary.isLoading,
    branchComparison: comparison.data,
    branchComparisonError: comparison.error,
    isBranchComparisonLoading: comparison.isLoading,
  };
}

/**
 * The three per-analysis fetches.
 *
 * Each is its own hook so a sub-page issues only the request it is about.
 * Previously one hook fired all five for the single page, so opening "Product
 * trends" would also have pulled the sales timeline, the forecast and the branch
 * comparison — work nothing on screen was going to use.
 *
 * @param branchScope `undefined` means "my own branch" and is the only value a
 *   staff account ever passes; the server refuses the rest with a 403, so the
 *   client cannot widen its own access by sending another branch.
 */
export function useSalesTimeline(
  period: Period,
  branchScope: BranchScope = undefined,
): AnalyticsResource<SalesTimeline> {
  // Its own window and its own bucket size: this fetch exists to offer two
  // periods of `period`'s size to compare, which the shared year-to-date
  // window cannot do (it holds one year at most). See
  // `useSeriesDateRange` and `periodToBucket`.
  const range = useSeriesDateRange(period);
  const reloadToken = useAnalyticsReloadToken();
  return useAnalyticsResource(
    () => analyticsApi.salesTimeline(range.from, range.to, periodToBucket[period], branchScope),
    [range.from, range.to, period, branchScope, reloadToken],
    'Sales timeline could not be loaded.',
  );
}

export function useProductTrends(
  period: Period,
  branchScope: BranchScope = undefined,
): AnalyticsResource<ProductTrends> {
  // Same repair as the sales comparison: the switcher names whole periods, so
  // the segment dropdown offers weeks in "Weekly" and months in "Monthly" —
  // it used to offer days and weeks, one granularity finer than the label
  // promised. The per-period window keeps the segment list to a readable
  // dozen instead of the ~290 daily slices year-to-date produced.
  const range = useSeriesDateRange(period);
  const reloadToken = useAnalyticsReloadToken();
  return useAnalyticsResource(
    () => analyticsApi.productTrends(range.from, range.to, periodToBucket[period], branchScope),
    [range.from, range.to, period, branchScope, reloadToken],
    'Product trends could not be loaded.',
  );
}

export function useInventoryForecast(
  period: Period,
  branchScope: BranchScope = undefined,
): AnalyticsResource<InventoryForecast> {
  const range = useAnalyticsDateRange();
  const reloadToken = useAnalyticsReloadToken();
  return useAnalyticsResource(
    () =>
      analyticsApi.inventoryForecast(
        range.from,
        range.to,
        periodToHorizonDays[period],
        branchScope,
      ),
    [range.from, range.to, period, branchScope, reloadToken],
    'Inventory forecast could not be loaded.',
  );
}
