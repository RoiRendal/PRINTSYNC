import type { AnalyticsSummary as AnalyticsSummaryData } from '../api/analyticsApi';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TileRowSkeleton } from '../../../shared/components/feedback/TileRowSkeleton';
import { Badge, StatTile, StatTileRow } from '../../../shared/components/ui';
import { money } from './analytics-types';
import { SectionCard } from './SectionCard';

interface AnalyticsSummaryProps {
  summary: AnalyticsSummaryData | null;
  error: string | null;
  isLoading: boolean;
}

/**
 * The operational snapshot: how much activity there was, and nothing else.
 *
 * ### Why these three figures and not the other three
 *
 * This card used to carry five tiles and a row of top-item badges — Revenue,
 * Transactions, Orders, Avg ticket, Inventory alerts, and "Top items by revenue".
 *
 * Three of those six were the headline of an analysis that now sits directly
 * beneath them on the same screen, and they said it twice: the revenue figure was
 * the "Sales performance" tile, the alert count was the "Inventory forecast"
 * tile, and the first badge was the "Product trends" tile. On the live page that
 * read as ₱1,267,387 printed twice, a few centimetres apart.
 *
 * So the card keeps only the figures nothing else on the screen reports — the
 * activity counts and the average ticket — and the three analyses own their own
 * headlines. Nothing here is a number a reader can find again further down.
 *
 * The top-item list went with them. It was a ranking by revenue, and its first
 * entry was exactly what the Product trends tile showed; the full per-product
 * ranking lives on that page now, where it has room and can be read properly
 * rather than as a strip of badges.
 *
 * `topItems` is still on the payload and still used — the index reads its first
 * entry for the Product trends tile. It is only this card that no longer repeats
 * it.
 */
export function AnalyticsSummary({ summary, error, isLoading }: AnalyticsSummaryProps) {
  return (
    <SectionCard
      title="Operational Summary"
      description="Order activity for the current year to date."
      controls={summary && <Badge variant="accent">{summary.range.from} → {summary.range.to}</Badge>}
    >
      {isLoading ? <TileRowSkeleton columns={3} /> : error ? <ErrorState message={error} /> : summary ? (
        <StatTileRow columns={3}>
          <StatTile label="Transactions" value={summary.transactionCount.toLocaleString()} />
          <StatTile label="Orders" value={summary.orderCount.toLocaleString()} />
          <StatTile label="Avg ticket" value={money.format(summary.averageTransactionValue)} />
        </StatTileRow>
      ) : null}
    </SectionCard>
  );
}
