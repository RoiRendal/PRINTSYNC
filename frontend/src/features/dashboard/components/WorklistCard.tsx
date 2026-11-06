import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../shared/components/ui';
import { phaseTone } from '../../orders/utils/phaseTone';
import type { WorklistOrder } from '../../orders/types';
import { ALL_BRANCHES } from '../../../shared/components/BranchSelect';
import { daysLate, formatAmount } from '../utils/dashboardFormat';

/**
 * "Needs attention" — the eight jobs the shop should look at first.
 *
 * ### Why this is the page's centrepiece
 *
 * Every other band counts. This one names. A count sends the reader one click away
 * to find out *which* job is late; on the morning a shop actually has, that click
 * is the difference between a dashboard and a wall chart.
 *
 * ### The order is the server's, and is not re-sorted here
 *
 * `get_orders_summary` sorts late → due today → soonest → undated, and caps the
 * list at eight. This component draws them in the order it receives, because a
 * second opinion about urgency is a second thing to keep in step with the tiles
 * directly above it.
 *
 * ### Lateness is measured against the payload's day
 *
 * `shopDay` comes from the summary (see `shopDayOf`), never from the browser. Red
 * is the app's single lateness signal and it is spent here — on the date, which is
 * also the cell that carries the days-late count, so the colour is never the only
 * thing saying it.
 *
 * ### Rows are one line, always
 *
 * The house table rule. Long customer names clip; the full value is on the cell's
 * `title`. The name is a real `<Link>`, so a keyboard or screen-reader user has a
 * focusable target — the whole row is also clickable, as a pointer convenience.
 */
export interface WorklistCardProps {
  rows: WorklistOrder[];
  /** The shop's today, `YYYY-MM-DD`, from the summary payload. */
  shopDay: string | null;
  /**
   * The scope the page is showing — `'all'` for head office's combined view, a
   * branch id, or `undefined` for the caller's own branch.
   *
   * It decides two things: whether a Shop column is drawn (in a single-branch list
   * every row would repeat the same word), and what each row's link carries, so a
   * job from the other shop still opens from here.
   */
  branchScope?: string | undefined;
}

export function WorklistCard({ rows, shopDay, branchScope }: WorklistCardProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const showBranch = branchScope === ALL_BRANCHES;
  /*
   * Where the order page's back link should return to. Built from the current
   * location so the dashboard's own query string survives the round trip — the
   * same hand-off the calendar's chips use.
   */
  const from = `${location.pathname}${location.search}`;
  /*
   * The row link carries the scope, not the row's own branch: `all` means "no
   * branch predicate", which is what lets head office open a job belonging to
   * either shop. Sending the row's branch id would work today and break the day a
   * third shop opens.
   */
  const orderHref = (id: string) =>
    branchScope ? `/orders/${id}?branch=${encodeURIComponent(branchScope)}` : `/orders/${id}`;

  return (
    <Card padding="lg">
      <CardHeader>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <CardTitle>Needs attention</CardTitle>
          <Link
            to={branchScope ? `/orders?branch=${encodeURIComponent(branchScope)}` : '/orders'}
            className="text-2xs text-ink-gray-6 underline-offset-2 hover:underline"
          >
            All orders
          </Link>
        </div>
        <CardDescription>Late first, then due today, then soonest.</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-xs text-ink-gray-6">
            Nothing is due and nothing is late — the board is clear.
          </p>
        ) : (
          <TableContainer>
            <Table compact>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Order</TableHead>
                  {showBranch && <TableHead>Shop</TableHead>}
                  <TableHead>Phase</TableHead>
                  {/*
                    The due date is LEFT-aligned, unlike the balance beside it.
                    Every date is `YYYY-MM-DD` in `tabular-nums`, so a left edge puts
                    all eight of them on one vertical line — which is what makes a
                    column of dates scannable — and the days-late note then falls to
                    the right of its own date instead of shoving it along. Aligning
                    this column right aligned the *end* of each row instead, so the
                    dates themselves sat ragged against their suffixes.
                  */}
                  <TableHead>Due</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const late = daysLate(row.dueDate, shopDay);
                  const owed = Math.max(0, row.amount - row.paid);
                  return (
                    <TableRow
                      key={row.id}
                      className="cursor-pointer"
                      onClick={() => navigate(orderHref(row.id), { state: { from } })}
                    >
                      <TableCell className="max-w-0 truncate" recordLabel="Customer" recordPrimary title={row.customer}>
                        <Link
                          to={orderHref(row.id)}
                          state={{ from }}
                          className="record-action inline-block text-ink-gray-8"
                        >
                          {row.customer}
                        </Link>
                      </TableCell>
                      {/*
                        The Shop column exists only in the combined view. In a
                        single-branch list it would print the same word on every
                        row, which is the noise this page keeps deleting.
                      */}
                      {showBranch && (
                        <TableCell className="whitespace-nowrap text-ink-gray-6" recordLabel="Branch" title={row.branchName}>
                          {row.branchName}
                        </TableCell>
                      )}
                      <TableCell recordLabel="Work phase">
                        <Badge variant={phaseTone(row.status)} className="max-w-full truncate">
                          {row.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums" recordLabel="Due date">
                        {row.dueDate ? (
                          <span className={late > 0 ? 'text-ink-red-8' : 'text-ink-gray-6'}>
                            {row.dueDate}
                            {late > 0 && <span className="ml-1 text-2xs">· {late}d late</span>}
                          </span>
                        ) : (
                          <span className="text-ink-gray-6">No due date</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums" recordLabel="Balance">
                        {/*
                          No currency symbol, matching the orders table: the column
                          header names the quantity, and a symbol on every row is
                          eight repetitions of the same fact. The card above this
                          one carries the symbol, where a single figure needs it.
                        */}
                        {owed > 0 ? (
                          <span className="text-ink-gray-8">{formatAmount(owed)}</span>
                        ) : (
                          <span className="text-ink-gray-6">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </CardContent>
    </Card>
  );
}
