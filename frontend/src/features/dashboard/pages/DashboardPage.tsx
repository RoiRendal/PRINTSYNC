import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TileRowSkeleton } from '../../../shared/components/feedback/TileRowSkeleton';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { Card, Skeleton, StatTile, StatTileRow } from '../../../shared/components/ui';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';
import { useAuth } from '../../../app/stores/useAuthStore';
import { useBranches } from '../../../shared/hooks/useBranches';
import { useUrlFilter } from '../../../shared/hooks/useUrlFilter';
import { useOrdersSummary } from '../../orders/hooks/useOrdersSummary';
import { DashboardContextLine } from '../components/DashboardContextLine';
import { MoneyCard } from '../components/MoneyCard';
import { OrderIntakeCard } from '../components/OrderIntakeCard';
import { StockWatchCard } from '../components/StockWatchCard';
import { WorklistCard } from '../components/WorklistCard';
import { formatCount, shopDayOf } from '../utils/dashboardFormat';
import type { OrderStatus, OrdersSummary } from '../../orders/types';

/**
 * The Workspace: what to do today, what is stuck, and whether the shop is healthy.
 *
 * ### What this page is for
 *
 * It is not a report about the shop. It is the first five minutes of somebody's
 * shift — so every element answers one of three questions, in this order, and a
 * figure that answers none of them belongs on Analytics instead:
 *
 *   1. **What must I do today?** The four tiles, and the worklist beneath them.
 *   2. **What is stuck or owed?** The money card, and the late rows in the worklist.
 *   3. **Is the shop healthy enough to keep taking work?** Intake and stock.
 *
 * ### The four bands
 *
 *   - **Context** — the shop's day, when the figures were read, and Refresh. The
 *     page is the only screen whose numbers are all "right now", and it used to
 *     say neither what day they described nor how old they were.
 *   - **Today** — due today, overdue, ready for pickup, open jobs. Each tile is a
 *     link, and each link carries the filter that reproduces the count
 *     (`?due=today`, `?overdue=true`, `?status=…`, `?open=true`). A tile whose
 *     count cannot be reproduced by the list it opens is the defect this page
 *     exists to prevent, so the predicates were built server-side in Phase B
 *     before the tiles were drawn here.
 *   - **Needs attention** — at most eight open jobs, late first. The page's
 *     centrepiece: the one element that answers "what do I do first" with names
 *     instead of counts.
 *   - **Shop health** — money and stock side by side, then intake across the full
 *     width beneath them. Not three equal cards: fourteen day labels do not fit in
 *     a third of the page, and a thinned axis on a daily series reads as missing
 *     days.
 *
 * ### What was removed, and why
 *
 * - **The status chart.** It drew six bars for the six phases, four of which were
 *   already tiles directly above it, with the same numbers. Printing the same
 *   figure twice on one screen is the duplication this page's own notes forbid.
 * - **The `Total Stock` and `Stock Value` tiles.** A census and a valuation: they
 *   changed nobody's next action, and neither had a destination. They are not
 *   deleted — the Inventory page still cannot compute them over one page of a list
 *   — they are the stock card's caption now.
 * - **The "every queue is clear" footer.** The worklist's own empty state says it,
 *   more precisely, in the place the reader is already looking.
 *
 * ### Every figure is still the server's
 *
 * One `GET /orders/summary`, computed in the database over the whole table and
 * scoped to the caller's branch. There is no client-side tally here by design, and
 * no fallback: a count derived from page 1 of a 20-row list is the defect this
 * page used to carry.
 *
 * The *day* is the server's too — `shopDayOf` reads it out of the payload. A tablet
 * with a wrong clock cannot change what the page thinks today is.
 */

/** Reads one status's count from the zero-filled `byStatus` array. */
function countFor(summary: OrdersSummary, status: OrderStatus): number {
  return summary.byStatus.find((entry) => entry.status === status)?.count ?? 0;
}

/** The loading form: the same bands, in the same rhythm, with nothing in them. */
function DashboardSkeleton() {
  return (
    <div className="space-y-5">
      <TileRowSkeleton columns={4} />
      <Card padding="lg">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="mt-2 h-3 w-56" />
        <Skeleton className="mt-4 h-[180px] w-full" />
      </Card>
      {/* Two cards, then the chart's own full-width row — the same shape the
          figures land in, so nothing jumps when they arrive. */}
      <div className="grid gap-5 lg:grid-cols-2">
        {[0, 1].map((card) => (
          <Card key={card} padding="lg">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="mt-2 h-3 w-40" />
            <Skeleton className="mt-4 h-[120px] w-full" />
          </Card>
        ))}
      </div>
      <Card padding="lg">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="mt-2 h-3 w-44" />
        <Skeleton className="mt-4 h-[200px] w-full" />
      </Card>
    </div>
  );
}

export default function Dashboard() {
  /*
   * The branch scope lives in the URL, like every other filter in this app — so a
   * head-office reader can send "both shops" to a colleague, and the tiles' links
   * carry it without the page having to remember anything.
   *
   * `''` is the clear value: it deletes the parameter, which the server reads as
   * "the caller's own branch".
   */
  const [branchParam, setBranchParam] = useUrlFilter('branch', '');
  const branchScope = branchParam || undefined;

  const { currentUser } = useAuth();
  const isHeadOffice = currentUser?.canViewAllBranches === true;
  /*
   * Loaded unconditionally, used only for head office — the same shape the
   * Analytics layout uses. The list is small and cached by the browser, and
   * branching the hook on a permission would make the component's hooks
   * conditional.
   */
  const { branches } = useBranches();

  const { summary, error, isLoading, refresh } = useOrdersSummary(branchScope);
  /*
   * The shop's own currency symbol, from the branch's branding row — the same
   * value the receipts and the inventory form print. Hardcoding `₱` here would be
   * a second answer to a question the settings already answer.
   */
  const { currencySymbol } = useBusinessBranding();

  if (isLoading && !summary) return <DashboardSkeleton />;

  /*
   * No data at all — say so plainly. Deliberately no zeros: a screen of zeros looks
   * like a quiet morning, not a failed request.
   */
  if (!summary) {
    return (
      <ErrorState
        title="Workspace unavailable"
        message={error ?? 'The workspace counts could not be loaded.'}
        onRetry={refresh}
        className="min-h-64"
      />
    );
  }

  const shopDay = shopDayOf(summary);

  /*
   * Every door this page opens carries the scope it is describing. A tile that
   * counted two shops and opened one is the defect this page exists to prevent, so
   * the scope is appended once, here, rather than remembered at each call site.
   */
  const withBranch = (path: string) =>
    branchScope ? `${path}${path.includes('?') ? '&' : '?'}branch=${encodeURIComponent(branchScope)}` : path;

  const todayTiles: Array<{ label: string; value: number; to: string }> = [
    { label: 'Due today', value: summary.dueToday, to: withBranch('/orders?due=today') },
    { label: 'Overdue', value: summary.overdue, to: withBranch('/orders?overdue=true') },
    {
      label: 'Ready for pickup',
      value: countFor(summary, 'Ready for Pickup'),
      to: withBranch(`/orders?status=${encodeURIComponent('Ready for Pickup')}`),
    },
    { label: 'Open jobs', value: summary.open, to: withBranch('/orders?open=true') },
  ];

  return (
    <div className="space-y-5">
      {/* A background reload failed but the last good counts are still on screen —
          keep them, and say they may be behind. */}
      {error && <InlineAlert message={`${error} Showing the last known counts.`} />}

      <DashboardContextLine
        shopDay={shopDay}
        asOf={summary.asOf}
        onRefresh={refresh}
        /*
         * Spread rather than passed as `undefined`: the repo runs with
         * `exactOptionalPropertyTypes`, where an absent prop and an explicit
         * `undefined` are different things.
         */
        {...(isHeadOffice
          ? {
              branchControl: {
                value: branchScope,
                onChange: (next: string | undefined) => setBranchParam(next ?? ''),
                branches,
                ownBranchId: currentUser?.branchId ?? null,
              },
            }
          : {})}
      />

      <StatTileRow columns={4}>
        {todayTiles.map((tile) => (
          <StatTile key={tile.label} label={tile.label} value={formatCount(tile.value)} to={tile.to} />
        ))}
      </StatTileRow>

      <WorklistCard rows={summary.worklist} shopDay={shopDay} branchScope={branchScope} />

      <div className="grid gap-5 lg:grid-cols-2">
        <MoneyCard
          collectedToday={summary.collectedToday}
          totalReceivable={summary.totalReceivable}
          unpaidCount={summary.unpaidCount}
          currencySymbol={currencySymbol}
        />
        <StockWatchCard
          items={summary.lowStockItems}
          lowStock={summary.lowStock}
          totalStock={summary.totalStock}
          totalValue={summary.totalValue}
          currencySymbol={currencySymbol}
          branchScope={branchScope}
        />
      </div>

      {/*
        The intake chart gets a row of its own, below the two cards rather than
        beside them. Fourteen day labels do not fit in a third of the page, and
        recharts' answer to that is to thin them — which on a daily series reads as
        missing days rather than a tighter axis. Full width, every day is labelled.
      */}
      <OrderIntakeCard series={summary.intake14} />
    </div>
  );
}
