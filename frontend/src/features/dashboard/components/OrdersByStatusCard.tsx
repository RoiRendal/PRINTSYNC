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
import type { OrderStatusCount } from '../../orders/types';

/**
 * The Dashboard's status chart: how the board's orders are spread across the six
 * phases, one horizontal bar each.
 *
 * Horizontal bars, not a donut, and that is a deliberate retreat from the
 * benchmark: ERPNext's module dashboards do carry donuts, but a six-slice donut
 * needs six distinguishable hues, and this app's visual language spends colour
 * only where it carries meaning. Six greys cannot be told apart and six hues
 * would say nothing but "these are different slices" — which the axis labels
 * already say. A bar of known length beside a written name does the same job in
 * one neutral colour.
 *
 * The series is the summary's own zero-filled `byStatus`, so every phase appears
 * even at 0 — a phase that vanished from the axis would read as "no such phase"
 * rather than "no work in it".
 */
export function OrdersByStatusCard({ byStatus }: { byStatus: OrderStatusCount[] }) {
  const colors = getChartColors();
  const data = byStatus.map((entry) => ({ label: entry.status, count: entry.count }));
  const isQuiet = data.every((entry) => entry.count === 0);

  return (
    <Card padding="lg">
      <CardHeader>
        <CardTitle>Orders by status</CardTitle>
        <CardDescription>Every phase on the board, including empty ones.</CardDescription>
      </CardHeader>
      <CardContent>
        {isQuiet ? (
          <p className="text-xs text-ink-gray-6">No orders on the board yet.</p>
        ) : (
          <div className="h-[240px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} layout="vertical" margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(142,142,147,0.24)" strokeDasharray="4 4" horizontal={false} />
                <XAxis type="number" allowDecimals={false} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} />
                <YAxis type="category" dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: colors.axis }} width={104} />
                <RechartsTooltip
                  formatter={(value) => [Number(value ?? 0).toLocaleString(), 'Orders']}
                  labelStyle={{ color: 'var(--color-ink-gray-8)', fontSize: 12 }}
                  itemStyle={chartTooltipItemStyle}
                  contentStyle={chartTooltipStyle}
                  cursor={false}
                />
                <Bar dataKey="count" name="Orders" fill={colors.neutral} radius={[0, 8, 8, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
