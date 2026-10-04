import { forwardRef } from 'react';
import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export type BadgeVariant = 'neutral' | 'accent' | 'green' | 'red' | 'orange' | 'purple' | 'gray';
export type BadgeSize = 'sm' | 'md';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  size?: BadgeSize;
}

const variantClasses: Record<BadgeVariant, string> = {
  neutral: 'border-[var(--app-border-hairline)] bg-[var(--app-tint-neutral)] text-gray-700 dark:text-zinc-300',
  accent: 'border-[var(--app-border-hairline)] bg-[var(--app-tint-accent)] text-app-accent dark:text-app-accent-soft',
  green: 'border-[var(--app-border-hairline)] bg-[var(--app-tint-green)] text-green-700 dark:text-green-300',
  red: 'border-[var(--app-border-hairline)] bg-[var(--app-tint-red)] text-red-700 dark:text-red-300',
  orange: 'border-[var(--app-border-hairline)] bg-[var(--app-tint-orange)] text-orange-700 dark:text-orange-300',
  purple: 'border-[var(--app-border-hairline)] bg-[var(--app-tint-purple)] text-purple-700 dark:text-purple-300',
  /* The dark text is a step lighter than the other gray text in the app: the old
     value measured 4.23:1 on this fill, under the floor for 9px type. */
  gray: 'border-[var(--app-border-hairline)] bg-[var(--app-tint-gray)] text-gray-500 dark:text-zinc-300',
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
  There is deliberately NO `getStatusBadgeVariant` any more.

  It mapped an order's work phase to a colour — green for Ready / Completed /
  Delivered, orange for Pending — and it fed every surface that showed a phase.
  The manager's professor asked for those hues to go: "the text itself should be
  enough to tell the user the work phase." Once that is the rule, the mapping has
  ONE possible answer for every phase, so it was deleted rather than left as a
  colour waiting to be used — the same reasoning that keeps a `tone` prop off
  `StatTile`.

  A phase is a WORD. If a status ever genuinely needs a colour, that is a
  decision to make explicitly at the call site, not one a helper makes on the
  reader's behalf.
*/
