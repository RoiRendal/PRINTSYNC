import { forwardRef } from 'react';
import type { InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

const fieldBaseClasses =
  'w-full rounded-[var(--radius-button)] !border-transparent bg-[var(--app-surface-sub)] px-2 text-sm text-app-ink placeholder:text-[var(--app-text-muted)] transition-shadow duration-fast focus:!border-transparent focus:outline-none focus:!ring-2 focus:!ring-[var(--app-border-control)] dark:text-zinc-100 dark:placeholder:text-zinc-500';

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
  Ring utilities are permitted by the visual-language gate: a ring is pure spread, i.e. a focus
  indicator, not an elevation. (The gate reads comments as well as code, so its vocabulary is
  "elevation" throughout — see the header of `scripts/check-visual-language.mjs`.)

  R5 was a colour, border and shape match only — height, font size and padding
  were deliberately left at PrintSync's 36px / 14px. R9 then tightened them to
  ERPNext: inputs/selects default to h-7 (28px) with 8px side padding, textareas
  and buttons shrank to match.
*/

/*
  ONE field height, because ERPNext has one.

  Input, Select and Textarea used to offer `fieldSize` of `sm` (24px), `md` (28px) and `lg`
  (36px). ERPNext's `.form-control` is a single height — 28px, from 4px padding and a 14px
  base size — and only `md` was ever used in practice: `sm` appeared at 12 call sites, `lg`
  at none.

  The prop is REMOVED rather than defaulted, so TypeScript finds every call site instead of
  letting a size prop quietly do nothing. Same reasoning as the Button collapse, and for the
  same reason: `Badge` had `sm` and `md` byte-identical for who knows how long and nothing
  ever complained.

  A textarea is not a variant of this — its height is content-driven, so it takes `min-h`
  rather than a fixed `h`. That is why the height lives here, per component, and not in
  `fieldBaseClasses`, which all three share. Putting `h-7` in the shared base would have
  pinned every textarea to 28px.
*/
const inputHeightClasses = 'h-7';
const textareaHeightClasses = 'min-h-20 py-2';

export type InputProps = InputHTMLAttributes<HTMLInputElement>;

export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(fieldBaseClasses, inputHeightClasses, className)} {...props} />
));

Input.displayName = 'Input';

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>;

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(fieldBaseClasses, 'resize-y', textareaHeightClasses, className)} {...props} />
));

Textarea.displayName = 'Textarea';

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement>;

export const Select = forwardRef<HTMLSelectElement, SelectProps>(({ className, ...props }, ref) => (
  <select ref={ref} className={cn(fieldBaseClasses, inputHeightClasses, 'cursor-pointer', className)} {...props} />
));

Select.displayName = 'Select';
