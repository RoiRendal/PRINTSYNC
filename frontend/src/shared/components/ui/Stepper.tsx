import { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn';
import { Button } from './Button';
import { Input } from './Input';
import { Minus, Plus } from './icons';

export interface StepperProps {
  /**
   * The thing being counted — an item's name. The buttons are named from it, so
   * they read as "Decrease A4 Flyer" / "Increase A4 Flyer", which is the wording
   * the till has always used and which a screen reader needs to tell one row's
   * pair of controls from the next row's.
   */
  'aria-label': string;
  value: number;
  /**
   * Steps down by one.
   *
   * The FLOOR lives with the caller, not here, because on the till stepping
   * below one REMOVES the line rather than stopping at one. That rule is a
   * property of the cart, so the cart owns it.
   */
  onDecrement: () => void;
  /** Steps up by one. */
  onIncrement: () => void;
  /** A typed value, already parsed and clamped to `[min, max]`. */
  onSetValue: (next: number) => void;
  min?: number;
  max?: number;
  /** Focus the neutral quantity value when the parent dialog opens. */
  focusValueOnOpen?: boolean;
  /**
   * Stretches the control to its container: the two buttons move to the edges
   * and the value takes the space between them.
   *
   * Default is COMPACT, and that is the correct default — the cart's stepper
   * shares its row with the design control and the line total, so a stretched
   * one would push those out. Reach for this only where the stepper OWNS its
   * row, as the inventory dialog's two fields do.
   */
  fullWidth?: boolean;
  className?: string;
}

/**
 * Two buttons and a number: the fast edit and the exact one, on one control.
 *
 * This replaces a pill that held `− value +` inside a single rounded track. The
 * pill was the same shell as `SegmentedControl` — one track, things inside it —
 * and it had a worse problem than looking like a switcher: **its value was a
 * `<span>`.** A cashier selling fifty flyers tapped `+` forty-nine times, and
 * there was no way to say "fifty" because no quantity field existed to type into.
 *
 * The two shapes are not cosmetic alternatives:
 *
 *   - **Two separate buttons** give each control its own hit area and its own
 *     hover. Inside one track, a hover could only ever be a step off the TRACK,
 *     which is why the cart's copy of the pill had a hover that measured 1.00:1
 *     in light mode — `--app-state-hover` on a `--app-state-hover` parent, the
 *     same value, so pressing gave no feedback at all.
 *   - **A click-to-type value** keeps the number reading as text at rest — the
 *     ERPNext treatment, and the reason this does not introduce a permanent
 *     field into a row that is only ~73px tall — while still making an exact
 *     quantity reachable.
 *
 * The value swaps to the shared `Input` rather than a bare `<input>`, so the
 * click-to-type state is the app's one field, with the app's one focus ring.
 * `Input`'s own fill and 8px radius are what the reference does without a fill
 * at all; using the primitive keeps "every field looks the same" true, which is
 * the rule that matters more than matching ERPNext's boxlessness here.
 *
 * `Button`'s `active:scale-[0.98]` is inherited deliberately — it is PrintSync's
 * own sink-on-press and the one piece of the interface the manager singled out
 * as good.
 */
export function Stepper({
  'aria-label': ariaLabel,
  value,
  onDecrement,
  onIncrement,
  onSetValue,
  min = 0,
  max,
  focusValueOnOpen = false,
  fullWidth = false,
  className,
}: StepperProps) {
  /**
   * The field's text while it is open, or `null` when the value is showing as
   * text. Held as a STRING rather than a number so a half-typed or emptied field
   * is representable — coercing to a number on every keystroke would rewrite
   * "" as 0 under the cursor and make the box impossible to clear.
   */
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isEditing = draft !== null;

  // Select on open, so typing replaces the old figure instead of appending to it.
  useEffect(() => {
    if (isEditing) inputRef.current?.select();
  }, [isEditing]);

  const clamp = (next: number) =>
    Math.min(max ?? Number.POSITIVE_INFINITY, Math.max(min, next));

  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const parsed = parseInt(draft, 10);
    // A blank or unparseable field is a CANCELLED edit, not a zero. Falling back
    // to 0 would turn "I changed my mind" into "one of these".
    if (!Number.isFinite(parsed)) return;
    onSetValue(clamp(parsed));
  };

  return (
    <div
      className={cn(
        'flex items-center gap-1',
        // `w-fit`, not just `shrink-0`. `shrink-0` only constrains a FLEX ITEM, so
        // in a plain block parent — `POSItemDetails` puts this directly under a
        // `space-y-1.5` div — a block-level flex container still fills the width
        // and leaves the control stranded against the left edge of a much wider
        // box. `w-fit` makes it hug its content wherever it is placed.
        fullWidth ? 'w-full' : 'w-fit shrink-0',
        className,
      )}
    >
      <Button
        type="button"
        size="icon"
        variant="secondary"
        onClick={onDecrement}
        aria-label={`Decrease ${ariaLabel}`}
      >
        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>

      {isEditing ? (
        <Input
          ref={inputRef}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
            } else if (event.key === 'Escape') {
              // Escape discards: the draft is dropped, so the blur that follows
              // finds `null` and commits nothing.
              setDraft(null);
            }
          }}
          aria-label={`Quantity for ${ariaLabel}`}
          // `w-auto` cancels the `Input` primitive's `w-full` so `flex-1` can
          // govern the width — tailwind-merge sees them as the same property and
          // keeps the later one.
          className={cn(
            'app-stepper-input text-center tabular-nums',
            fullWidth ? 'w-auto min-w-0 flex-1' : 'w-12',
          )}
        />
      ) : (
        <button
          type="button"
          onClick={() => setDraft(String(value))}
          data-autofocus={focusValueOnOpen || undefined}
          aria-label={`Quantity for ${ariaLabel}: ${value}. Click to type a value.`}
          className={cn(
            'h-7 cursor-pointer rounded-[var(--radius-button)] text-center tabular-nums text-sm text-ink-gray-8 hover:bg-[var(--color-surface-gray-3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)] focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-zinc-950',
            fullWidth ? 'flex-1' : 'w-12',
          )}
        >
          {value}
        </button>
      )}

      <Button
        type="button"
        size="icon"
        variant="secondary"
        onClick={onIncrement}
        aria-label={`Increase ${ariaLabel}`}
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
    </div>
  );
}
