import { useCallback, useEffect, useState } from 'react';
import type { InsightRequest } from '../api/analyticsApi';
import { analyticsApi } from '../api/analyticsApi';
import { describeApiError } from '../../../shared/api/errors';
import {
  INSIGHT_HISTORY_LIMIT,
  createEmptyInsightState,
  runInsightRequest,
  type InsightState,
} from './analytics-types';
// ⚠ Type-only — the feature union is the published contract, shared with the
// backend that resolves it.
import type { InsightFeature } from '@printsync/shared-types';

/**
 * The browser-only history PR #141 shipped, and where it lived.
 *
 * Kept as a constant so the upgrade can find and remove it: those keys hold
 * reports that were never in the database, and a later build that still read
 * them would resurrect a history the "View History" page cannot see. They are
 * removed on mount rather than left to rot — the database is the record now.
 */
const LEGACY_STORAGE_KEYS = (['sales', 'trend', 'forecast'] as const).map(
  (feature) => `printsync.analyticsInsights.${feature}`,
);

function removeLegacyLocalHistory(): void {
  try {
    for (const key of LEGACY_STORAGE_KEYS) window.localStorage.removeItem(key);
  } catch {
    // Storage unavailable — there is nothing to remove either.
  }
}

export interface InsightStateControls {
  state: InsightState;
  /** True while the saved history is being read from the server. */
  isLoadingHistory: boolean;
  /** A sentence for a failed history read, or `null`. */
  historyError: string | null;
  /** Ask for a new report; the saved row lands on top of the history and on screen. */
  generate: (context: InsightRequest) => Promise<void>;
  /**
   * "Clear Insights": clears the report text on the panel. The records stay —
   * they are on the database and listed in full on the section's history page,
   * and removing them is the history table's delete, not this button's.
   */
  clear: () => void;
  /** Show an older report from the history, by its row id. */
  view: (id: string) => void;
}

/**
 * The insight state one analytics section owns, read from and written to the
 * database.
 *
 * ### What changed, and why
 *
 * PR #141 kept the history in `localStorage`, which made it a property of one
 * browser: the shop PC and a phone saw different histories, a clear in one tab
 * left the other's rows, and nothing about the record was visible to the
 * application. The Boss asked for the database — one history per branch,
 * readable through the app, with a real page behind "View History".
 *
 * So the hook is now a thin live view over three endpoints rather than a store
 * of its own: it reads the newest page on mount, prepends the row the server
 * returns from a generation, and asks the server to delete on a clear. There is
 * no local copy to fall out of sync, and a reload re-reads the same rows the
 * history page lists.
 *
 * ### The branch scope
 *
 * Passed in from the section, which got it from the layout's selector. It is
 * the same scope the section's figures were computed for, so the panel's
 * history describes the data beside it — head office looking at Balayan's
 * numbers gets Balayan's reports, not the combined view's. `undefined` means
 * the caller's own branch, which is all a staff account may ever send; the
 * server refuses the rest with a 403.
 */
export function useInsightState(feature: InsightFeature, branchScope?: string): InsightStateControls {
  const [state, setState] = useState<InsightState>(createEmptyInsightState);
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setIsLoadingHistory(true);
    try {
      const page = await analyticsApi.insightHistory(feature, 1, INSIGHT_HISTORY_LIMIT, branchScope);
      setState((previous) => ({
        ...previous,
        history: page.items,
        // A mount, a scope change or a clear all show the newest report — the
        // view never carries over, so arriving on a section is never a
        // surprise. A cleared panel likewise fills again on the next read.
        viewingId: null,
        isReportCleared: false,
        error: null,
      }));
      setHistoryError(null);
    } catch (cause) {
      // A failed read is not a failed section: the chart and tiles behind the
      // panel are unaffected, and "Generate Insights" still works. One line
      // says the history could not be loaded, and the next mount retries.
      setHistoryError(describeApiError(cause, 'The insight history could not be loaded.'));
    } finally {
      setIsLoadingHistory(false);
    }
  }, [feature, branchScope]);

  useEffect(() => {
    void loadHistory();
    removeLegacyLocalHistory();
  }, [loadHistory]);

  const generate = useCallback(async (context: InsightRequest) => {
    await runInsightRequest(context, setState);
  }, []);

  const clear = useCallback(() => {
    /*
     * Text only, by design (the Boss's correction, 2026-10-13): the earlier
     * build deleted the saved records themselves, which made one press erase
     * the whole history — a "clear the screen" button with a database behind
     * it. So this hides the report and leaves the rows alone; the history
     * table's delete is how records actually go away.
     *
     * There is no server call and no failure mode: nothing was asked of the
     * database, so there is nothing for it to refuse. The error line goes too
     * — it is panel text like the report is.
     */
    setState((previous) => ({ ...previous, isReportCleared: true, error: null }));
  }, []);

  const view = useCallback((id: string) => {
    setState((previous) =>
      previous.history.some((entry) => entry.id === id)
        ? // Picking a report out of the history shows it again, so a cleared
          // panel fills the moment the reader reaches for one.
          { ...previous, viewingId: id, isReportCleared: false }
        : previous,
    );
  }, []);

  return { state, isLoadingHistory, historyError, generate, clear, view };
}
