import { beforeEach, describe, it, expect, vi } from 'vitest';
import {
  INSIGHT_HISTORY_LIMIT,
  appendInsightHistory,
  comparisonFigures,
  createEmptyInsightState,
  currentPeriodLabel,
  displayedInsightEntry,
  getChartColors,
  periodHorizonLabel,
  periodToHorizonDays,
  runInsightRequest,
  type InsightReport,
  type InsightState,
} from './analytics-types';
// ⚠ Type-only. The record shape is the published contract — the server stores
// it and both screens render it.
import type { InsightHistoryRecord } from '@printsync/shared-types';

/*
 * `runInsightRequest` ends at the HTTP client, so the client is the seam. The
 * mock resolves the SAVED ROW the backend would send back — the server stores
 * every report before answering — which keeps these tests about what the
 * section does with a record. The API's own contract is the backend's
 * business.
 */
vi.mock('../api/analyticsApi', () => ({
  analyticsApi: { insight: vi.fn() },
}));

import { analyticsApi } from '../api/analyticsApi';

const insightCall = vi.mocked(analyticsApi.insight);

const REPORT: InsightReport = {
  overview: 'Revenue rose week over week.',
  keyFindings: ['The leader doubled its units.', 'Two items stalled.', 'The newest week is still running.'],
  riskWatchout: 'The current week is a partial period.',
  recommendedAction: 'Restock the leading product.',
  confidence: 82.5,
};

/** A second, distinguishable report for the history's later entries. */
const otherReport = (overview: string): InsightReport => ({ ...REPORT, overview });

/**
 * A saved row as the server returns it: the report plus its database identity.
 * The id is what the history picker addresses an entry by; the createdAt is
 * the server's clock, not the browser's.
 */
const record = (report: InsightReport, id: string, createdAt: string): InsightHistoryRecord => ({
  id,
  feature: 'sales',
  report,
  branchId: null,
  createdBy: 'profile-1',
  createdByName: 'Owner',
  createdAt,
});

/**
 * Stand-in for the section's `useState` setter: apply each updater to a local
 * copy so the assertions read the state the section would hold.
 */
function stateHolder(initial: InsightState = createEmptyInsightState()) {
  const holder = { state: initial };
  const setState = (updater: (previous: InsightState) => InsightState) => {
    holder.state = updater(holder.state);
  };
  return { holder, setState };
}

/**
 * The two change figures the comparison tiles show, and the direction they
 * measure in.
 *
 * These are arithmetic tests for a bug that was on the live page: with A =
 * ₱5,818 and B = ₱6,535 the tiles displayed "−₱717" and "−11.0%" — the code
 * computed A − B and divided by B, so a period that outsold its baseline was
 * reported as a decline. Every case below is written in the direction a
 * manager reads the tiles: B is the newer period, A is the baseline, and a
 * bigger B is an improvement.
 */
describe('comparisonFigures measures B against A', () => {
  it('reports the reported-bug scenario as an improvement', () => {
    // The exact figures from the comparative sales page: timeline A ₱5,818,
    // timeline B ₱6,535.
    const figures = comparisonFigures(5818, 6535);

    expect(figures.difference).toBe(717);
    expect(figures.growth).toBeCloseTo(12.32, 1);
    expect(figures.growth?.toFixed(1)).toBe('12.3');
  });

  it('reports a decline as a negative difference and negative growth', () => {
    const figures = comparisonFigures(8000, 6000);

    expect(figures.difference).toBe(-2000);
    expect(figures.growth).toBeCloseTo(-25, 5);
    // The function returns the number; the tile adds the sign and the %.
    expect(figures.growth?.toFixed(1)).toBe('-25.0');
  });

  it('reports equal periods as no change', () => {
    const figures = comparisonFigures(5000, 5000);

    expect(figures.difference).toBe(0);
    expect(figures.growth).toBe(0);
  });

  it('has no growth percentage when the baseline is zero', () => {
    // Nothing to divide by: the Difference tile still shows B in full, and
    // Growth is null so the screen never prints Infinity%.
    const figures = comparisonFigures(0, 4000);

    expect(figures.difference).toBe(4000);
    expect(figures.growth).toBeNull();
  });

  it('treats two empty periods as no change, not a division by zero', () => {
    const figures = comparisonFigures(0, 0);

    expect(figures.difference).toBe(0);
    expect(figures.growth).toBeNull();
  });
});

/**
 * The label of the period still running — what the "in progress" note keys
 * on. It has to agree with the server's bucket labels exactly, or the note
 * silently never appears (or appears on the wrong period), so the ISO-week
 * arithmetic is pinned against known dates rather than derived from the
 * implementation.
 */
describe('currentPeriodLabel names the period still running', () => {
  it('names the month, the ISO week and the year containing the date', () => {
    // Monday 12 October 2026.
    const now = new Date(2026, 9, 12, 10, 30);

    expect(currentPeriodLabel('monthly', now)).toBe('October 2026');
    expect(currentPeriodLabel('weekly', now)).toBe('2026 W42');
    expect(currentPeriodLabel('yearly', now)).toBe('2026');
  });

  it('puts New Year\'s Day in week one', () => {
    // 1 January 2026 is a Thursday, so it belongs to ISO week 1 — the
    // boundary an off-by-one in the week arithmetic gets wrong first.
    expect(currentPeriodLabel('weekly', new Date(2026, 0, 1))).toBe('2026 W01');
  });

  it('handles a 53-week year', () => {
    // 2026 has 53 ISO weeks; 31 December 2026 is a Thursday of week 53.
    expect(currentPeriodLabel('weekly', new Date(2026, 11, 31))).toBe('2026 W53');
  });

  it('rolls the year and month labels at the boundary', () => {
    expect(currentPeriodLabel('monthly', new Date(2025, 11, 31, 23, 59))).toBe('December 2025');
    expect(currentPeriodLabel('monthly', new Date(2026, 0, 1, 0, 1))).toBe('January 2026');
    expect(currentPeriodLabel('yearly', new Date(2025, 11, 31, 23, 59))).toBe('2025');
    expect(currentPeriodLabel('yearly', new Date(2026, 0, 1, 0, 1))).toBe('2026');
  });
});

/**
 * The forecast switcher's labels, and the one property that matters: every
 * label names the day count its option actually sets.
 *
 * The forecast's options used to be labelled "Weekly / Monthly / Yearly"
 * while setting 7 / 30 / 90 DAY horizons — so "Yearly" promised a year the
 * control could not deliver, and the panel's own subtitle ("the next 90
 * days") sat an inch below it contradicting the switcher. That is a screen a
 * manager makes reorder decisions from. Pinning the strings to
 * `periodToHorizonDays` means a change to a horizon must change its label,
 * or this suite says so.
 */
describe('periodHorizonLabel names the days each option sets', () => {
  it('is the horizon day count for every option', () => {
    for (const period of ['weekly', 'monthly', 'yearly'] as const) {
      expect(periodHorizonLabel[period]).toBe(`${periodToHorizonDays[period]} days`);
    }
  });

  it('never borrows a period name the horizon cannot deliver', () => {
    // The whole point of the map: no option may claim a period. "Yearly"
    // promising 90 days is exactly the bug, kept out of the copy.
    for (const label of Object.values(periodHorizonLabel)) {
      expect(label).not.toMatch(/week|month|year/i);
    }
  });
});

/**
 * The chart palette, and the one property that matters here.
 *
 * The product-trend panel plots up to six products at once, so two series
 * sharing a colour would draw two indistinguishable lines — the exact class
 * of bug a legend cannot rescue. The exact hexes are settled by the
 * both-themes paint census (legibility on the white and dark canvases), which
 * a unit test cannot do; what a unit test CAN pin is that no two series
 * collide, so a copy-paste edit to the palette fails here rather than on a
 * manager's screen.
 */
describe('getChartColors keeps every series distinguishable', () => {
  it('returns pairwise-distinct colours for the six series', () => {
    const colors = getChartColors();
    const series = [colors.neutral, colors.positive, colors.secondary, colors.tertiary, colors.quaternary, colors.quinary];

    expect(new Set(series).size).toBe(series.length);
  });

  it('keeps the axis colour its own value, not a series colour', () => {
    // The axis grey is also the neutral series grey's neighbour in spirit; it
    // must not BE one of the series, or a tick label reads as a seventh line.
    const colors = getChartColors();
    const series = [colors.neutral, colors.positive, colors.secondary, colors.tertiary, colors.quaternary, colors.quinary];

    expect(series).not.toContain(colors.axis);
  });
});

/**
 * The history a section keeps of the reports it has generated.
 *
 * The old model held a single `report`, so pressing the button a second time
 * silently replaced what the first one said — the manager had no way to check
 * what the insight had claimed before. These tests pin the new model: every
 * generated report is kept, newest first, the newest is what a fresh state
 * shows, and the picker can address an older one by its database row id —
 * the same id the "View History" page lists.
 */

describe('appendInsightHistory keeps the newest report on top', () => {
  it('prepends the new entry and keeps the older ones below it', () => {
    const first = record(REPORT, 'insight-1', '2026-10-10T01:00:00.000Z');
    const second = record(otherReport('Second.'), 'insight-2', '2026-10-12T01:00:00.000Z');

    const history = appendInsightHistory([first], second);

    expect(history).toEqual([second, first]);
  });

  it('drops the oldest entries past the limit, keeping the newest', () => {
    const old = record(REPORT, 'insight-old', '2026-01-01T01:00:00.000Z');
    const full = Array.from({ length: INSIGHT_HISTORY_LIMIT - 1 }, (_, index) =>
      record(REPORT, `insight-${index}`, `2026-06-01T01:00:${String(index % 60).padStart(2, '0')}.000Z`),
    );
    const newest = record(otherReport('Newest.'), 'insight-new', '2026-10-12T01:00:00.000Z');

    const history = appendInsightHistory(full, newest);

    expect(history).toHaveLength(INSIGHT_HISTORY_LIMIT);
    expect(history[0]).toBe(newest);
    expect(history).not.toContain(old);
  });
});

describe('displayedInsightEntry picks the entry on screen', () => {
  it('is null for an empty history', () => {
    expect(displayedInsightEntry(createEmptyInsightState())).toBeNull();
  });

  it('shows the newest entry when nothing else is being read', () => {
    const first = record(REPORT, 'insight-1', '2026-10-10T01:00:00.000Z');
    const second = record(otherReport('Second.'), 'insight-2', '2026-10-12T01:00:00.000Z');

    const displayed = displayedInsightEntry({
      ...createEmptyInsightState(),
      history: [second, first],
      viewingId: null,
    });

    expect(displayed).toBe(second);
  });

  it('shows the entry picked from the history, by its row id', () => {
    const first = record(REPORT, 'insight-1', '2026-10-10T01:00:00.000Z');
    const second = record(otherReport('Second.'), 'insight-2', '2026-10-12T01:00:00.000Z');

    const displayed = displayedInsightEntry({
      ...createEmptyInsightState(),
      history: [second, first],
      viewingId: 'insight-1',
    });

    expect(displayed).toBe(first);
  });

  it('shows nothing after Clear Insights, even though the records are still there', () => {
    // The third display state: "Clear Insights" clears the panel's TEXT. The
    // records stay — deleting them is the history table's delete.
    const first = record(REPORT, 'insight-1', '2026-10-10T01:00:00.000Z');

    const displayed = displayedInsightEntry({
      ...createEmptyInsightState(),
      history: [first],
      isReportCleared: true,
    });

    expect(displayed).toBeNull();
  });

  it('falls back to the newest when the picked entry is gone', () => {
    // Cleared, or replaced by a fresh generation: the panel must still show
    // something rather than nothing.
    const second = record(otherReport('Second.'), 'insight-2', '2026-10-12T01:00:00.000Z');

    const displayed = displayedInsightEntry({
      ...createEmptyInsightState(),
      history: [second],
      viewingId: 'insight-1',
    });

    expect(displayed).toBe(second);
  });
});

describe('runInsightRequest keeps every report it is given', () => {
  beforeEach(() => {
    insightCall.mockReset();
  });

  const salesContext = {
    feature: 'sales',
    totalA: 5818,
    totalB: 6535,
    growth: 12.3,
    selectionA: '2026 W36',
    selectionB: '2026 W37',
  } as const;

  it('puts the saved row on top of the history and shows it', async () => {
    const saved = record(REPORT, 'insight-9', '2026-10-12T01:00:00.000Z');
    insightCall.mockResolvedValue(saved);
    const { holder, setState } = stateHolder();

    await runInsightRequest(salesContext, setState);

    expect(holder.state.history).toHaveLength(1);
    expect(holder.state.history[0]).toBe(saved);
    // The row's id is what the picker addresses it by.
    expect(holder.state.viewingId).toBe('insight-9');
    expect(displayedInsightEntry(holder.state)).toBe(saved);
  });

  it('keeps the earlier report when a later one is generated', async () => {
    const first = record(REPORT, 'insight-1', '2026-10-10T01:00:00.000Z');
    const { holder, setState } = stateHolder({
      ...createEmptyInsightState(),
      history: [first],
      viewingId: 'insight-1',
    });
    const second = record(otherReport('Second.'), 'insight-2', '2026-10-12T01:00:00.000Z');
    insightCall.mockResolvedValueOnce(second);

    await runInsightRequest(salesContext, setState);

    expect(holder.state.history).toHaveLength(2);
    expect(holder.state.history[0]).toBe(second);
    expect(holder.state.history[1]).toBe(first);
    // The report just made is the one on screen, not the one being read before.
    expect(displayedInsightEntry(holder.state)).toBe(second);
  });

  it('leaves the history untouched when the request fails', async () => {
    insightCall.mockRejectedValue(new Error('503'));
    const first = record(REPORT, 'insight-1', '2026-10-10T01:00:00.000Z');
    const { holder, setState } = stateHolder({
      ...createEmptyInsightState(),
      history: [first],
      viewingId: 'insight-1',
    });

    await runInsightRequest(salesContext, setState);

    // A failed call produced no report to keep, and the sentence about it is
    // state, not history.
    expect(holder.state.history).toHaveLength(1);
    expect(holder.state.error).not.toBeNull();
    expect(holder.state.isLoading).toBe(false);
  });
});
