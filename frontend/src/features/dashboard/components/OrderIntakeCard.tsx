import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../shared/components/ui';
import { chartTooltipItemStyle, chartTooltipStyle, getChartColors } from '../../analytics/components/analytics-types';

/**
 * The Dashboard's intake chart: orders taken per shop-local day, last 14 days.
 *
 * It is a *count* chart, and that is the line it does not cross: money with a
 * date range belongs on Analytics, and the day the axis starts reading pesos is
 * the day this card moves there. The series comes from the summary RPC
 * zero-filled against the shop's own clock, so an empty day is a real 0 rendered
 * as a gap-height bar — never a missing column that would quietly rescale the
 * axis.
 *
 * ### Why it has a row to itself
 *
 * It used to sit in a three-up grid beside Money and Stock, at about a third of
 * the page. Fourteen day labels do not fit in that width, so recharts thinned them
 * — and a thinned axis on a *daily* series is worse than a crowded one, because the
 * gaps it leaves look like missing days. Full width, every day is labelled, and the
 * card keeps its neighbours above rather than beside it.
 *
 * The card is shared `Card`, not a bespoke surface: the flat-style rounds left
 * exactly one card treatment, and a chart has no business inventing another.
 * Chart colours come from `getChartColors()` — the one place a chart colour is
 * written down — and animation is off, matching every analytics chart: recharts
 * animates on mount regardless of `prefers-reduced-motion`, and a dashboard that
 * reloads its counts in the background would replay the animation on each reload.
 */
export function OrderIntakeCard({ series }: { series: Array<{ date: string; count: number }> }) {
  const colors = getChartColors();
  const data = series.map((entry) => ({
    ...entry,
    /*
     * `en-PH`, not the machine's locale. Same argument `dashboardFormat` makes for
     * the figures: a chart labelled one way on the counter tablet and another way
     * on the office laptop is a support call about a missing day.
     */
    label: new Date(`${entry.date}T00:00:00`).toLocaleDateString('en-PH', {
      month: 'short',
      day: 'numeric',
    }),
  }));
  const isQuiet = data.every((entry) => entry.count === 0);

  return (
    <Card padding="lg">
      <CardHeader>
        <CardTitle>Order intake</CardTitle>
        <CardDescription>Orders taken per day, last 14 days.</CardDescription>
      </CardHeader>
      <CardContent>
        {isQuiet ? (
          <p className="text-xs text-ink-gray-6">No orders taken in the last 14 days.</p>
        ) : (
          <div className="h-[200px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(142,142,147,0.24)" strokeDasharray="4 4" vertical={false} />
                {/*
                  `interval={0}` forces every one of the 14 ticks. Left to itself
                  recharts drops labels it thinks will collide, which is how the axis
                  came to read "Oct 11" and then "Oct 14" — the three days between
                  them were there, unlabelled, and a reader counting bars could not
                  tell which was which.

                  It only works because the card is now full width (see the page):
                  at a third of the row, 14 labels cannot fit at any font size that
                  is still readable. The two changes are one change.
                */}
                <XAxis
                  dataKey="label"
                  interval={0}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: colors.axis }}
                />
                <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} width={32} />
                <RechartsTooltip
                  formatter={(value) => [Number(value ?? 0).toLocaleString(), 'Orders']}
                  labelStyle={{ color: 'var(--color-ink-gray-8)', fontSize: 12 }}
                  itemStyle={chartTooltipItemStyle}
                  contentStyle={chartTooltipStyle}
                  cursor={false}
                />
                <Bar dataKey="count" name="Orders" fill={colors.neutral} radius={[8, 8, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
