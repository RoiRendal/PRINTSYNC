import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /**
   * Defaults to `secondary` — the grey control fill, which is what ERPNext uses
   * for every button that is not the one dominant action on the screen. Reach
   * for `primary` deliberately, and only when the button is genuinely the single
   * thing the user should press: a page-header "Add X", a modal's confirm, or the
   * only action on the page.
   */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /**
   * Disables the button and dims it. **It draws NO spinner.**
   *
   * The app has no spinner left anywhere — `CONVENTIONS.md` → "Loading states — a shape, never a
   * spinner". A wait draws the shape of what is coming, and for a button that shape IS the button;
   * the dim is the state.
   *
   * It used to swap `leftIcon` for a `LoaderCircle`, which put an icon beside the label the moment
   * it was pressed — reported by the manager (2026-10-04) as a breach of "minimize use of icons".
   * It could not even animate: the gate banned `animate-*` outright at the time, so it rendered as
   * a static glyph that read as a broken icon rather than progress.
   *
   * ⚠ **Motion is permitted again as of the flat-style reversal, and the spinner still does not
   * come back.** The reason is the manager's instruction above, not the gate — do not re-add a
   * spinner on the strength of "animation is allowed now".
   *
   * `aria-busy` carries the state for assistive tech instead — the part a screen reader needs and
   * the eye does not.
   */
  isLoading?: boolean;
  fullWidth?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

/*
  The button ladder, matched to ERPNext.

  ERPNext's rule is not "buttons are grey" — it is that a button's fill is the
  FIELD's fill. Measured on the live demo (`/app/account`), `.btn-default` and
  `.form-control` render the identical `rgb(243,243,243)` fill with the identical
  `rgb(56,56,56)` ink, an 8px radius and `border: 0px none`. That is why
  `secondary` reads `--app-surface-sub`, the same token `Input` uses: a button
  beside a field is the same object as the field.

  Dark is a BUDGET OF ONE PER SCREEN. On the same page exactly one element is
  `#171717` — `.btn-primary.primary-action`, the single dominant action. So
  `primary` is the exception and `secondary` is the default. The consequence is
  deliberate: dark is now opt-in, and `grep -rn 'variant="primary"'` is the
  complete, auditable list of dark buttons in the app.

  `secondary` carries NO ring. ERPNext's default button has `border: 0px none`,
  and the fill alone separates it from a white card at 1.18:1 — the same ratio
  `--app-state-hover` is documented at on a raised surface. One caveat that is
  written down rather than rediscovered: on a `--app-surface-sub` PARENT this
  fill measures 1.00:1, i.e. invisible in both themes. A button placed on a
  `-sub` surface must use `--app-state-hover-sub` instead. Nothing in the app
  does that today.
*/
const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-surface-gray-10 text-[var(--color-ink-base)] hover:bg-surface-gray-9 active:bg-surface-gray-9 dark:bg-surface-gray-9 dark:hover:bg-surface-gray-10',
  secondary:
    'bg-[var(--color-surface-gray-2)] text-ink-gray-8 hover:bg-[var(--color-surface-gray-3)]',
  ghost:
    'bg-transparent text-gray-700 hover:bg-[var(--color-surface-gray-2)] active:bg-[var(--color-surface-gray-3)] dark:text-zinc-200',
  danger:
    'bg-surface-gray-10 text-[var(--color-ink-base)] hover:bg-surface-gray-9 active:bg-surface-gray-9 dark:bg-surface-gray-9 dark:hover:bg-surface-gray-10',
};

/*
  The type, matched to ERPNext. Measured off the stylesheet the live demo serves:

    font-size      14px          (`--text-base`)
    font-weight    420           (`--font-weight-regular`)
    letter-spacing +0.02em
    height         29px          (4 + 4 padding + 14px x 1.5 line-height)

  Two classes in the base string were making every button in the app read heavier and
  denser than the reference: `font-semibold` (600, against ERPNext's 420) and
  `tracking-tight` (-0.025em, against ERPNext's +0.02em). Both are fixed here.

  `tracking-[0.02em]` is now belt-and-braces — the ramp's `--text-sm--letter-spacing`
  supplies the same value (2026-10-04), so `text-sm` carries it on its own. It is kept
  explicit because this is the reference control, and the value should be readable in the
  one place someone would look for it.

  The height is an arbitrary value on purpose. ERPNext sets no height at all — 29px is
  simply what its padding and line-height produce. `h-7` is 28px, and that single pixel
  is visible in the dialog footer, which measures 59px against ERPNext's 60px for
  exactly this reason.

  `active:scale-[0.98]` is kept even though ERPNext does not do it. It is PrintSync's own
  sink-on-press, and it is the one piece of the interface the manager has singled out as
  good. Matching the reference does not require giving that up.

  `font-bold` appears 154 times elsewhere in the app, but that is a separate job: ERPNext
  reserves the heavy weights BY ROLE (600 section heads, 700 page titles), and most of
  those 154 are neither.
*/
/*
  ONE button size, because ERPNext has one.

  This used to offer `sm` (24px/12px), `md`, `lg` (36px) and `icon`. ERPNext has a single
  `.btn` — `padding: 4px 8px`, `font-size: var(--text-base)`, no height of its own — and the
  app was using three heights for the same object with no rule about which was correct.
  Collapsed on the manager's instruction, 2026-10-03.

  `sm` and `lg` were removed from the TYPE rather than aliased to `md`, so TypeScript finds
  every call site instead of letting a size prop quietly do nothing. That is exactly the bug
  `Badge` had: `sm` and `md` there were byte-identical for who knows how long.

  `icon` survives because it is a different object, not a smaller button — square, no label,
  and at 28px it matches ERPNext's icon buttons.
*/
const sizeClasses: Record<ButtonSize, string> = {
  md: 'h-[29px] px-2 text-sm',
  icon: 'h-7 w-7 p-0',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'secondary',
      size = 'md',
      isLoading = false,
      fullWidth = false,
      leftIcon,
      rightIcon,
      children,
      disabled,
      type = 'button',
      ...props
    },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || isLoading}
        aria-busy={isLoading || undefined}
        className={cn(
          'inline-flex cursor-pointer items-center justify-center gap-2 rounded-[var(--radius-button)] font-regular tracking-[0.02em]',
          /*
            120ms, colour only — Espresso's `.btn` transitions `background-color`,
            `border-color` and `color` and nothing else. The press sink
            (`active:scale-[0.98]`) is deliberately NOT transitioned: it is this
            app's own addition, and a scale that eases reads as a bounce where an
            instant one reads as the button giving under the finger.
          */
          'transition-colors duration-fast',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)] focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-zinc-950',
          'disabled:cursor-not-allowed disabled:opacity-55',
          'active:scale-[0.98]',
          variantClasses[variant],
          sizeClasses[size],
          fullWidth && 'w-full',
          className,
        )}
        {...props}
      >
        {leftIcon}
        {children}
        {rightIcon}
      </button>
    );
  },
);

Button.displayName = 'Button';
