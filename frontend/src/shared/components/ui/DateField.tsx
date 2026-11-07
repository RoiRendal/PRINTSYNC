import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/cn';
import { ChevronLeft, ChevronRight } from './icons';
import { useDialogPopupRoot } from './Modal';

/*
  A date field with PrintSync's own calendar, replacing the browser's
  `<input type="date">`.

  ### Why this exists

  ERPNext does not hand the calendar to the browser either — Frappe ships
  **air-datepicker** (their own fork, `git+https://github.com/frappe/air-datepicker`)
  and restyles it, because a native picker is unstyleable and renders differently
  in every browser. PrintSync is matched to ERPNext, so the same reasoning applies.

  This is hand-rolled rather than that library for one reason: air-datepicker is a
  vanilla-JS widget that builds and owns its own DOM, and the frontend has ZERO UI
  dependencies. Adopting it would mean mounting an imperative widget inside React
  and keeping two sources of truth for the same value.

  ### What is deliberately NOT here

  - **No range mode.** ERPNext has one (`ControlDateRange`), but PrintSync's only
    range is the Orders from/to filter, which keeps its two separate fields — the
    pair is cross-bound through `min`/`max` instead, so "to" can never land before
    "from". Adding a range mode no screen uses would be an abstraction with one
    caller, which is one too few.

  ### The title is the shortcut

  The month and the year in the panel's title are each their own button, so a
  date two years away is three clicks instead of twenty-four arrow presses —
  which is why ERPNext's picker makes them selectable too. The panel drills
  DOWN, `days → months → years`, and each level hands off to the one below it:
  picking a year shows that year's months rather than jumping straight back to
  the days grid, because after choosing a year you still have a month to choose.
  - **No date-format setting.** ERPNext renders dates in the user's configured
    format; PrintSync has no such setting and every column, filter and API payload
    already speaks `YYYY-MM-DD`. So the field reads and writes `YYYY-MM-DD` and
    the swap at every call site is mechanical.

  ### The value is still typed, not display-only

  ERPNext's date control is a text field that happens to open a calendar, and so
  is this one. Staff who know the date type it; staff who do not click. Going
  display-only would take away the faster path for no gain, and an invalid typed
  value is simply not committed — see `onInputChange`.
*/

/** Gap between the field's bottom edge and the panel. */
const PANEL_GAP = 4;

/** Keep the panel this far from the viewport edge vertically when clamped. */
const VIEWPORT_INSET = 8;

/** Preserve a small horizontal margin while allowing 44px phone calendar cells. */
const HORIZONTAL_VIEWPORT_INSET = 4;

/**
 * Rows are FIXED at six so the panel is the same height in every month. A grid
 * sized to the month jumps between 5 and 6 rows as you page through the year,
 * which moves everything under it.
 */
const WEEKS_SHOWN = 6;

/**
 * Years shown per page of the year grid. Twelve in three columns is four rows,
 * which is the same shape as the month grid — so moving between those two views
 * does not resize the panel.
 */
const YEARS_SHOWN = 12;

/** Sunday-first, matching the app's `en` locale. */
const WEEKDAY_INITIALS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const pad = (n: number) => String(n).padStart(2, '0');

const toISO = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/**
 * Parse `YYYY-MM-DD` into a LOCAL midnight date.
 *
 * `new Date('2026-10-06')` parses as UTC midnight, which renders as the 5th in
 * any negative-offset zone — the classic off-by-one-day bug. Splitting the
 * string and using the numeric constructor keeps the date the user typed.
 *
 * Returns null for anything malformed AND for real-looking overflows such as
 * `2026-02-31`, which the Date constructor would silently roll into March.
 */
function parseISO(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);

  const isRealDate =
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;

  return isRealDate ? date : null;
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** The 42 cells of a Sunday-first grid covering the given month. */
function buildGrid(year: number, month: number): Date[] {
  const firstOfMonth = new Date(year, month, 1);
  const gridStart = new Date(year, month, 1 - firstOfMonth.getDay());

  return Array.from(
    { length: WEEKS_SHOWN * 7 },
    (_, index) =>
      new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + index),
  );
}

/** Move `date` inside the allowed window; dates outside it can never be reached. */
function clampToRange(date: Date, minDate: Date | null, maxDate: Date | null): Date {
  if (minDate && date < minDate) return minDate;
  if (maxDate && date > maxDate) return maxDate;
  return date;
}

/**
 * The panel drills down: days → months → years. A far-off date is three clicks
 * rather than a year's worth of arrow presses, which is the whole point of
 * making the title selectable. Each level hands off to the one below it, so
 * picking a year lands on its months rather than jumping straight back to days.
 */
type CalendarView = 'days' | 'months' | 'years';

export interface DateFieldProps {
  /** `YYYY-MM-DD`, or `''` for no date. The wire format the API already expects. */
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Earliest selectable date, `YYYY-MM-DD`. */
  min?: string;
  /** Latest selectable date, `YYYY-MM-DD`. */
  max?: string;
  disabled?: boolean;
  id?: string;
  /** Names the field for a screen reader; required wherever there is no visible label. */
  ariaLabel?: string;
  className?: string;
}

export function DateField({
  value,
  onChange,
  placeholder = 'YYYY-MM-DD',
  min,
  max,
  disabled = false,
  id,
  ariaLabel,
  className,
}: DateFieldProps) {
  const [isOpen, setIsOpen] = useState(false);
  /**
   * The day the panel is centred on — which month is shown, and which cell owns
   * focus when the grid has it. Separate from `value` because the user can page
   * to another month without having picked anything.
   */
  const [cursor, setCursor] = useState<Date>(() => startOfDay(new Date()));
  /** Whether DOM focus is in the grid rather than in the text field. */
  const [isGridFocused, setIsGridFocused] = useState(false);
  const [view, setView] = useState<CalendarView>('days');
  const [placement, setPlacement] = useState<{ top: number; left: number } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dialogPopupRoot = useDialogPopupRoot();

  const today = useMemo(() => startOfDay(new Date()), []);
  const minDate = useMemo(() => (min ? parseISO(min) : null), [min]);
  const maxDate = useMemo(() => (max ? parseISO(max) : null), [max]);
  const grid = useMemo(() => buildGrid(cursor.getFullYear(), cursor.getMonth()), [cursor]);

  /*
    Returned as a strict boolean, not `Date && comparison`. `minDate && day < minDate`
    is `null | boolean`, and `null` is not a legal `disabled` — TypeScript rejects
    it at the day button even though the runtime would have read it as falsey.
  */
  const isMonthDisabled = useCallback(
    (year: number, month: number): boolean => {
      // A month is out of reach only when its WHOLE span is, not when part of
      // it is — a partly-allowed month still has selectable days inside it.
      const monthEnd = new Date(year, month + 1, 0);
      const monthStart = new Date(year, month, 1);
      return (minDate !== null && monthEnd < minDate) || (maxDate !== null && monthStart > maxDate);
    },
    [minDate, maxDate],
  );

  const isYearDisabled = useCallback(
    (year: number): boolean =>
      (minDate !== null && new Date(year, 11, 31) < minDate) ||
      (maxDate !== null && new Date(year, 0, 1) > maxDate),
    [minDate, maxDate],
  );

  const isDayDisabled = useCallback(
    (day: Date): boolean => (minDate !== null && day < minDate) || (maxDate !== null && day > maxDate),
    [minDate, maxDate],
  );

  const close = useCallback((returnFocus: boolean) => {
    setIsOpen(false);
    setIsGridFocused(false);
    setPlacement(null);
    // Without this, focus is left on a node that has just unmounted and the
    // browser drops it to the top of the document — so the next Tab starts from
    // the sidebar instead of from where the user was working.
    if (returnFocus) inputRef.current?.focus();
  }, []);

  const open = useCallback(() => {
    setCursor(clampToRange(parseISO(value) ?? today, minDate, maxDate));
    // Always opens on the days grid, even if it was last closed from the years
    // grid — a panel that reopens where it was left is a panel that surprises.
    setView('days');
    setIsOpen(true);
  }, [value, today, minDate, maxDate]);

  const commit = useCallback(
    (date: Date) => {
      onChange(toISO(date));
      close(true);
    },
    [onChange, close],
  );

  /** Follow the panel to whatever the user types, so it never shows a stale month. */
  useEffect(() => {
    if (!isOpen) return;
    const parsed = parseISO(value);
    if (!parsed) return;
    setCursor((current) =>
      toISO(current) === toISO(parsed) ? current : clampToRange(parsed, minDate, maxDate),
    );
  }, [isOpen, value, minDate, maxDate]);

  /*
   * Position is measured, not guessed — same approach `DropdownMenu` uses, for
   * the same reason: the panel is portalled out of the card that clips it and
   * anchored to the field's rect instead. `useLayoutEffect` moves it before
   * paint, so `placement === null` renders it invisible rather than at 0,0.
   */
  useLayoutEffect(() => {
    if (!isOpen) return;

    const place = () => {
      const field = inputRef.current;
      const panel = panelRef.current;
      if (!field || !panel) return;

      const rect = field.getBoundingClientRect();
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;
      const viewport = window.visualViewport;
      const topInset = (viewport?.offsetTop ?? 0) + VIEWPORT_INSET;
      const bottomInset = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - VIEWPORT_INSET;

      let left = rect.left;
      if (left + width > window.innerWidth - HORIZONTAL_VIEWPORT_INSET) {
        left = window.innerWidth - width - HORIZONTAL_VIEWPORT_INSET;
      }
      if (left < HORIZONTAL_VIEWPORT_INSET) left = HORIZONTAL_VIEWPORT_INSET;

      // Flip above the field when a full-height panel will not fit below it.
      let top = rect.bottom + PANEL_GAP;
      if (top + height > bottomInset) {
        top = Math.max(topInset, Math.min(rect.top - height - PANEL_GAP, bottomInset - height));
      }

      setPlacement({ top, left });
    };

    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
    };
    // `view` is a dependency because the panel changes height between the days
    // grid and the shorter month/year grids, so it has to be re-placed or it
    // overhangs the bottom of the screen it was measured against.
  }, [isOpen, view, dialogPopupRoot]);

  /** Keep focus inside the active calendar view when it changes or moves. */
  useEffect(() => {
    if (!isOpen) return;
    if (view === 'days') {
      if (!isGridFocused) return;
      panelRef.current
        ?.querySelector<HTMLButtonElement>(`[data-day="${toISO(cursor)}"]`)
        ?.focus();
      return;
    }
    panelRef.current
      ?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
      ?.focus();
  }, [isOpen, isGridFocused, view, cursor]);

  // Click outside, and Escape from anywhere.
  useEffect(() => {
    if (!isOpen) return;

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || inputRef.current?.contains(target)) return;
      close(false);
    };

    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [isOpen, close]);

  const shiftCursor = (days: number) => {
    const next = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + days);
    setCursor(clampToRange(next, minDate, maxDate));
    setIsGridFocused(true);
  };

  const shiftMonth = (months: number) => {
    const next = new Date(cursor.getFullYear(), cursor.getMonth() + months, 1);
    const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    const day = Math.min(cursor.getDate(), lastDay);
    setCursor(clampToRange(new Date(next.getFullYear(), next.getMonth(), day), minDate, maxDate));
    setIsGridFocused(true);
  };

  /** Same day-of-month in another year, with 31 Feb-style overflow pinned back. */
  const shiftYear = (years: number) => {
    const year = cursor.getFullYear() + years;
    const lastDay = new Date(year, cursor.getMonth() + 1, 0).getDate();
    const day = Math.min(cursor.getDate(), lastDay);
    setCursor(clampToRange(new Date(year, cursor.getMonth(), day), minDate, maxDate));
  };

  const pickMonth = (month: number) => {
    const lastDay = new Date(cursor.getFullYear(), month + 1, 0).getDate();
    const day = Math.min(cursor.getDate(), lastDay);
    setCursor(clampToRange(new Date(cursor.getFullYear(), month, day), minDate, maxDate));
    setIsGridFocused(true);
    setView('days');
  };

  const pickYear = (year: number) => {
    const lastDay = new Date(year, cursor.getMonth() + 1, 0).getDate();
    const day = Math.min(cursor.getDate(), lastDay);
    setCursor(clampToRange(new Date(year, cursor.getMonth(), day), minDate, maxDate));
    setView('months');
  };

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    /*
      Closing keys work from every view; the grid-navigation keys only mean
      something while the DAYS grid is the thing on screen. Left unguarded they
      would silently move `cursor` while the user is looking at a list of years.
    */
    if (event.key === 'Escape') {
      // Stop here or the enclosing Modal hears the same key and closes too.
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      close(false);
      return;
    }
    if (view !== 'days') return;

    switch (event.key) {
      case 'ArrowLeft':
        event.preventDefault();
        shiftCursor(-1);
        break;
      case 'ArrowRight':
        event.preventDefault();
        shiftCursor(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        shiftCursor(-7);
        break;
      case 'ArrowDown':
        event.preventDefault();
        shiftCursor(7);
        break;
      case 'PageUp':
        event.preventDefault();
        shiftMonth(-1);
        break;
      case 'PageDown':
        event.preventDefault();
        shiftMonth(1);
        break;
      case 'Home':
        event.preventDefault();
        shiftCursor(-cursor.getDay());
        break;
      case 'End':
        event.preventDefault();
        shiftCursor(6 - cursor.getDay());
        break;
      default:
        break;
    }
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      // Opens the panel and hands focus to the grid — what a native select does.
      event.preventDefault();
      if (disabled) return;
      if (!isOpen) open();
      setIsGridFocused(true);
    } else if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab' && isOpen) {
      close(false);
    }
  };

  const todayIsSelectable = !isDayDisabled(today);
  const monthLabel = `${MONTH_NAMES[cursor.getMonth()]} ${cursor.getFullYear()}`;

  /*
    The year page is centred on the cursor rather than snapped to a round block:
    `cursorYear - 4` puts the year you are on in the top third, so you can see
    where you came from as well as where you are going.
  */
  const yearRangeStart = cursor.getFullYear() - 4;
  const years = Array.from({ length: YEARS_SHOWN }, (_, index) => yearRangeStart + index);
  const yearRangeLabel = `${years[0]} – ${years[years.length - 1]}`;

  const navStepLabel =
    view === 'days' ? 'month' : view === 'months' ? 'year' : 'page of years';
  const onNavStep = (direction: -1 | 1) => {
    if (view === 'days') shiftMonth(direction);
    else shiftYear(view === 'months' ? direction : direction * YEARS_SHOWN);
  };

  const navButtonClass =
    'flex h-6 w-6 max-sm:h-11 max-sm:w-11 items-center justify-center rounded-[var(--radius-button)] text-ink-gray-6 hover:bg-[var(--color-surface-gray-2)] hover:text-ink-gray-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)]';
  const titleButtonClass =
    'h-7 max-sm:h-11 rounded-[var(--radius-button)] px-1.5 py-0.5 text-sm font-medium text-ink-gray-8 hover:bg-[var(--color-surface-gray-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)]';

  /* Shared by the month and year grids: a 3-wide tile that fills its cell. */
  const tileClass = (isSelected: boolean, isDisabled: boolean) =>
    cn(
      'h-9 max-sm:h-11 w-full rounded-[var(--radius-button)] text-center text-sm',
      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)]',
      isSelected
        ? 'bg-[var(--color-surface-gray-3)] font-medium text-ink-gray-8'
        : 'text-ink-gray-6 hover:bg-[var(--color-surface-gray-2)] hover:text-ink-gray-8',
      isDisabled &&
        'cursor-not-allowed opacity-40 hover:bg-transparent dark:hover:bg-transparent',
    );

  return (
    <>
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        disabled={disabled}
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className={cn(
          /*
            The field itself is unchanged: it is `Input`'s box — a filled control
            at h-7 with 8px side padding and a focus ring drawn from
            `--app-border-control`. Only the native calendar it used to summon is
            gone.
          */
          'w-full rounded-[var(--radius-button)] !border-transparent bg-[var(--color-surface-gray-2)] px-2 text-sm text-ink-gray-8 placeholder:text-[var(--color-ink-gray-6)] transition-shadow duration-fast focus:!border-transparent focus:outline-none focus:!ring-2 focus:!ring-[var(--color-outline-gray-5)] dark:placeholder:text-zinc-500',
          'h-7 max-sm:h-11 cursor-pointer disabled:cursor-not-allowed',
          className,
        )}
        onClick={() => {
          if (!disabled && !isOpen) open();
        }}
        onFocus={() => {
          if (!disabled && !isOpen) open();
        }}
        onKeyDown={onInputKeyDown}
        onChange={(event) => {
          const typed = event.target.value;
          // Only whole, real dates are committed. A half-typed `2026-1` is kept
          // in the field so the user can finish it, but never reaches onChange —
          // an unparseable string is not a date and must not become one.
          if (typed === '') {
            onChange('');
            return;
          }
          const parsed = parseISO(typed);
          if (parsed && !isDayDisabled(parsed)) onChange(toISO(parsed));
        }}
      />

      {createPortal(
        isOpen ? (
          <div
            ref={panelRef}
            role="dialog"
            aria-label={ariaLabel ? `${ariaLabel} calendar` : 'Calendar'}
            onKeyDown={onGridKeyDown}
            className="app-date-picker animate-menu-in fixed z-[9999] w-[248px] max-w-[calc(100vw-1rem)] max-sm:w-[312px] max-sm:max-w-[calc(100vw-0.5rem)] overflow-y-auto rounded-[var(--radius-card)] border border-[var(--color-outline-gray-1)] bg-[var(--color-surface-elevation-1)] p-1 max-sm:p-0 shadow-elevation-2xl"
            style={{
              top: placement ? `${placement.top}px` : 0,
              left: placement ? `${placement.left}px` : 0,
              visibility: placement ? 'visible' : 'hidden',
            }}
          >
            <div className="flex items-center justify-between border-b border-[var(--color-outline-gray-1)] px-1 pb-1">
              <button
                type="button"
                aria-label={`Previous ${navStepLabel}`}
                onClick={() => onNavStep(-1)}
                className={navButtonClass}
              >
                <ChevronLeft className="h-3 w-3" aria-hidden="true" />
              </button>

              {/*
                The title is the shortcut. Each half is its own button, so the
                month and the year are reachable in one click each rather than
                by holding an arrow down — ERPNext's picker does the same.
              */}
              {view === 'days' && (
                <span className="flex items-center">
                  <button
                    type="button"
                    aria-label="Choose month"
                    onClick={() => setView('months')}
                    className={titleButtonClass}
                  >
                    {MONTH_NAMES[cursor.getMonth()]}
                  </button>
                  <button
                    type="button"
                    aria-label="Choose year"
                    onClick={() => setView('years')}
                    className={titleButtonClass}
                  >
                    {cursor.getFullYear()}
                  </button>
                </span>
              )}
              {view === 'months' && (
                <button
                  type="button"
                  aria-label="Choose year"
                  onClick={() => setView('years')}
                  className={titleButtonClass}
                >
                  {cursor.getFullYear()}
                </button>
              )}
              {view === 'years' && (
                <span className="px-1.5 text-sm font-medium text-ink-gray-8">
                  {yearRangeLabel}
                </span>
              )}

              <button
                type="button"
                aria-label={`Next ${navStepLabel}`}
                onClick={() => onNavStep(1)}
                className={navButtonClass}
              >
                <ChevronRight className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>

            {view === 'days' && (
              <div role="grid" aria-label={monthLabel} className="px-1 py-1 max-sm:px-0">
                <div role="row" className="grid grid-cols-7">
                  {WEEKDAY_INITIALS.map((initial, index) => (
                    <span
                      key={`${initial}-${index}`}
                      role="columnheader"
                      aria-label={[
                        'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
                      ][index]}
                      className="py-0.5 text-center text-2xs text-ink-gray-6"
                    >
                      {initial}
                    </span>
                  ))}
                </div>

                {Array.from({ length: WEEKS_SHOWN }, (_, week) => (
                  <div role="row" key={week} className="grid grid-cols-7">
                    {grid.slice(week * 7, week * 7 + 7).map((day) => {
                      const iso = toISO(day);
                      const isOtherMonth = day.getMonth() !== cursor.getMonth();
                      const isSelected = iso === value;
                      const isToday = iso === toISO(today);
                      const isDisabled = isDayDisabled(day);

                      return (
                        <button
                          key={iso}
                          type="button"
                          role="gridcell"
                          data-day={iso}
                          disabled={isDisabled}
                          aria-selected={isSelected}
                          aria-current={isToday ? 'date' : undefined}
                          aria-label={iso}
                          onClick={() => commit(day)}
                          className={cn(
                            'h-7 max-sm:h-11 rounded-[var(--radius-button)] text-center text-sm tabular-nums',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)]',
                            /*
                              Today is marked with an OUTLINE, not a border: an
                              outline is drawn outside the box, so a border would
                              make today's cell 2px larger and shift its whole row.
                            */
                            isToday && 'outline outline-1 outline-offset-[-1px] outline-[var(--color-outline-gray-2)]',
                            // Selected is one grey step — the app's rule for a
                            // chosen state (R23), never the accent.
                            isSelected
                              ? 'bg-[var(--color-surface-gray-3)] font-medium text-ink-gray-8'
                              : 'text-ink-gray-6 hover:bg-[var(--color-surface-gray-2)] hover:text-ink-gray-8',
                            isOtherMonth && !isSelected && 'opacity-60',
                            isDisabled &&
                              'cursor-not-allowed text-[var(--color-ink-gray-6)] opacity-40 hover:bg-transparent',
                          )}
                        >
                          {day.getDate()}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}

            {view === 'months' && (
              <div role="grid" aria-label={`${cursor.getFullYear()}`} className="grid grid-cols-3 p-1">
                {MONTH_NAMES.map((name, index) => (
                  <button
                    key={name}
                    type="button"
                    role="gridcell"
                    disabled={isMonthDisabled(cursor.getFullYear(), index)}
                    aria-selected={index === cursor.getMonth()}
                    // The cell shows "Jan"; the accessible name is the full
                    // month, because three letters are a visual shorthand and a
                    // screen reader should not read an abbreviation aloud.
                    aria-label={name}
                    onClick={() => pickMonth(index)}
                    className={tileClass(index === cursor.getMonth(), isMonthDisabled(cursor.getFullYear(), index))}
                  >
                    {name.slice(0, 3)}
                  </button>
                ))}
              </div>
            )}

            {view === 'years' && (
              <div role="grid" aria-label={yearRangeLabel} className="grid grid-cols-3 p-1">
                {years.map((year) => (
                  <button
                    key={year}
                    type="button"
                    role="gridcell"
                    disabled={isYearDisabled(year)}
                    aria-selected={year === cursor.getFullYear()}
                    aria-label={String(year)}
                    onClick={() => pickYear(year)}
                    className={tileClass(year === cursor.getFullYear(), isYearDisabled(year))}
                  >
                    {year}
                  </button>
                ))}
              </div>
            )}

            <div className="border-t border-[var(--color-outline-gray-1)] px-1 pt-1">
              <button
                type="button"
                disabled={!todayIsSelectable}
                onClick={() => commit(today)}
                className="h-7 max-sm:h-11 w-full rounded-[var(--radius-button)] px-2 py-1 text-left text-2xs text-ink-gray-8 hover:bg-[var(--color-surface-gray-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
              >
                Today
              </button>
            </div>
          </div>
        ) : null,
        dialogPopupRoot ?? document.body,
      )}
    </>
  );
}
