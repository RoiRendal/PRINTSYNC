import type { OrderCalendarEvent } from '@printsync/shared-types';

/**
 * What a grid needs to accept a dropped job.
 *
 * One shape for both grids, because the month and the week are the same
 * interaction at two zoom levels — and a second definition is how the week ends
 * up dropping a job one day off.
 */
export interface CalendarDragProps {
  /** The job currently under the pointer, so its chip can read as "picked up". */
  draggingId: string | null;
  onDragStart: (event: OrderCalendarEvent) => void;
  onDragEnd: () => void;
  /**
   * A job was dropped on `dayKey` — the calendar asks before writing.
   *
   * `orderId` is read back off the drop itself rather than from `draggingId`, so
   * the drop does not depend on the chip's state having re-rendered between the
   * two events. `null` when the drag carried nothing this app put there.
   */
  onDropDay: (dayKey: string, orderId: string | null) => void;
}
