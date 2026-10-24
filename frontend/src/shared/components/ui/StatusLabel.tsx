import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';
import type { BadgeVariant } from './Badge';

/**
 * Maps the app's status tone to the label's text colour. It shares the
 * vocabulary of `Badge` on purpose: a status must have exactly one colour
 * mapping across the app, whether it is drawn as a pill, a dot or plain text, so
 * the two can never drift apart.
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
 * Red is the app's inline alert red (`text-ink-red-8`) rather than Badge's
 * darker `text-red-700`, so a row cannot show two different reds side by side —
 * the Orders table places this label next to the overdue date, which is that
 * same red. No phase uses it: red means late, everywhere.
 */
const toneClasses: Record<BadgeVariant, string> = {
  neutral: 'text-ink-gray-6',
  gray: 'text-ink-gray-6',
  accent: 'text-surface-gray-10 dark:text-app-accent-soft',
  green: 'text-ink-green-8',
  red: 'text-ink-red-8',
  orange: 'text-ink-orange-8',
  purple: 'text-ink-purple-7',
  blue: 'text-ink-blue-8',
  teal: 'text-ink-teal-8',
  yellow: 'text-ink-yellow-8',
};

export interface StatusLabelProps extends HTMLAttributes<HTMLSpanElement> {
  /** Colour of the label. Defaults to `neutral` — the "no colour" tone. */
  tone?: BadgeVariant;
}

/**
 * A status rendered as a coloured label — the in-table replacement for the bold
 * `Badge` pill.
 *
 * It sets no font weight or size of its own: the label inherits the cell's type,
 * so a row keeps one font, one size and one weight, and the only signal is the
 * text colour. An earlier version prefixed a small indicator dot; that was
 * removed on review, so colour alone now carries the tone.
 */
export function StatusLabel({ tone = 'neutral', className, children, ...props }: StatusLabelProps) {
  return (
    <span className={cn(toneClasses[tone], className)} {...props}>
      {children}
    </span>
  );
}
