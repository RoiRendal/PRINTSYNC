import { Button } from '../../../shared/components/ui';
import { formatDayTitle, parseDateKey } from '../../../shared/lib/calendar';
import { RefreshCw } from '../../../shared/components/ui/icons';

/**
 * The Workspace's context line: what day this is, and how old the figures are.
 *
 * ### Why it exists at all
 *
 * The page is the only screen in the app whose numbers are all "right now", and
 * until now it said neither what day they described nor when they were read. A
 * count with no date beside it is a number a reader has to guess about — and on a
 * shop floor, guessing is how yesterday's board gets worked twice.
 *
 * Branch scope is rendered by the shared BranchScopeBar above the dashboard
 * context line, matching its position on other operational pages.
 *
 * ### Why the day comes from the payload
 *
 * `shopDay` is the server's answer (see `shopDayOf`), never `new Date()`. A tablet
 * with a wrong clock must not be able to change what day the page thinks it is.
 */
export interface DashboardContextLineProps {
  /** The shop's today, `YYYY-MM-DD`, from the summary payload. */
  shopDay: string | null;
  /** The shop's wall clock when the figures were computed, `YYYY-MM-DDTHH:MM:SS`. */
  asOf: string;
  onRefresh: () => void;
}

export function DashboardContextLine({ shopDay, asOf, onRefresh }: DashboardContextLineProps) {
  const day = shopDay ? parseDateKey(shopDay) : null;
  /*
   * `asOf` is a wall clock, not an instant, so the time is sliced out of the string
   * rather than parsed. `new Date('2026-10-24T14:03:00')` would be read in the
   * browser's zone and could print a different hour — the one thing this value
   * exists to prevent.
   */
  const updated = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(asOf) ? asOf.slice(11, 16) : '';

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-ink-gray-6">
      <span className="truncate">{day ? formatDayTitle(day) : 'Today'}</span>
      <span className="flex items-center gap-3">
        {updated && <span className="tabular-nums">Updated {updated}</span>}
        {/*
          The same control the table toolbars use — secondary, `size="icon"`, a bare
          15px glyph — so a refresh looks like a refresh wherever it appears. The
          word "Refresh" is gone on purpose: the icon is the affordance everywhere
          else in this app, and the `aria-label` and `title` keep it named for anyone
          who is not reading it with a mouse.
        */}
        <Button
          type="button"
          variant="secondary"
          size="icon"
          onClick={onRefresh}
          aria-label="Refresh"
          title="Refresh"
          className="shrink-0"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </span>
    </div>
  );
}
