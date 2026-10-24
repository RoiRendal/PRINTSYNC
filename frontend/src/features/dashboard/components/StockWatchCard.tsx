import { Link } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../shared/components/ui';
import { stockFigureClass } from '../../../shared/lib/stockLevel';
import { ALL_BRANCHES } from '../../../shared/components/BranchSelect';
import type { LowStockItem } from '../../orders/types';
import { formatCount, formatMoney } from '../utils/dashboardFormat';

/** How many shelves the card names before it stops and offers the list. */
const NAMED = 3;

/**
 * The Workspace's stock card: which shelves are running out.
 *
 * ### Why the count alone was not enough
 *
 * The old page carried a "Low Stock 5" tile that linked to the filtered inventory
 * list. The number was true and told nobody anything actionable — five of *what*?
 * This card names the worst three and links to the rest, which is the same
 * "count with names" argument the worklist makes one band above.
 *
 * ### The two totals are a caption, not tiles
 *
 * `totalStock` and `totalValue` were two of the page's five money-and-stock tiles.
 * They are a census and a valuation: nobody has ever decided what to do today
 * because the shelf was worth ₱52,340.50. They are not deleted — the Inventory
 * page still cannot compute them reliably over one page of a list, which is why
 * they moved here — they are demoted to the line of small print where they belong.
 *
 * ### The order is the server's
 *
 * `get_orders_summary` orders these worst-ratio-first and caps them at five; this
 * card takes the first three and does not re-sort. The colour comes from the same
 * `stockFigureClass` the inventory table and the POS catalogue use, so a shelf
 * that is red here is red there.
 */
export interface StockWatchCardProps {
  /** At most five shelves, worst ratio first. */
  items: LowStockItem[];
  /** How many shelves are at or below their reorder level — may exceed `items`. */
  lowStock: number;
  /** Units across the whole branch. */
  totalStock: number;
  /** `stock * price` summed — a valuation, not revenue. */
  totalValue: number;
  currencySymbol: string;
  /**
   * The scope the page is showing — `'all'` for the combined view, a branch id, or
   * `undefined` for the caller's own branch.
   *
   * In the combined view each row names its shop, and the "+N more" line stops
   * being a link: the inventory list has no branch column, so it cannot show two
   * shops' shelves without them becoming indistinguishable. Saying "+4 more across
   * both shops" without a door is the honest half of a door that would open onto
   * something misleading.
   */
  branchScope?: string | undefined;
}

export function StockWatchCard({
  items,
  lowStock,
  totalStock,
  totalValue,
  currencySymbol,
  branchScope,
}: StockWatchCardProps) {
  const showBranch = branchScope === ALL_BRANCHES;
  const shown = items.slice(0, NAMED);
  const remaining = Math.max(0, lowStock - shown.length);

  return (
    <Card padding="lg">
      <CardHeader>
        <CardTitle>Stock watch</CardTitle>
        <CardDescription>At or below reorder level.</CardDescription>
      </CardHeader>
      <CardContent>
        {shown.length === 0 ? (
          <p className="text-xs text-ink-gray-6">Every shelf is above its reorder level.</p>
        ) : (
          <ul>
            {shown.map((item) => (
              <li
                key={item.id}
                className="flex items-baseline justify-between gap-3 border-b border-[var(--color-outline-gray-1)] py-1.5 text-xs last:border-b-0"
              >
                <span className="min-w-0 truncate text-ink-gray-8" title={showBranch ? `${item.name} — ${item.branchName}` : item.name}>
                  {item.name}
                  {showBranch && <span className="ml-1 text-ink-gray-6">· {item.branchName}</span>}
                </span>
                {/*
                  The ratio, not just the figure: "4" says nothing without "of 10".
                  `stockFigureClass` is the app's one answer to how a stock figure
                  is coloured — red at zero, the low-stock amber below the reorder
                  level — and it returns `null` for a healthy shelf, which cannot
                  occur here because the server only sends at-or-below rows.
                */}
                <span
                  className={`shrink-0 tabular-nums ${stockFigureClass(item) ?? 'text-ink-gray-6'}`}
                >
                  {formatCount(item.stock)} / {formatCount(item.reorderLevel)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {remaining > 0 &&
          (showBranch ? (
            <p className="mt-2 text-2xs text-ink-gray-6">
              +{formatCount(remaining)} more across both shops
            </p>
          ) : (
            <Link
              to="/inventory?lowStock=1"
              className="mt-2 inline-block text-2xs text-ink-gray-6 underline-offset-2 hover:underline"
            >
              +{formatCount(remaining)} more
            </Link>
          ))}
        <p className="mt-3 border-t border-[var(--color-outline-gray-1)] pt-2 text-2xs text-ink-gray-6">
          {formatCount(totalStock)} units on hand · {formatMoney(totalValue, currencySymbol)} valuation
        </p>
      </CardContent>
    </Card>
  );
}
