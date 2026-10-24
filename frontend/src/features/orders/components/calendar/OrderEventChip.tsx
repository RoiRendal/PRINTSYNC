import type { OrderCalendarEvent } from '@printsync/shared-types';
import { formatDayTitle, parseDateKey } from '../../../../shared/lib/calendar';
import { cn } from '../../../../shared/lib/cn';
import { formatOrderRef } from '../../../../shared/lib/orderRef';
import { canReschedule } from '../../utils/orderEditability';
import { phaseChipClass } from '../../utils/phaseTone';

/**
 * Is this job late?
 *
 * The same predicate the Orders table paints its Due Date column red with — a
 * promise date in the past on a job that has not finished — so the calendar and
 * the table cannot disagree about which work is overdue.
 */
export function isOverdue(event: OrderCalendarEvent, todayKey: string): boolean {
  if (!event.dueDate) return false;
  if (event.status === 'Completed' || event.status === 'Delivered') return false;
  return event.dueDate < todayKey;
}

/**
 * What a chip needs in order to be carried, and to be moved from the keyboard.
 *
 * Named and exported because a chip is no longer only drawn in a grid cell: the
 * undated rail draws the same chip, and it needs exactly these four things and
 * none of a grid's drop-target wiring. One shape, two places, so the rail cannot
 * offer a drag the grid does not.
 */
export interface ChipDragProps {
  isDragging: boolean;
  onDragStart: (event: OrderCalendarEvent) => void;
  onDragEnd: () => void;
  onMoveRequest: (event: OrderCalendarEvent) => void;
}

interface OrderEventChipProps {
  event: OrderCalendarEvent;
  /** Today, as `YYYY-MM-DD`, so the tone is decided once per render pass. */
  todayKey: string;
  onOpen: (event: OrderCalendarEvent) => void;
  /**
   * Present only when the grid can be rescheduled.
   *
   * A calendar plotted by ORDER date has no drag: dropping a job on a day would
   * claim it was taken that day, and the only field a drop can honestly change is
   * the promise date. So the affordance is absent rather than present-and-wrong.
   */
  drag?: ChipDragProps;
}

/**
 * One job on the grid.
 *
 * ### What it says
 *
 * The customer's name, truncated — the same field ERPNext puts on its Sales Order
 * calendar, and the only one that fits a cell. The rest (reference, phase, due
 * date) rides the tooltip, because a chip that tried to say four things would say
 * none of them at 12px.
 *
 * ### Two colour channels, and they do not overlap
 *
 * **The fill is the phase.** Six phases, six distinct families, mapped in
 * `features/orders/utils/phaseTone.ts` — the manager retracted the old
 * "a phase carries no colour" rule on 2026-10-24 and asked for every phase to be
 * told apart at a glance, which a word at 12px cannot do across three chips in a
 * cell.
 *
 * **The 2px bar is lateness.** Red, and only ever red. It is drawn *in addition*
 * to the phase fill rather than instead of it, so a late job still reads as the
 * phase it is in — "late, and still on the press" is the combination the shop
 * actually needs to see.
 *
 * That split is deliberate: a phase painted red would collide with the app's one
 * lateness signal, and a red chip that meant "Designing" would make the overdue
 * bar meaningless. No phase in the table is red, for exactly this reason.
 *
 * Colour is never the only carrier. The phase is in the tooltip, in the accessible
 * name, in the day dialog, in the legend under the grid, and as a word in the
 * table — so a reader who cannot separate the hues loses speed, not information.
 *
 * The whole chip is a `<button>`: clicking it opens the job, exactly as clicking
 * its row does in the table.
 */
export function OrderEventChip({ event, todayKey, onOpen, drag }: OrderEventChipProps) {
  const overdue = isOverdue(event, todayKey);
  /*
   * The tooltip is the last place the wire format leaked to a person: a chip said
   * "due 2026-10-28", which is a key, not a date anyone reads back to a customer.
   *
   * It goes through the same formatter the confirm dialog uses, so the tooltip and
   * the question it leads to name the same day in the same words — and the weekday
   * is the part a promise is actually made in ("Thursday"), which the raw key
   * threw away. A malformed key is dropped rather than printed.
   */
  const dueLabel = event.dueDate ? parseDateKey(event.dueDate) : null;
  /*
   * Both halves have to agree before the chip can be carried: the grid must be
   * reschedulable at all (`drag` exists) AND the job must still be open. A
   * finished job's promise has already been kept, and the server would accept the
   * write anyway — see `canReschedule`.
   *
   * Narrowed into one value rather than kept as a boolean, so every handler below
   * reads the same narrowed object and none of them needs a non-null assertion.
   */
  const movableDrag = drag !== undefined && canReschedule(event) ? drag : undefined;

  return (
    <button
      type="button"
      onClick={() => onOpen(event)}
      /*
       * `draggable` only when the chip can actually move. A completed drag does
       * not fire `click` in the browsers this app targets, so the same element can
       * be both a button that opens the job and a chip that can be carried — no
       * "ignore the next click" flag is needed, and adding one would be a timer to
       * get wrong in tests.
       */
      draggable={movableDrag !== undefined}
      onDragStart={
        movableDrag
          ? (dragged) => {
              // The id travels on the drag itself so the cell needs no shared
              // state to know what was dropped — and so a drop from another
              // window carries nothing usable.
              dragged.dataTransfer?.setData('text/plain', event.id);
              if (dragged.dataTransfer) dragged.dataTransfer.effectAllowed = 'move';
              movableDrag.onDragStart(event);            }
          : undefined
      }
      onDragEnd={movableDrag ? movableDrag.onDragEnd : undefined}
      /*
       * `M` for "move" — the keyboard's way into the same dialog. Deliberately not
       * a per-day shortcut: `Alt+←` collides with the browser's history keys, and
       * moving one day at a time is not how a job gets pushed back a week.
       */
      onKeyDown={
        movableDrag
          ? (pressed) => {
              const isPlainKey = !pressed.metaKey && !pressed.ctrlKey && !pressed.altKey;
              if (isPlainKey && pressed.key.toLowerCase() === 'm') {
                pressed.preventDefault();
                movableDrag.onMoveRequest(event);
              }
            }
          : undefined
      }
      aria-keyshortcuts={movableDrag ? 'm' : undefined}
      /*
       * The phase goes in the accessible name because it now rides the fill: a
       * screen reader cannot see a tint, and "Acme Print Co" alone would tell a
       * non-sighted reader less than the grid tells everyone else. The visible
       * text leads, so the label still starts with what is on screen.
       */
      aria-label={`${event.customer}, ${event.status}${overdue ? ', overdue' : ''}`}
      title={`${formatOrderRef(event.id)} · ${event.customer} · ${event.status}${
        overdue ? ' · overdue' : ''
      }${dueLabel ? ` · due ${formatDayTitle(dueLabel)}` : ''}${movableDrag ? ' · press M to move' : ''}`}
      className={cn(
        'flex w-full min-w-0 items-center gap-1 rounded-[var(--radius-button)] px-1 py-0.5 text-left text-xs leading-4',
        // Fill, ink and hover all come from the phase, so a chip cannot show one
        // phase's colour and another phase's hover.
        phaseChipClass(event.status),
        movableDrag !== undefined && 'cursor-grab',
        drag?.isDragging && 'opacity-50',
      )}
    >
      {overdue && (
        <span aria-hidden="true" className="h-3 w-0.5 shrink-0 rounded-full bg-ink-red-8" />
      )}
      <span className="min-w-0 truncate">{event.customer}</span>
    </button>
  );
}
