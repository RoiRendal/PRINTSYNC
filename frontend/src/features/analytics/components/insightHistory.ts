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
import type { InsightFeature, InsightHistoryRecord } from '@printsync/shared-types';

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

/**
 * The "cleared" marker: which report "Clear Insights" cleared off the
 * panel's screen, remembered per feature and branch scope (the Boss's
 * follow-up, 2026-10-17).
 *
 * The button clears the report TEXT, not the records — the rows stay in the
 * database and on the section's history page. What was missing was the
 * persistence: `isReportCleared` lived in React state, so the next mount — a
 * page refresh above all — re-showed the newest report and the clear looked
 * undone. The marker stores the row id that was cleared, so a mount opens on
 * the hint again while that row is still the newest, and a report newer than
 * it fills the panel by itself, with nothing to un-set.
 *
 * `localStorage` rather than the database because the clear describes this
 * browser's screen, not the record: it changes nothing the shop shares, and a
 * second device on the same account simply opens on the newest report. Every
 * access is guarded — storage refuses in private modes and under quota
 * pressure — and a refusal degrades to the old in-memory behaviour rather
 * than an error.
 */
function clearedMarkerKey(feature: InsightFeature, branchScope?: string): string {
  return `printsync.insightCleared.${feature}.${branchScope ?? 'own'}`;
}

function readClearedMarker(feature: InsightFeature, branchScope?: string): string | null {
  try {
    return window.localStorage.getItem(clearedMarkerKey(feature, branchScope));
  } catch {
    return null;
  }
}

function writeClearedMarker(feature: InsightFeature, branchScope: string | undefined, id: string | null): void {
  try {
    if (id === null) window.localStorage.removeItem(clearedMarkerKey(feature, branchScope));
    else window.localStorage.setItem(clearedMarkerKey(feature, branchScope), id);
  } catch {
    // Storage unavailable — the clear holds for this session only, as before.
  }
}

/**
 * True when the panel must open cleared: the newest saved row is the one the
 * reader cleared off the screen. A marker naming any other row is stale — the
 * report it named is no longer the newest — and is removed so the key cannot
 * outlive its meaning.
 */
function opensOnClearedPanel(
  feature: InsightFeature,
  branchScope: string | undefined,
  history: InsightHistoryRecord[],
): boolean {
  const clearedId = readClearedMarker(feature, branchScope);
  if (clearedId === null) return false;
  if (history[0]?.id !== clearedId) {
    writeClearedMarker(feature, branchScope, null);
    return false;
  }
  return true;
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
   * and removing them is the history table's delete, not this button's. The
   * clear also survives a refresh: the panel reopens on the hint until a
   * report newer than the cleared one exists.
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
 *
 * ### The clear survives a refresh
 *
 * "Clear Insights" clears text only, by design (the Boss's correction,
 * 2026-10-13) and is now durable as well (his follow-up, 2026-10-17): the row
 * it cleared is remembered in `localStorage`, per feature and branch scope, so
 * a mount — a refresh above all — opens on the hint while that row is still
 * the newest, instead of quietly showing the report again. A report newer
 * than it fills the panel with nothing to un-set. See `opensOnClearedPanel`.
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
        // A mount or a scope change shows the newest report — the view never
        // carries over, so arriving on a section is never a surprise. A
        // CLEARED panel, though, stays cleared (the Boss's follow-up,
        // 2026-10-17): a refresh must not quietly bring back the report the
        // button just hid. `opensOnClearedPanel` reads the marker the last
        // clear wrote and keeps the panel on its hint while the newest row is
        // still that report; a newer one fills the panel by itself.
        viewingId: null,
        isReportCleared: opensOnClearedPanel(feature, branchScope, page.items),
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
     *
     * And it STAYS cleared (the Boss's follow-up, 2026-10-17): the press
     * remembers which report was on screen, so the next mount — a refresh
     * above all — opens on the same cleared panel instead of showing the
     * report again. The marker names the row; it does not touch it, and a
     * report newer than it clears the way on its own.
     */
    setState((previous) => {
      writeClearedMarker(feature, branchScope, previous.history[0]?.id ?? null);
      return { ...previous, isReportCleared: true, error: null };
    });
  }, [feature, branchScope]);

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
