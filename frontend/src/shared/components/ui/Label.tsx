import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export interface LabelProps extends HTMLAttributes<HTMLElement> {
  /**
   * Render a `<span>` instead of a `<label>`.
   *
   * Both shapes already exist in the app: a bare `<label>` sitting beside its control,
   * and a `<label>` that WRAPS the control, where the text has to be a `<span>` — a
   * nested `<label>` is invalid HTML and browsers treat it inconsistently. The type is
   * identical either way, which is the whole point of the primitive.
   */
  as?: 'label' | 'span';
  htmlFor?: string;
  /** Show the shared required-field marker after the label text. */
  required?: boolean;
}

/*
  A form label, to ERPNext's `.control-label`.

  ERPNext, read off the live stylesheet: `--text-sm` (13px), `--font-weight-regular`
  (420), `--text-muted`. Not eyeballed.

  What it replaces: `text-2xs font-bold text-ink-gray-6` — 10px at weight 700,
  hand-written at ~32 field labels across 8 files. Both halves of that were wrong, and
  they are the same two things wrong with the app's text generally: 10px sits below
  ERPNext's 11px floor, and 700 is a heading weight doing a label's job. ERPNext's rule
  is 420 for interface text, reserving 600 for section heads and 700 for page titles — a
  field label is neither.

  Type and colour only, on purpose. The 6px gap to the control (ERPNext's
  `.control-label { margin-bottom: 6px }`) is NOT applied here: every call site supplies
  its own spacing, and doubling it up would smuggle a layout change into a type change.

  THE FIELD RHYTHM, since this is the primitive a form author reaches for first:

      label -> control        6px    wrap the pair in `space-y-1.5`   (1.5 = 6px)
      field group -> group   16px    wrap the groups in `space-y-4`   (4 = 16px)

  16px is ERPNext's, via Bootstrap's `.form-group { margin-bottom: 1rem }`; the 6px is
  explicit in `.control-label`. Note the APP's page-level rhythm is different — `space-y-5`
  (20px), used for page sections and depended on by `TileRowSkeleton`. Reaching for
  `space-y-5` inside a form is the easy mistake, and it is what left the Settings fields
  20px apart until 2026-10-04.

  `dark:text-zinc-500` is carried over from the call sites it replaces, so this change
  is purely size and weight. It is worth a separate look — the `--app-text-muted` token
  already has its own dark value (#a1a1aa), and the override is darker than it (#71717a),
  so the two disagree. Left alone rather than quietly resolved here.
*/
export function Label({ as = 'label', className, htmlFor, required = false, children, ...props }: LabelProps) {
  const classes = cn(
    'block text-md font-regular text-ink-gray-6',
    className,
  );

  const content = <>{children}{required && <span aria-hidden="true" className="ml-1 font-semibold text-ink-red-8">*</span>}{required && <span className="sr-only"> (required)</span>}</>;

  if (as === 'span') return <span className={classes} {...props}>{content}</span>;
  return <label className={classes} htmlFor={htmlFor} {...props}>{content}</label>;
}
