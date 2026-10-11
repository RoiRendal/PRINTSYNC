import { forwardRef, useEffect, useRef } from 'react';
import type { InputHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /**
   * The "some, but not all" state — what the header box of a table shows once a
   * couple of rows are ticked.
   *
   * This is a DOM property, not an attribute: there is no `indeterminate=""` in
   * HTML, so React cannot pass it through props and it has to be assigned to the
   * node. Assistive technology reads it off the property, which is why it is
   * worth setting rather than approximating with a dash of styling.
   */
  indeterminate?: boolean;
}

/**
 * A native checkbox, drawn to ERPNext's box.
 *
 * Native on purpose: it keeps the browser's own keyboard handling, form
 * semantics and screen-reader role. A styled `div` would have to rebuild all
 * three, and the tables it is used in are driven by keyboard as much as mouse.
 * What changes here is only the PAINT — `appearance: none` plus the geometry and
 * glyphs in `.app-checkbox`, which is ERPNext's own approach: 14px, 4px radius,
 * a 1px control-edge outline when empty, and a solid accent fill with a centred
 * tick at 57% when set.
 *
 * `indeterminate` needs the CSS as much as the DOM property. It is what the
 * header box of a list table shows for "some rows are ticked", and a box with
 * `appearance: none` paints nothing for that state unless a rule asks it to —
 * the state would survive in the DOM and vanish from the screen.
 *
 * THE LABEL IS THE CALLER'S, AND IT HAS A ROLE. This component draws only the box,
 * so the text beside it is whatever `<label>` the call site writes — which is how
 * the two screens that have one ended up disagreeing: Settings rendered 12px/600
 * and the page-access grid 12px/400, for the same object. ERPNext's checkbox label
 * is `get_textstyle("sm", "medium")` in `common/global.scss`:
 *
 *     13px / weight 500 / the main text colour
 *
 * i.e. `text-md font-medium text-ink-gray-8`. A checkbox label is interface text at
 * emphasis weight — not a heading (600) and not plain body (400).
 *
 * Row-selection boxes in tables need none of this: they carry `aria-label` and no
 * visible text at all.
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, indeterminate = false, ...props }, ref) => {
    const innerRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
      if (innerRef.current) innerRef.current.indeterminate = indeterminate;
    }, [indeterminate]);

    return (
      <input
        ref={(node) => {
          innerRef.current = node;
          if (typeof ref === 'function') ref(node);
          else if (ref) ref.current = node;
        }}
        type="checkbox"
        className={cn(
          'app-checkbox',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)]',
          className,
        )}
        {...props}
      />
    );
  },
);

Checkbox.displayName = 'Checkbox';
