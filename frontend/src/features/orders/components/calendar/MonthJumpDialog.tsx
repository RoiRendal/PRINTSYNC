import { useState } from 'react';
import { Button, Modal } from '../../../../shared/components/ui';
import { ChevronLeft, ChevronRight } from '../../../../shared/components/ui/icons';
import { cn } from '../../../../shared/lib/cn';
import { MONTH_NAMES } from '../../../../shared/lib/months';

interface MonthJumpDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** A day inside the month being drawn, so the picker opens on it. */
  cursor: Date;
  /** The 1st of the month that was picked, at local midnight. */
  onPick: (date: Date) => void;
}

/**
 * "Jump to a month" — the calendar's way to a period that is not one arrow away.
 *
 * ### Why this exists
 *
 * The grid pages one month (or one week) at a time, which is right for reading
 * forwards and useless for getting to a job promised in March: from October that
 * is five presses and a good memory, and the title said which month you were in
 * without offering any way out of it. The title is a button now, and this is what
 * it opens.
 *
 * ### Why a month and not a day
 *
 * The period on screen IS a month or a week, and the question being asked is
 * "which month?", so the picker answers exactly that in one click. A day picker
 * would be the wrong granularity here — and the calendar already has one where a
 * day is genuinely the answer: `DateField` inside the reschedule dialog.
 *
 * In the week layout the grid lands on the week containing the 1st, which the week
 * title then states outright ("Mar 1 – Mar 7, 2027"), so the landing is shown
 * rather than explained.
 *
 * ### Why a dialog rather than a popover on the title
 *
 * ERPNext hangs an air-datepicker off the title (`calendar.js:262-288`). This app
 * has no generic popover primitive — `DropdownMenu` owns the measured, portalled
 * placement but only for a list of options — and a hand-rolled one would need
 * outside-click, Escape, focus return, viewport clamping and a flip, which is the
 * exact set of things `Modal` already does correctly. A picker used once in a
 * while does not earn a second implementation of them, and placement would be
 * the hardest part to get right by hand, so that risk is not worth taking.
 *
 * ### Why the year is a stepper and not a second grid
 *
 * Twelve months fit on one screen; a year grid behind them would be a click to
 * reach the thing this dialog exists to shorten. `‹ 2027 ›` moves the year under
 * the same twelve buttons, so any month in any year is two clicks.
 *
 * Rendered only while open (the caller mounts it conditionally), so `year` starts
 * from the cursor on every open and cannot go stale between visits.
 */
export function MonthJumpDialog({ isOpen, onClose, cursor, onPick }: MonthJumpDialogProps) {
  const [year, setYear] = useState(() => cursor.getFullYear());

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Jump to a month" maxWidth="max-w-sm">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={() => setYear((current) => current - 1)}
            aria-label="Previous year"
            title="Previous year"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {/*
            The year is a label, not a control: the arrows either side of it are
            what move it, and a number that looked editable would invite typing a
            year into a place that cannot take one.
          */}
          <span className="text-sm font-medium tabular-nums text-ink-gray-8">{year}</span>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={() => setYear((current) => current + 1)}
            aria-label="Next year"
            title="Next year"
          >
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>

        <div className="grid grid-cols-3 gap-1">
          {MONTH_NAMES.map((name, index) => {
            const isCurrent = year === cursor.getFullYear() && index === cursor.getMonth();
            return (
              <Button
                key={name}
                type="button"
                variant="ghost"
                fullWidth
                onClick={() => onPick(new Date(year, index, 1))}
                /*
                 * The year is in the accessible name because the twelve buttons
                 * sit under a number a screen reader reads once, not per button —
                 * "March" alone would not say which March.
                 */
                aria-label={`${name} ${year}`}
                data-autofocus={isCurrent || undefined}
                /*
                 * Marked with an outline, never a fill: it must not resize the
                 * cell it sits in (the rule every calendar cell in this app
                 * follows), and the dialog's one filled action is none of these.
                 */
                aria-current={isCurrent ? 'true' : undefined}
                className={cn(
                  'justify-center',
                  isCurrent && 'outline outline-1 outline-ink-gray-7',
                )}
              >
                {name}
              </Button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
