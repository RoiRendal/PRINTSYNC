import { forwardRef } from 'react';
import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export type BadgeVariant =
  | 'neutral'
  | 'accent'
  | 'green'
  | 'red'
  | 'orange'
  | 'purple'
  | 'gray'
  /*
   * `blue` and `teal` were added on 2026-10-24 for the orders calendar's
   * phase-by-colour rule, which requires six phases in six distinct families. The
   * existing five colour variants could not cover six, and inventing a hex at the
   * call site is exactly what this vocabulary exists to prevent.
   *
   * `yellow` followed the same day, when the manager moved `In Production` off
   * orange and `Pending` onto it. It is a real family in the token set
   * (`surface-yellow-2` / `ink-yellow-8`), so it costs a row rather than a hex.
   */
  | 'blue'
  | 'teal'
  | 'yellow';
export type BadgeSize = 'sm' | 'md';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  size?: BadgeSize;
}

const variantClasses: Record<BadgeVariant, string> = {
  /* `text-ink-gray-6`, NOT Tailwind's `gray-700`. Tailwind v4's grey ramp is not
     neutral: `gray-700` is `oklch(0.373 0.034 259.733)` — hue 259° — so it paints a
     slate grey with a real blue cast. Measured in a browser on 2026-10-04, the neutral
     badge rendered `rgb(54,65,83)` (spread 29) while the `StatusLabel` beside it, which
     uses this token, rendered `rgb(85,85,88)` (spread 3). Two places showing the same
     fact must not be two different greys.
     The token is theme-aware on its own — `--color-app-text-muted` is redefined under
     `.dark` — so it takes no `dark:` partner, as `StatTile`'s label documents. */
  neutral: 'border-[var(--color-outline-gray-1)] bg-[var(--app-tint-neutral)] text-ink-gray-6',
  accent: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-gray-3)] text-surface-gray-10 dark:text-app-accent-soft',
  green: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-green-2)] text-ink-green-8',
  red: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-red-2)] text-ink-red-8',
  orange: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-orange-2)] text-ink-orange-8',
  purple: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-purple-2)] text-ink-purple-7',
  blue: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-blue-2)] text-ink-blue-8',
  teal: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-teal-2)] text-ink-teal-8',
  yellow:
    'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-yellow-2)] text-ink-yellow-8',
  /* The dark text is a step lighter than the other gray text in the app: the old
     value measured 4.23:1 on this fill, under the floor for 9px type. */
  gray: 'border-[var(--color-outline-gray-1)] bg-[var(--app-tint-gray)] text-ink-gray-6',
};

/*
  ERPNext's badge, from espresso/components/badge.css: `font-weight: 420` and
  `font-size: 0.75rem` (12px), with a larger size at `0.8125rem` (13px). It is not bold
  and it is not 10px — a badge is a quiet label on a tinted pill, and the tint is what
  carries it, not the weight.

  `sm` and `md` were byte-identical before this (`px-2 py-0.5 text-2xs` twice), so the
  `size` prop did nothing at all. They now differ, and they match ERPNext's two steps.
*/
const sizeClasses: Record<BadgeSize, string> = {
  sm: 'px-2 py-0.5 text-xs',
  md: 'px-2 py-0.5 text-md',
};

export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(({ className, variant = 'neutral', size = 'sm', ...props }, ref) => (
  <span
    ref={ref}
    className={cn(
      'inline-flex items-center rounded-[var(--radius-pill)] border font-regular',
      variantClasses[variant],
      sizeClasses[size],
      className,
    )}
    {...props}
  />
));

Badge.displayName = 'Badge';

/*
  There is still no `getStatusBadgeVariant` here — but the reason has changed, and
  the old reason is worth keeping because it was reversed rather than forgotten.

  From 2026-10-04 this file carried a status-to-colour helper (green for Ready /
  Completed / Delivered, orange for Pending) and it fed every surface that showed a
  phase. The manager's professor asked for those hues to go — "the text itself
  should be enough to tell the user the work phase" — so the helper was deleted and
  a phase became a WORD.

  **On 2026-10-24 the manager retracted that rule** and asked for colour back, with a
  condition that is stricter than the original: *every* phase gets a *different*
  colour. That is a domain decision, so it does not live here. It lives in
  `features/orders/utils/phaseTone.ts`, which maps all six phases to six distinct
  families from this vocabulary and is the only place that may.

  What this file still refuses is a helper that guesses: a phase's colour is a
  product decision with six answers, not a fallback expression. If another entity
  ever needs its own colour rule, it gets its own table beside its own domain — not
  a `default:` branch here that quietly paints everything blue.
*/
