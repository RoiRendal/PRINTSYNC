import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../shared/components/ui';
import { stockFigureClass } from '../../../shared/lib/stockLevel';
import { ALL_BRANCHES } from '../../../shared/components/BranchSelect';
import type { LowStockItem } from '../../orders/types';
import { formatCount, formatMoney } from '../utils/dashboardFormat';

/**
 * The tallest the list gets before it scrolls.
 *
 * Six rows of this height. The card sits beside Money in a two-up row, so its
 * height has to be bounded by something other than how many shelves happen to be
 * low — otherwise a bad week stretches one card and leaves the other floating.
 * Six is the number that shows there is a list without turning the card into the
 * tallest thing on the page.
 */
const LIST_MAX_HEIGHT_CLASS = 'max-h-[174px]';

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
  /**
   * Every shelf at or below its reorder level, out of stock first.
   *
   * The payload carries the whole set — the card scrolls rather than truncating —
   * so there is no count to reconcile here. `OrdersSummary.lowStock` is the same
   * predicate, and the live probe asserts the two agree.
   */
  items: LowStockItem[];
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
  totalStock,
  totalValue,
  currencySymbol,
  branchScope,
}: StockWatchCardProps) {
  const showBranch = branchScope === ALL_BRANCHES;

  return (
    <Card padding="lg">
      <CardHeader>
        <CardTitle>Stock watch</CardTitle>
        <CardDescription>Out of stock first, then closest to the reorder level.</CardDescription>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-xs text-ink-gray-6">Every shelf is above its reorder level.</p>
        ) : (
          /*
           * Every row, not the first three and a "+N more". The card scrolls
           * instead: a watch list that hides its own tail is not a watch list, and
           * the count in the payload is the same predicate as the rows, so there is
           * nothing left over to summarise.
           *
           * `pr-1` keeps the last digit off the scrollbar.
           */
          <ul className={`${LIST_MAX_HEIGHT_CLASS} overflow-y-auto pr-1`}>
            {items.map((item) => (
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
        <p className="mt-3 border-t border-[var(--color-outline-gray-1)] pt-2 text-2xs text-ink-gray-6">
          {formatCount(totalStock)} units on hand · {formatMoney(totalValue, currencySymbol)} valuation
        </p>
      </CardContent>
    </Card>
  );
}
