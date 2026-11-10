import { forwardRef } from 'react';
import type { InputHTMLAttributes, MouseEvent as ReactMouseEvent } from 'react';
import { cn } from '../../lib/cn';
import { Input } from './Input';
import { Minus, Plus } from './icons';

export interface NumberFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'type'> {
  /**
   * The field's text exactly as the caller holds it — a STRING, so a half-typed
   * or emptied box is representable. Passing a number here would rewrite "12."
   * as "12" under the cursor and make the box impossible to clear.
   */
  value: string;
  onChange: (raw: string) => void;
  /** Names the field AND its two buttons, which read as "<label>: decrease". */
  'aria-label': string;
  /**
   * How far ONE press of the arrows moves the value. Defaults to 1.
   *
   * This is NOT the input's `step` attribute, and the two are deliberately
   * separate. A price needs `step="0.01"` for a centavo to be a VALID value, but
   * a ±0.01 nudge is useless — so the input is given `step="any"` (no native
   * step constraint at all) and this prop drives the buttons only.
   */
  step?: number;
  min?: number;
  max?: number;
  /**
   * Which edge of the field the two arrow buttons sit on. Defaults to `'right'`.
   *
   * `'left'` exists for fields whose VALUE is right-aligned: there the arrows
   * on the right edge sit exactly where the number ends, which is how the till's
   * discount and VAT boxes came to render a `−` on top of the digits. Moving
   * them to the left edge puts them where a right-aligned number never reaches,
   * so the overlap is impossible rather than merely unlikely. The arrow-side
   * padding below switches edges with the buttons for the same reason.
   */
  arrowSide?: 'left' | 'right';
  /**
   * Classes for the INNER input — its text alignment, size and width.
   *
   * `className` styles the wrapper (the positioning context for the arrows), so
   * the two are separate on purpose: the call sites disagree about the field
   * itself (the till sets 12px right-aligned, the inventory dialog leaves it at
   * the default size, left-aligned) while the arrows stay identical.
   */
  inputClassName?: string;
}

/**
 * A numeric field whose up/down control is HORIZONTAL.
 *
 * A native number input puts its spinner in the corner of the field — two arrows
 * stacked, about 11px each, which is a hard target on a 28px control and gets
 * worse on a touch screen. This keeps the field exactly as it is and replaces
 * that spinner with two 24px buttons side by side at the field's right edge.
 *
 * The field itself stays the shared `Input`, so it keeps the app's one fill, one
 * radius and one focus ring — this only adds the arrows and hides the native
 * ones (`.app-stepper-input`).
 *
 * The arrows step by `step` and clamp to `[min, max]`. The result is rounded to
 * two decimals, which is where money and rates both live: raw float addition
 * otherwise leaves `12.000000000000002` in the box.
 */
export const NumberField = forwardRef<HTMLInputElement, NumberFieldProps>(
  (
    {
      value,
      onChange,
      'aria-label': ariaLabel,
      step = 1,
      min,
      max,
      disabled,
      arrowSide = 'right',
      className,
      inputClassName,
      ...props
    },
    ref,
  ) => {
    const nudge = (direction: 1 | -1) => {
      const parsed = Number.parseFloat(value);
      // An empty or half-typed box steps from ZERO, not from `min` — a floor of
      // 0.01 would otherwise make the first press land on 1.01. The clamp below
      // lifts it to the floor when the floor is higher.
      const base = Number.isFinite(parsed) ? parsed : 0;
      const rounded = Math.round((base + direction * step) * 100) / 100;
      const clamped = Math.min(
        max ?? Number.POSITIVE_INFINITY,
        Math.max(min ?? Number.NEGATIVE_INFINITY, rounded),
      );
      onChange(String(clamped));
    };

    const arrowClasses =
      'flex h-6 w-6 items-center justify-center rounded-[calc(var(--radius-button)-2px)] text-ink-gray-8 disabled:cursor-not-allowed disabled:opacity-40 enabled:cursor-pointer enabled:hover:bg-[var(--color-surface-gray-3)]';

    /*
      The arrows must not TAKE focus on a mouse press.
      Pressing one would blur the input, and a caller that treats blur as "the
      edit is over" — the cart's discount field collapses on blur — would close
      the field out from under the arrow the cashier is clicking. Preventing the
      default of `mousedown` stops the focus transfer while still letting the
      click fire, and Tab still reaches the buttons for keyboard use.
    */
    const keepFocus = (event: ReactMouseEvent) => event.preventDefault();

    /*
      The arrows sit on ONE edge — `right-0.5`/`left-0.5` — and the input
      reserves padding on the SAME edge, so the value and the buttons can never
      occupy the same pixels. The two move together on purpose: padding on the
      opposite edge would leave the field one gap short and the overlap would
      simply move.
    */
    const edgeClass = arrowSide === 'left' ? 'left-0.5' : 'right-0.5';
    const arrowPaddingClass = arrowSide === 'left' ? 'pl-[54px]' : 'pr-[54px]';

    return (
      <div className={cn('app-number-field relative', className)} data-arrow-side={arrowSide}>
        <Input
          ref={ref}
          type="number"
          // See the `step` prop: the native constraint would reject a centavo.
          step="any"
          min={min}
          max={max}
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-label={ariaLabel}
          className={cn('app-stepper-input', arrowPaddingClass, inputClassName)}
          {...props}
        />
        <div className={cn('absolute top-1/2 flex -translate-y-1/2 items-center gap-0.5', edgeClass)}>
          <button
            type="button"
            disabled={disabled}
            onMouseDown={keepFocus}
            onClick={() => nudge(-1)}
            aria-label={`${ariaLabel}: decrease`}
            className={arrowClasses}
          >
            <Minus className="h-3 w-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={disabled}
            onMouseDown={keepFocus}
            onClick={() => nudge(1)}
            aria-label={`${ariaLabel}: increase`}
            className={arrowClasses}
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  },
);

NumberField.displayName = 'NumberField';
