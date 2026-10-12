import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TileRowSkeleton } from '../../../shared/components/feedback/TileRowSkeleton';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { Skeleton, StatTile, StatTileRow, SurfaceCard } from '../../../shared/components/ui';
import { useOrdersSummary } from '../../orders/hooks/useOrdersSummary';
import { OrderIntakeCard } from '../components/OrderIntakeCard';
import { OrdersByStatusCard } from '../components/OrdersByStatusCard';
import type { OrderStatus, OrdersSummary } from '../../orders/types';

/**
 * The Workspace: how much work is waiting, and where to act on it.
 *
 * Three bands, after ERPNext's dashboard arrangement — number cards that answer
 * "what needs attention" above charts that show the shape behind them:
 *
 *   - **The queue row** is work in flight — Pending, Designing, In Production
 *     and Ready for Pickup. Each tile *is* the filter: clicking "Ready for
 *     Pickup" opens `/orders` already narrowed to those orders, because Phases
 *     4/4b/6 made the lists honour a query parameter server-side. One click from
 *     "what needs attention" to the list that answers it.
 *   - **The money-and-stock row** is five snapshots, none carrying a date range:
 *     the two unpaid figures (how many board orders are owed money, and what the
 *     owed total is — both linking to the `?unpaid=true` list that answers them)
 *     and Inventory's three figures. Revenue is still deliberately absent: it is
 *     a money figure with a date range and belongs on Analytics. A balance and a
 *     valuation are snapshots, which is why they are allowed here.
 *   - **The charts** are counts only — orders taken per day over the last 14
 *     days, and how the board is spread across its phases. The moment a chart
 *     axis starts reading pesos it has crossed into Analytics' territory.
 *
 * **Low stock appears once.** The queue row used to carry it as a fifth tile, and
 * moving Inventory's own "Low Stock" card up would have printed the same number
 * twice on one screen, so the tile lives in the money-and-stock row. It still
 * links to `/inventory?lowStock=1`, the filtered list that labels it.
 *
 * Every figure comes from `GET /orders/summary`, computed in the database over
 * the whole table and scoped to the caller's branch. There is no client-side tally
 * here, by design — a number derived from page 1 of a 20-row list is the defect
 * this page used to carry, and it is exactly the defect the Inventory page's
 * totals had before they moved here.
 */

/**
 * The Workspace tile is the app's one `StatTile`, and two things about the old
 * one are worth recording because neither is obvious from the result.
 *
 * **The unit word moved into the label.** "Pending" plus a small "orders" beside
 * the figure was the only tile in the app with three lines of content, so it
 * stood taller than the Orders, Inventory and Customers rows — which is exactly
 * the inconsistency this round exists to remove. The label is a noun phrase now
 * ("Pending orders"), which is what `StatTile` documents it as.
 *
 * **The hint sentence is gone.** "New jobs not yet started." was orientation
 * text, and dropping it costs that — but it was also the reason the Dashboard
 * row was three lines while every other page is two, and the same information
 * is one click away in the list the tile opens.
 *
 * **The red low-stock figure is gone too.** ERPNext never colours a number,
 * and a red "5" said with colour what the label already says with words. Low
 * stock above zero is still visible: the tile names it, and it links straight
 * to the filtered inventory view that labels it.
 *
 * **The header is gone as well.** `DashboardHeader` printed an `h1` reading
 * "Dashboard" and a subtitle sentence inside the page, immediately under a
 * toolbar that already named the page. Both were removed in the same pass as
 * every other page's header (the toolbar carries the name now), which also
 * takes the sentence — the last piece of orientation text on this screen. The
 * counts are one click from the lists they count, so the tiles speak for
 * themselves.
 */

/** Reads one status's count from the zero-filled `byStatus` array. */
function countFor(summary: OrdersSummary, status: OrderStatus): number {
  return summary.byStatus.find((entry) => entry.status === status)?.count ?? 0;
}

/** The loading form of the charts band: two cards where the charts will land. */
function ChartSkeleton() {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {[0, 1].map((card) => (
        <SurfaceCard key={card} className="p-5">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="mt-2 h-3 w-44" />
          <Skeleton className="mt-4 h-[240px] w-full" />
        </SurfaceCard>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const { summary, error, isLoading, refresh } = useOrdersSummary();

  // First load: nothing to show yet. The Workspace is three bands — four order
  // queues, five money-and-stock figures, then the two charts — so the
  // placeholder is the same three bands, spaced the same way. No `min-h-64`: it
  // would reserve 256px for rows that are 84px tall.
  if (isLoading && !summary) {
    return (
      <div className="space-y-5">
        <TileRowSkeleton columns={[4, 5]} />
        <ChartSkeleton />
      </div>
    );
  }

  // No data at all — say so plainly. Deliberately no zeros: a screen of zeros
  // looks like a quiet morning, not a failed request.
  if (!summary) {
    return (
      <div className="space-y-5">
        <ErrorState
          title="Workspace unavailable"
          message={error ?? 'The workspace counts could not be loaded.'}
          onRetry={refresh}
          className="min-h-64"
        />
      </div>
    );
  }

  const queueCards: Array<{ label: string; count: number; to: string }> = [
    {
      label: 'Pending orders',
      count: countFor(summary, 'Pending'),
      to: '/orders?status=Pending',
    },
    {
      label: 'Designing orders',
      count: countFor(summary, 'Designing'),
      to: '/orders?status=Designing',
    },
    {
      label: 'In Production orders',
      count: countFor(summary, 'In Production'),
      to: `/orders?status=${encodeURIComponent('In Production')}`,
    },
    {
      label: 'Ready for Pickup orders',
      count: countFor(summary, 'Ready for Pickup'),
      to: `/orders?status=${encodeURIComponent('Ready for Pickup')}`,
    },
  ];

  /*
   * "Waiting" is the four queues plus unpaid orders, and unpaid orders still
   * count even though the tile sits in the row below — an order with money owed
   * is work somebody has to do (collect it). Keeping it in the sum is what stops
   * the note reading "every queue is clear" while an unpaid figure sits on
   * screen beside it: the note only appears when the sum is zero, which means
   * unpaid is zero too.
   */
  const workWaiting = queueCards.reduce((total, card) => total + card.count, 0) + summary.unpaidCount;

  return (
    <div className="space-y-5">
      {/* A background reload failed but the last good counts are still on screen —
          keep them, and say they may be behind. */}
      {error && <InlineAlert message={`${error} Showing the last known counts.`} />}

      <StatTileRow columns={4}>
        {queueCards.map((card) => (
          <StatTile key={card.label} label={card.label} value={card.count} to={card.to} />
        ))}
      </StatTileRow>

      {/*
        The money-and-stock row: five snapshots with no date range. Both unpaid
        tiles link to the same board list the count comes from — the list the
        `?unpaid=true` chip labels — because a number the reader cannot walk
        behind is a number they cannot trust.
      */}
      <StatTileRow columns={5}>
        <StatTile label="Unpaid orders" value={summary.unpaidCount.toLocaleString()} to="/orders?unpaid=true" />
        <StatTile label="Receivables" value={`₱${summary.totalReceivable.toFixed(2)}`} to="/orders?unpaid=true" />
        <StatTile label="Total Stock" value={summary.totalStock.toLocaleString()} />
        <StatTile label="Stock Value" value={`₱${summary.totalValue.toFixed(2)}`} />
        <StatTile label="Low Stock" value={summary.lowStock.toLocaleString()} to="/inventory?lowStock=1" />
      </StatTileRow>

      {/*
        The charts band, after ERPNext's Full-then-Half grid: the intake trend
        spans the width (fourteen day-columns need it), the status spread sits
        beside room for what may join it later. Both charts read figures the
        summary payload already carried — no second request, so the bands on
        screen can never disagree with each other.
      */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="lg:col-span-2">
          <OrderIntakeCard series={summary.intake14} />
        </div>
        <OrdersByStatusCard byStatus={summary.byStatus} />
      </div>

      {workWaiting === 0 && (
        <p className="text-xs text-ink-gray-6">
          Nothing is waiting right now — every queue is clear.
        </p>
      )}
    </div>
  );
}
