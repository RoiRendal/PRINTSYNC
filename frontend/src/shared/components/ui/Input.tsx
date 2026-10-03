import { forwardRef } from 'react';
import type { InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

const fieldBaseClasses =
  'w-full rounded-[var(--radius-button)] !border-transparent bg-[var(--app-surface-sub)] px-2 text-sm text-app-ink placeholder:text-[var(--app-text-muted)] focus:!border-transparent focus:outline-none focus:!ring-2 focus:!ring-[var(--app-border-control)] dark:text-zinc-100 dark:placeholder:text-zinc-500';

/*
  These are ERPNext's form fields, not macOS ones.

  ERPNext's `.form-control` is a FILLED control: `border: none`, a soft grey
  background, an 8px radius and no outline at rest. Measured on the live demo
  (`/app/sales-order`), an input renders as background `rgb(243,243,243)` with
  `border: 0px none` — the outline this component used to draw is not part of
  the reference at all. So the border is forced transparent rather than tinted,
  and the fill carries the field.

  FOCUS DRAWS A RING. This reverses an earlier decision, deliberately and on request
  (2026-10-03): focus used to darken the fill instead, because the ring had been
  removed from the table search bars and two focus behaviours in one app was judged
  worse than one deviation. The manager then ruled "match our fields to ERPNext", so
  the ring is back. `SearchInput` is a thin wrapper over this component, so the search
  bars get it too and the app still has exactly ONE focus behaviour.

  The ring reads `--app-border-control` — the same token Button and Checkbox use, so
  every focusable control draws the same edge. ERPNext's own value is the softer
  `0 0 0 2px #7c7c7c40` (grey at 25%); this app's token is the documented contrast
  correction (see `--app-border-control` in index.css), and reusing it keeps one ring
  rather than introducing a second grey.

  The fill no longer changes on focus: ERPNext holds `background-color` at
  `--control-bg` while focused, and so does this now.

  `!` on the ring and the border is load-bearing, not decoration. `tailwind-merge`
  does NOT treat `!` as part of a class key, so a variant-vs-base pair such as
  `ring-4` (elsewhere) against `focus:!ring-2` (here) can survive BOTH and leave the
  winner to stylesheet order. The `!` makes the focus ring win unconditionally.
  Ring utilities are permitted by check-flat-ui: a ring is pure spread, i.e. a focus
  indicator, not an elevation.

  R5 was a colour, border and shape match only — height, font size and padding
  were deliberately left at PrintSync's 36px / 14px. R9 then tightened them to
  ERPNext: inputs/selects default to h-7 (28px) with 8px side padding, textareas
  and buttons shrank to match.
*/

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  fieldSize?: 'sm' | 'md' | 'lg';
}

const inputSizeClasses: Record<NonNullable<InputProps['fieldSize']>, string> = {
  sm: 'h-6 text-xs',
  md: 'h-7 text-sm',
  lg: 'h-9 text-base',
};

export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, fieldSize = 'md', ...props }, ref) => (
  <input ref={ref} className={cn(fieldBaseClasses, inputSizeClasses[fieldSize], className)} {...props} />
));

Input.displayName = 'Input';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  fieldSize?: 'sm' | 'md' | 'lg';
}

const textareaSizeClasses: Record<NonNullable<TextareaProps['fieldSize']>, string> = {
  sm: 'min-h-16 py-1.5 text-xs',
  md: 'min-h-20 py-2 text-sm',
  lg: 'min-h-28 py-2.5 text-base',
};

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(({ className, fieldSize = 'md', ...props }, ref) => (
  <textarea ref={ref} className={cn(fieldBaseClasses, 'resize-y', textareaSizeClasses[fieldSize], className)} {...props} />
));

Textarea.displayName = 'Textarea';

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  fieldSize?: 'sm' | 'md' | 'lg';
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(({ className, fieldSize = 'md', ...props }, ref) => (
  <select ref={ref} className={cn(fieldBaseClasses, inputSizeClasses[fieldSize], 'cursor-pointer', className)} {...props} />
));

Select.displayName = 'Select';
