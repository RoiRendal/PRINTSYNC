import { Link } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../shared/components/ui';
import { formatCount, formatMoney } from '../utils/dashboardFormat';
import { withBranchScope } from '../../../shared/lib/branchScope';

/**
 * The Workspace's money card: what came in today, and what is still owed.
 *
 * ### Why a day figure is allowed here when revenue is not
 *
 * The page deliberately carries no revenue: a money figure with a *date range* is
 * a performance number and belongs on Analytics, where the reader has chosen to
 * study it. "Collected today" is not that. It is one day, it is the number a
 * cashier reconciles the drawer against, and it is a snapshot in exactly the sense
 * the unpaid balance already is.
 *
 * There is no money CHART anywhere on this page, and that is the line: the moment
 * an axis starts reading pesos, the Workspace has become a second, worse Analytics.
 *
 * ### Why only one of the two figures is a link
 *
 * `Owed on open jobs` opens the `?unpaid=true` list, which is the exact set of
 * orders whose balances sum to it — the count and the list are one thing. Nothing
 * in the app lists "payments received today", so the collected figure is a
 * read-only number rather than a door that leads nowhere.
 */
export interface MoneyCardProps {
  /** Money received today, both sources, in the shop's day. */
  collectedToday: number;
  /** The sum of every open order's remaining balance. */
  totalReceivable: number;
  /** How many open orders carry a balance. */
  unpaidCount: number;
  currencySymbol: string;
  branchScope?: string;
}

export function MoneyCard({ collectedToday, totalReceivable, unpaidCount, currencySymbol, branchScope }: MoneyCardProps) {
  return (
    <Card padding="lg">
      <CardHeader>
        <CardTitle>Money</CardTitle>
        <CardDescription>Today, and what is still owed.</CardDescription>
      </CardHeader>
      <CardContent>
        <dl>
          <div className="flex items-baseline justify-between gap-3 border-b border-[var(--color-outline-gray-1)] py-2">
            <dt className="text-xs text-ink-gray-6">Collected today</dt>
            <dd className="tabular-nums text-xl font-bold text-ink-gray-8">
              {formatMoney(collectedToday, currencySymbol)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 border-b border-[var(--color-outline-gray-1)] py-2">
            <dt className="text-xs text-ink-gray-6">Owed on open jobs</dt>
            <dd className="tabular-nums text-xl font-bold text-ink-gray-8">
              {formatMoney(totalReceivable, currencySymbol)}
            </dd>
          </div>
          {/*
            The count gets its own line rather than riding beside the label. Two
            facts of different weight — a figure and how many jobs make it up —
            read as one run-on when they share a line, and this is the line that
            opens the list the figure came from.
          */}
          <div className="flex items-baseline justify-between gap-3 pt-2">
            <dt className="text-xs text-ink-gray-6">Orders owing</dt>
            <dd className="text-xs">
              <Link
                to={withBranchScope('/orders?unpaid=true', branchScope)}
                className="tabular-nums text-ink-gray-8 underline-offset-4 hover:underline"
                aria-label={`${formatMoney(totalReceivable, currencySymbol)} owed across ${formatCount(unpaidCount)} orders — open the unpaid list`}
              >
                {formatCount(unpaidCount)} orders →
              </Link>
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}
