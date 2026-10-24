import { Button } from '../../../shared/components/ui';
import { BranchSelect } from '../../../shared/components/BranchSelect';
import { formatDayTitle, parseDateKey } from '../../../shared/lib/calendar';
import { RefreshCw } from '../../../shared/components/ui/icons';
import type { Branch } from '@printsync/shared-types';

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
 * ### Why the branch is a control here and a label nowhere
 *
 * For a single-branch account the header already names the shop:
 * `businessDisplayName` comes from the branch's own branding row, so it reads
 * "PrintSync Balayan" on one account and "PrintSync Nasugbu" on the other's.
 * Repeating that in this line would be the same fact printed twice, which is the
 * duplication this page keeps deleting — so there is no *label*.
 *
 * Head office is different: for them the scope is a **choice**, and a choice needs
 * a control. The selector appears here, where the page states what it is describing,
 * and only for an account that may cross branches — the server refuses the rest
 * regardless, so this is a convenience rather than the guard.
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
  /**
   * The branch selector, or `undefined` when this account may not cross branches.
   *
   * Passed in rather than rendered here because the component would otherwise need
   * the branch list, the auth store and the URL — three dependencies for one
   * control. `undefined` is the staff case, and it is the only difference between
   * the two renderings: a staff account sees the same line without a picker.
   */
  branchControl?: {
    value: string | undefined;
    onChange: (value: string | undefined) => void;
    branches: readonly Branch[];
    ownBranchId: string | null;
  };
}

export function DashboardContextLine({ shopDay, asOf, onRefresh, branchControl }: DashboardContextLineProps) {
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
        {branchControl && (
          <BranchSelect
            value={branchControl.value}
            onChange={branchControl.onChange}
            branches={branchControl.branches}
            ownBranchId={branchControl.ownBranchId}
          />
        )}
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
