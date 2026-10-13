import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/cn';
import { Button } from './Button';
import { ChevronDown } from './icons';
import { SearchInput } from './SearchInput';

export interface MultiSelectOption {
  value: string;
  label: string;
}

export interface MultiSelectMenuProps {
  /** The chosen values — controlled, like `DropdownMenu`: the caller owns them. */
  values: string[];
  options: readonly MultiSelectOption[];
  onChange: (next: string[]) => void;
  /**
   * Names the control for a screen reader — what is being chosen, not what is
   * chosen. The trigger's visible text is the current pick, which on its own
   * tells a screen reader user nothing about what the control does.
   */
  ariaLabel: string;
  /** When set, no more than this many rows may be ticked; the rest disable. */
  max?: number;
  /** Trigger text when nothing is ticked. */
  placeholder?: string;
  /**
   * Trigger text from two ticks up — the caller's vocabulary, because
   * "products" is a fact about the caller's list, not about this control.
   */
  countLabel?: (count: number) => string;
  /** Placeholder for the panel's search field. */
  searchPlaceholder?: string;
  className?: string;
}

/** Gap between the trigger's bottom edge and the panel. */
const PANEL_GAP = 4;

/** Keep the panel this far from the viewport edge when clamped. */
const VIEWPORT_INSET = 8;

/**
 * How far the panel may sit from the bottom of the screen before it flips
 * above the trigger. The panel is a search field over a scrolling list, so it
 * is a fixed cap on the whole panel, not on the list.
 */
const PANEL_MAX_HEIGHT = 320;

function defaultCountLabel(count: number): string {
  return `${count} selected`;
}

/**
 * A multi-choice picker: a trigger showing the current pick, and a floating
 * panel of checkable rows with a search field over them.
 *
 * ### Why it exists
 *
 * The product-trend panel plots one line per selected product, so its picker
 * has to choose MANY rows at once — which `DropdownMenu` (single-choice,
 * `menuitemradio`) deliberately is not. Nothing in the app could tick several
 * rows in one floating panel; this is that control, built on the same bones.
 *
 * ### The bones it shares with `DropdownMenu`
 *
 * Portalled to `document.body` (the card header clips its overflow), fixed and
 * measured with `useLayoutEffect` (never painted unplaced — `visibility:
 * hidden` until placed), own fill, `z-[9999]`, the token entrance
 * `animate-menu-in`, Escape and outside-click to close, focus back on the
 * trigger. Where the two differ it is because multiple choices change the
 * behaviour: toggling a row does NOT close the panel (you are building a set,
 * not making one pick), and the panel opens with focus in its search field
 * rather than on the first row.
 *
 * ### The row box is DRAWN, and why it is not the `Checkbox`
 *
 * A native `<input>` cannot sit inside a `<button>`, and the row IS the
 * control. So the box here is a presentational mirror of `.app-checkbox` in
 * `index.css` — same geometry (14px, 4px radius), same edge token
 * (`outline-gray-5`), same set state (gray-10 fill, white tick). If that rule
 * ever changes, it changes in both places; the comment is the seam.
 */
export function MultiSelectMenu({
  values,
  options,
  onChange,
  ariaLabel,
  max,
  placeholder = 'Select…',
  countLabel = defaultCountLabel,
  searchPlaceholder = 'Search...',
  className,
}: MultiSelectMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [placement, setPlacement] = useState<{ top: number; left: number } | null>(null);
  const [term, setTerm] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const atCap = max !== undefined && values.length >= max;

  const visibleOptions = useMemo(() => {
    const needle = term.trim().toLowerCase();
    if (needle === '') return options;
    return options.filter((option) => option.label.toLowerCase().includes(needle));
  }, [options, term]);

  /** The trigger's text: nothing, exactly one (its name), or a count. */
  const triggerLabel = (() => {
    if (values.length === 0) return placeholder;
    if (values.length === 1) {
      const only = options.find((option) => option.value === values[0]);
      return only?.label ?? values[0];
    }
    return countLabel(values.length);
  })();

  const close = useCallback((returnFocus: boolean) => {
    setIsOpen(false);
    setPlacement(null);
    // A fresh open starts with an empty search: the field is a lookup, and a
    // stale term silently filtering the next open's list is a surprise.
    setTerm('');
    // Focus back to the trigger, or the browser drops it to the top of the
    // document when the panel unmounts and the next Tab starts from the
    // sidebar — the same reason `DropdownMenu` does this.
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  /** Toggle one value. The panel deliberately stays open — a set is being built. */
  const toggle = (value: string) => {
    const next = values.includes(value)
      ? values.filter((candidate) => candidate !== value)
      : [...values, value];
    onChange(next);
  };

  /*
   * Position is measured, not guessed — the panel's size depends on its
   * content, so it is laid out first and then moved. `useLayoutEffect` runs
   * before paint, so the move happens before the user can see the unplaced
   * panel. Capture phase for scroll: the panel is `fixed`, and a scroll inside
   * any ancestor moves the trigger without moving it.
   */
  useLayoutEffect(() => {
    if (!isOpen) return;

    const place = () => {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;

      const rect = trigger.getBoundingClientRect();
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;

      let left = rect.left;
      if (left + width > window.innerWidth - VIEWPORT_INSET) {
        left = window.innerWidth - width - VIEWPORT_INSET;
      }
      if (left < VIEWPORT_INSET) left = VIEWPORT_INSET;

      let top = rect.bottom + PANEL_GAP;
      if (top + height > window.innerHeight - VIEWPORT_INSET) {
        top = Math.max(VIEWPORT_INSET, rect.top - height - PANEL_GAP);
      }

      setPlacement({ top, left });
    };

    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [isOpen]);

  /**
   * Focus the search field once per opening — and only once the panel is
   * actually placed. A `visibility: hidden` element silently cannot take
   * focus, so the call has to wait for `placement`; and `placement` also
   * changes on scroll and resize, which must not re-steal focus.
   *
   * The search field rather than the first row (where `DropdownMenu` focuses)
   * because this panel is a lookup: the common reason to open it is to type.
   */
  const hasFocusedOnOpen = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      hasFocusedOnOpen.current = false;
      return;
    }
    if (!placement || hasFocusedOnOpen.current) return;
    hasFocusedOnOpen.current = true;
    searchRef.current?.focus();
  }, [isOpen, placement]);

  // Click outside, and Escape from anywhere.
  useEffect(() => {
    if (!isOpen) return;

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close(true);
      }
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, close]);

  const focusRow = (index: number) => {
    if (visibleOptions.length === 0) return;
    const next = ((index % visibleOptions.length) + visibleOptions.length) % visibleOptions.length;
    itemRefs.current[next]?.focus();
  };

  /*
   * Arrows walk the rows. From the search field the active element is not a
   * row, so the lookup misses and ArrowDown lands on the first row — which is
   * the reading of "down" from a field above a list.
   */
  const onPanelKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = itemRefs.current.findIndex((item) => item === document.activeElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusRow(index + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusRow(index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusRow(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusRow(visibleOptions.length - 1);
    }
  };

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        variant="secondary"
        /*
          The trigger's type is the SEARCH BOX's type, not the toolbar's —
          the same match `DropdownMenu` makes: `text-sm`, normal weight, with
          only the geometry staying toolbar-sized (`h-7`, `px-2`).
        */
        className={cn('h-7 shrink-0 gap-1 px-2 text-sm font-normal', className)}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => (isOpen ? close(true) : setIsOpen(true))}
        onKeyDown={(event) => {
          // Arrow keys open the menu rather than moving the page, which is
          // what a native select does.
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setIsOpen(true);
          }
        }}
      >
        {/* Long labels (a product name) truncate; the full text is the title. */}
        <span className="max-w-[220px] truncate" title={triggerLabel}>
          {triggerLabel}
        </span>
        <ChevronDown className="h-3 w-3" aria-hidden="true" />
      </Button>

      {createPortal(
        isOpen ? (
          <div
            ref={panelRef}
            role="menu"
            aria-label={ariaLabel}
            onKeyDown={onPanelKeyDown}
            className="animate-menu-in fixed z-[9999] w-72 origin-top rounded-[var(--radius-card)] border border-[var(--color-outline-gray-1)] bg-[var(--color-surface-elevation-1)] p-1 shadow-elevation-2xl"
            style={{
              top: placement ? `${placement.top}px` : 0,
              left: placement ? `${placement.left}px` : 0,
              maxHeight: `${PANEL_MAX_HEIGHT}px`,
              // Invisible until measured, so it is never painted in the corner.
              visibility: placement ? 'visible' : 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div className="shrink-0 p-1">
              <SearchInput
                ref={searchRef}
                placeholder={searchPlaceholder}
                value={term}
                onChange={(event) => setTerm(event.target.value)}
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {visibleOptions.map((option, index) => {
                const isSelected = values.includes(option.value);
                return (
                  <button
                    key={option.value}
                    ref={(node) => {
                      itemRefs.current[index] = node;
                    }}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={isSelected}
                    // At the cap a ticked row stays live — removing one is how
                    // you make room — while an unticked one cannot be added.
                    disabled={!isSelected && atCap}
                    onClick={() => toggle(option.value)}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-2 rounded-[var(--radius-button)] px-2 py-1.5 text-left text-sm font-normal',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)]',
                      /*
                        Selected is one grey step darker — the app's rule for a
                        chosen state, never the accent. The row type is the
                        trigger's type, matched to the search field beside it.
                      */
                      isSelected
                        ? 'bg-[var(--color-surface-gray-2)] text-ink-gray-8'
                        : 'text-ink-gray-6 hover:bg-[var(--color-surface-gray-2)] hover:text-ink-gray-8',
                      !isSelected && atCap && 'cursor-not-allowed opacity-55',
                    )}
                  >
                    {/*
                      The drawn box — see the note on the component: a mirror of
                      `.app-checkbox`'s geometry and tokens, presentational
                      only (`aria-hidden`; the row's `aria-checked` is the
                      state that assistive tech reads).
                    */}
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded-[4px] border',
                        isSelected
                          ? 'border-[var(--color-surface-gray-10)] bg-[var(--color-surface-gray-10)]'
                          : 'border-[var(--color-outline-gray-5)]',
                      )}
                    >
                      {isSelected && (
                        <svg viewBox="0 0 8 7" fill="none" className="h-2.5 w-2.5" aria-hidden="true">
                          <path
                            d="M1 4L2.66667 5.8L7 1.2"
                            stroke="white"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      )}
                    </span>
                    <span className="truncate" title={option.label}>
                      {option.label}
                    </span>
                  </button>
                );
              })}
              {visibleOptions.length === 0 && (
                <p className="px-2 py-1.5 text-sm text-ink-gray-6">{`No matches for "${term.trim()}".`}</p>
              )}
            </div>
            {atCap && max !== undefined && (
              <p className="shrink-0 px-2 py-1.5 text-2xs text-ink-gray-6">{`Up to ${max} selected at once`}</p>
            )}
          </div>
        ) : null,
        document.body,
      )}
    </>
  );
}
