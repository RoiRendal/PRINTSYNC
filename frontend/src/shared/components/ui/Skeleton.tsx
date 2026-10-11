import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

/**
 * A block standing in for content that has not arrived yet.
 *
 * The geometry is the caller's: this draws a rectangle of whatever size the
 * placeholder needs, so a page skeleton is a composition of these rather than a
 * new component per shape. ERPNext does the same — its `frappe.ui.skeleton`
 * helper takes `width`/`height` and emits one `.es-skeleton` div
 * (`frappe/public/js/frappe/ui/components/skeleton.js`).
 *
 * Two deliberate differences from the reference:
 *
 * - **The fill is a token, not a fixed grey.** ERPNext paints `--skeleton-bg`,
 *   which resolves from its own surface ladder and follows dark mode for free.
 *   Ours is `--app-skeleton`, declared in `:root` and `.dark` together, so the
 *   block inverts with the theme and the measured contrast is written down
 *   beside the values.
 * - **The pulse is ERPNext's.** `es-skeleton-pulse` is a two-second opacity
 *   cycle, `cubic-bezier(0.4, 0, 0.6, 1)`, that dips to 0.5 at the midpoint and
 *   back — a breathe, not a blink. It is the one animation in the app that runs
 *   forever, so it is also the one most likely to be seen by someone who has
 *   asked their machine for less motion; the global `prefers-reduced-motion`
 *   block in `index.css` is what answers that, and Espresso ships the same guard
 *   beside this rule ("a still gray block reads fine without the pulse").
 *
 * `aria-hidden` because a placeholder is decoration. The region being loaded
 * carries `aria-busy` instead, so a screen reader is told to wait rather than
 * read a shape.
 */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-breathe rounded-[var(--radius-card)] bg-[var(--color-surface-gray-3)]', className)}
      {...props}
    />
  );
}
