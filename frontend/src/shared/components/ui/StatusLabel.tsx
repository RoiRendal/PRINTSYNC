import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';
import type { BadgeVariant } from './Badge';

/**
 * Maps the app's status tone to the label's pill treatment. It shares the
 * vocabulary of `Badge` on purpose, so table labels and badges cannot drift.
 *
 * This file still holds no status-to-tone helper. A work phase's colour is a
 * product decision, and it lives with the domain that owns it
 * (`features/orders/utils/phaseTone.ts`) rather than inside a shared primitive
 * that has never seen an order. Every caller names its own tone.
 *
 * The history matters, because it was reversed once. Between 2026-10-04 and
 * 2026-10-24 an order's phase was deliberately `neutral` — the words alone named
 * the phase — and this comment said so. The manager retracted that on 2026-10-24
 * and asked for six phases in six distinct colours; the mapping was written then,
 * in the domain, with the "no two phases alike" condition pinned by a test.
 *
 * Red keeps the app's inline alert red (`text-ink-red-8`) so a row cannot show
 * two different reds side by side — the Orders table places this label next to
 * the overdue date, which is that same red. No phase uses it: red means late.
 */
const toneClasses: Record<BadgeVariant, string> = {
  neutral: 'border-[var(--color-outline-gray-1)] bg-[var(--app-tint-neutral)] text-ink-gray-6',
  gray: 'border-[var(--color-outline-gray-1)] bg-[var(--app-tint-gray)] text-ink-gray-6',
  accent: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-gray-3)] text-surface-gray-10 dark:text-app-accent-soft',
  green: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-green-2)] text-ink-green-8',
  red: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-red-2)] text-ink-red-8',
  orange: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-orange-2)] text-ink-orange-8',
  purple: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-purple-2)] text-ink-purple-7',
  blue: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-blue-2)] text-ink-blue-8',
  teal: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-teal-2)] text-ink-teal-8',
  yellow: 'border-[var(--color-outline-gray-1)] bg-[var(--color-surface-yellow-2)] text-ink-yellow-8',
};

export interface StatusLabelProps extends HTMLAttributes<HTMLSpanElement> {
  /** Colour of the label. Defaults to `neutral` — the "no colour" tone. */
  tone?: BadgeVariant;
}

/**
 * A status rendered as a compact colored pill in tables.
 *
 * It sets no font weight or size of its own: the label inherits the cell's type,
 * so a row keeps one font, one size and one weight. The pill's fill and border
 * carry the tone without changing the table's typography.
 */
export function StatusLabel({ tone = 'neutral', className, children, ...props }: StatusLabelProps) {
  return (
    <span className={cn('inline-flex items-center rounded-[var(--radius-pill)] border px-2 py-0.5', toneClasses[tone], className)} {...props}>
      {children}
    </span>
  );
}
