import { useCallback, useEffect, useState } from 'react';
import type { InsightRequest } from '../api/analyticsApi';
import {
  INSIGHT_HISTORY_LIMIT,
  createEmptyInsightState,
  runInsightRequest,
  type InsightHistoryEntry,
  type InsightState,
} from './analytics-types';

/**
 * One entry in a section's insight history: a report and the moment it was
 * generated.
 *
 * The feature is what scopes the history — each analytics section keeps its
 * own, because "what did the forecast panel say last week" is a different
 * question from "what did the sales comparison say". The union here is exactly
 * the `InsightRequest` discriminant, so a caller cannot invent a section that
 * has no request shape behind it.
 */
export type InsightHistoryFeature = InsightRequest['feature'];

const STORAGE_KEY_PREFIX = 'printsync.analyticsInsights.';

const storageKey = (feature: InsightHistoryFeature) => `${STORAGE_KEY_PREFIX}${feature}`;

/**
 * Shape-check one parsed entry before it is trusted.
 *
 * localStorage is a plain string store: another version of this app, a
 * different account on the same machine, or a stray edit in devtools can put
 * anything in it. Rendering an unchecked entry as a report would crash on the
 * first missing field, so each entry is either wholly valid or discarded — the
 * same try/catch-and-fall-back contract the notification store uses.
 */
function isInsightReport(value: unknown): value is InsightHistoryEntry['report'] {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.overview === 'string' &&
    Array.isArray(candidate.keyFindings) &&
    candidate.keyFindings.length === 3 &&
    candidate.keyFindings.every((finding) => typeof finding === 'string') &&
    typeof candidate.riskWatchout === 'string' &&
    typeof candidate.recommendedAction === 'string' &&
    typeof candidate.confidence === 'number'
  );
}

function isHistoryEntry(value: unknown): value is InsightHistoryEntry {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    isInsightReport(candidate.report) &&
    typeof candidate.generatedAt === 'string' &&
    !Number.isNaN(Date.parse(candidate.generatedAt))
  );
}

/**
 * Read a section's saved history, newest first.
 *
 * Returns `[]` for everything it cannot use: no key, unparseable JSON, a
 * non-array, or entries that fail the shape check above. A section with a
 * corrupt store must open as an empty panel, not as a broken one.
 */
export function loadInsightHistory(feature: InsightHistoryFeature): InsightHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(storageKey(feature));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isHistoryEntry).slice(0, INSIGHT_HISTORY_LIMIT);
  } catch {
    return [];
  }
}

/**
 * Write a section's history. Silent on failure by design: a full or blocked
 * store (private browsing, quota) must not break the panel. The report stays
 * readable for this session; only the reload is lost.
 */
export function saveInsightHistory(feature: InsightHistoryFeature, history: InsightHistoryEntry[]): void {
  try {
    window.localStorage.setItem(storageKey(feature), JSON.stringify(history));
  } catch {
    // Storage unavailable — see the note above.
  }
}

/** Forget a section's saved history entirely. */
export function clearInsightHistory(feature: InsightHistoryFeature): void {
  try {
    window.localStorage.removeItem(storageKey(feature));
  } catch {
    // Storage unavailable — the in-memory reset still stands.
  }
}

/**
 * Restore a section's state from storage.
 *
 * The newest saved report is the one on screen. A reload shows what the last
 * session's last generation produced — never whichever older report happened
 * to be being read when the tab closed, which would be a surprise.
 */
function loadInsightState(feature: InsightHistoryFeature): InsightState {
  const history = loadInsightHistory(feature);
  return {
    ...createEmptyInsightState(),
    history,
    viewingGeneratedAt: history[0]?.generatedAt ?? null,
  };
}

export interface InsightStateControls {
  state: InsightState;
  /** Ask for a new report; it lands on top of the history and on screen. */
  generate: (context: InsightRequest) => Promise<void>;
  /** Drop the history — memory and storage alike. */
  clear: () => void;
  /** Show an older report, addressed by its `generatedAt`. */
  view: (generatedAt: string) => void;
}

/**
 * The insight state one analytics section owns, persisted across reloads.
 *
 * ### Why localStorage and not the database
 *
 * The report is an interpretation of figures the page has ALREADY fetched —
 * no money, no customer, no branch data of its own — and it is re-derivable at
 * any time by pressing the button again. Sending it to the server would put a
 * row behind a screen that is fully functional without one, and the B3 decision
 * is about what LEAVES the system, not what the browser keeps to itself. So the
 * history lives beside the theme and sidebar preferences in `localStorage`,
 * under one key per feature, and survives a refresh or a full reload until
 * "Clear Insights" removes it.
 *
 * ### What is NOT persisted
 *
 * `error` is deliberately absent from storage: it is a sentence about the last
 * attempt, it clears itself the moment another attempt runs, and a failure
 * surviving a reload would be a stale complaint about a moment that has passed.
 */
export function useInsightState(feature: InsightHistoryFeature): InsightStateControls {
  const [state, setState] = useState<InsightState>(() => loadInsightState(feature));

  /*
   * Persist whenever the history changes — which includes the write-back of
   * what was just read on mount. Saving what is already stored is harmless and
   * keeps this effect from carrying a "first run" flag; the alternative is one
   * more moving part guarding a write of identical bytes.
   *
   * An EMPTY history removes the key rather than saving an empty list. That is
   * what "Clear Insights" means on disk — not a store holding `[]`, but a
   * section that has nothing saved at all — and it lets a mount find and clear
   * a stale key left by an older build without needing to know one exists.
   */
  useEffect(() => {
    if (state.history.length === 0) {
      clearInsightHistory(feature);
      return;
    }
    saveInsightHistory(feature, state.history);
  }, [feature, state.history]);

  const generate = useCallback(async (context: InsightRequest) => {
    await runInsightRequest(context, setState);
  }, []);

  const clear = useCallback(() => {
    clearInsightHistory(feature);
    setState(createEmptyInsightState());
  }, [feature]);

  const view = useCallback((generatedAt: string) => {
    setState((previous) =>
      previous.history.some((entry) => entry.generatedAt === generatedAt)
        ? { ...previous, viewingGeneratedAt: generatedAt }
        : previous,
    );
  }, []);

  return { state, generate, clear, view };
}
