import type { OrderCalendarEvent } from '@printsync/shared-types';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import { cn } from '../../../../shared/lib/cn';

interface DayWorkloadProps {
  /** The jobs the cell is drawing — already narrowed by the search. */
  events: OrderCalendarEvent[];
  /** Dims the figure in a leading or trailing cell, as the day number is dimmed. */
  muted?: boolean;
}

/**
 * Thousands grouping, built once for the whole module.
 *
 * A month grid renders this component forty-two times and a week seven, so
 * constructing a formatter per cell would be the most expensive thing on the
 * screen. `en-PH` is named rather than left to the machine, for the same reason
 * `formatDayTitle` builds its own strings: two staff laptops must not group a
 * number differently. The currency symbol is *not* part of it — that one comes
 * from the shop's own branding and is prefixed by hand.
 */
const GROUPED = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 0 });

/**
 * What a day actually holds: how many jobs, and what they are worth.
 *
 * ### Why this is not decoration
 *
 * A cell answered "which jobs" and nothing else, so "is Thursday overloaded?" —
 * the question a shop actually plans with — could only be answered by counting
 * chips by eye across six rows. The total is already in the payload
 * (`OrderCalendarEvent.amount`) and was read by the day dialog alone, so this
 * costs no request and no extra column: it is the same rows, added up.
 *
 * ### Why the count comes first
 *
 * Because the count is the workload. Four jobs is four set-ups on the press
 * whatever they cost, and a value alone would let a single expensive job look
 * busier than four cheap ones. The money is the second fact, not the first.
 *
 * ### Why the value is rounded, and the exact figure is in the tooltip
 *
 * A seven-column grid gives a day cell about a hundred pixels on a laptop, and
 * `₱12,399.50` does not fit in it. Rounding for the cell and carrying the exact
 * total on hover keeps the cell readable without ever overstating what is due —
 * and the day dialog still lists every job with its own two decimals, so the
 * precise figure is one click away as well.
 *
 * ### Why it counts the search matches, not the whole day
 *
 * The same rule the `+N more` link follows: a filter that narrows the chips but
 * not the arithmetic beside them would make the two disagree on one screen. What
 * is drawn is what is counted.
 *
 * It renders nothing at all on a day with no work, so an empty cell keeps exactly
 * the shape it had.
 */
export function DayWorkload({ events, muted = false }: DayWorkloadProps) {
  const { currencySymbol } = useBusinessBranding();

  if (events.length === 0) return null;

  const total = events.reduce((sum, event) => sum + event.amount, 0);
  const count = events.length;
  const rounded = `${currencySymbol}${GROUPED.format(total)}`;

  return (
    <span
      className={cn(
        'min-w-0 truncate text-2xs tabular-nums',
        muted ? 'text-ink-gray-4' : 'text-ink-gray-6',
      )}
      /*
       * The tooltip is where the exact figures live: the count in words, and the
       * total to the centavo that the cell had to round away.
       */
      title={`${count} ${count === 1 ? 'order' : 'orders'} · ${currencySymbol}${total.toFixed(2)}`}
    >
      {count} · {rounded}
    </span>
  );
}
