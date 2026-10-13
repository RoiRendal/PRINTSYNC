import { Badge, Button, DropdownMenu, SurfaceCard } from '../../../shared/components/ui';
import {
  displayedInsightEntry,
  formatInsightStamp,
  formatInsightTime,
  type InsightState,
} from './analytics-types';

interface InsightPanelProps {
  state: InsightState;
  onGenerate: () => Promise<void>;
  /** Drop this section's history and start fresh. */
  onClear: () => void;
  /** Show an older report from the history, by its `generatedAt`. */
  onViewEntry: (generatedAt: string) => void;
}

/**
 * The insight report is generated ON REQUEST ONLY — there is deliberately no
 * unattended-generation control here.
 *
 * The research paper (Requirement 1.4, the context diagram, the DFD and §3.4)
 * describes an *option to generate* that the admin takes as a specific action;
 * §3.4 says the system "will only call the API" when users "take specific
 * actions". A checkbox that armed a background generator was the opposite of
 * that, and — because the generating effect re-ran whenever its computed inputs
 * changed — it was an unbounded call path rather than one call per session.
 * Do not reintroduce one.
 *
 * ### What is on screen
 *
 * The report currently being read (the newest, or one picked from the
 * history), and when there is more than one report, a picker over the section's
 * history of generated insights — so the manager can check what the insight
 * said each time it was used, not just the last time. "Clear Insights" drops
 * the lot. The history itself is persisted by `useInsightState`, so it survives
 * a refresh or a reload.
 */
export function InsightPanel({ state, onGenerate, onClear, onViewEntry }: InsightPanelProps) {
  const displayed = displayedInsightEntry(state);
  const [newest] = state.history;

  return (
    <SurfaceCard className="mt-4 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
        {/*
          Only offered when there is something to clear — an always-present
          button that does nothing on a fresh panel is a control that lies
          about the state of the screen. `ghost` because the dominant action
          here is "Generate Insights"; this is the quiet one beside it.
        */}
        {state.history.length > 0 && (
          <Button type="button" variant="ghost" onClick={onClear}>
            Clear Insights
          </Button>
        )}
        <Button type="button" onClick={onGenerate} isLoading={state.isLoading}>
          {state.isLoading ? 'Generating...' : 'Generate Insights'}
        </Button>
      </div>
      <p className="mt-2 text-2xs font-regular text-ink-gray-6">
        Last generated: {formatInsightTime(newest?.generatedAt ?? null)}
      </p>

      {/*
        The failure is a line of text, not a replacement for the card. The chart
        and tiles behind this panel are unaffected by the AI service being down,
        so they stay — the manager loses the written interpretation and nothing
        else, and is told why.

        No hue and no glyph, matching `ErrorState`: the sentence says what
        happened, so colour and an icon would only repeat it. `role="status"`
        rather than `role="alert"` because this arrives after a deliberate click,
        not unbidden.
      */}
      {state.error && (
        <p role="status" className="mt-2 text-xs leading-relaxed text-ink-gray-8">
          {state.error}
        </p>
      )}

      {displayed ? (
        <div className="mt-4 space-y-3 text-xs leading-relaxed text-ink-gray-8">
          <p><span className="font-semibold text-ink-gray-8">Overview:</span> {displayed.report.overview}</p>
          <div>
            <p className="font-semibold text-ink-gray-8">Key Findings:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {displayed.report.keyFindings.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
          <p><span className="font-semibold text-ink-gray-8">Risk / Watchout:</span> {displayed.report.riskWatchout}</p>
          <p><span className="font-semibold text-ink-gray-8">Recommended Action:</span> {displayed.report.recommendedAction}</p>
          <Badge variant="accent">Confidence {Math.max(0, Math.min(100, displayed.report.confidence)).toFixed(1)}%</Badge>
        </div>
      ) : (
        <p className="mt-4 text-xs text-ink-gray-6">Generate insights to view a fixed mini-report.</p>
      )}

      {/*
        The history picker, offered once there is a second report to read. One
        report is not a history — a one-option picker would only be a way of
        re-showing what is already on screen. Each option is dated to the
        minute, because two reports generated hours apart on different days
        must not read as the same label.

        A dropdown rather than a list of links, per the app's standing picker
        rule: the trigger shows the entry currently being read, and the list
        stays out of the page's length however many reports accumulate.
      */}
      {state.history.length > 1 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--color-outline-gray-1)] pt-3">
          <span className="text-2xs font-regular text-ink-gray-6">Previous insights</span>
          <DropdownMenu
            value={displayed?.generatedAt ?? ''}
            options={state.history.map((entry) => ({
              value: entry.generatedAt,
              label: formatInsightStamp(entry.generatedAt),
            }))}
            onChange={onViewEntry}
            ariaLabel="Insight history"
          />
        </div>
      )}
    </SurfaceCard>
  );
}
