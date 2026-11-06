import React, { useEffect, useRef, useState, createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { X } from './icons';
import { cn } from '../../lib/cn';

interface ModalProps {
  placement?: 'center' | 'start';
  dismissible?: boolean;
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  /**
   * ERPNext has three dialog sizes — 575 / 800 / 1140px — and picks one from how
   * many columns the form inside needs. This prop is that mechanism; 575px is
   * only the default. Every call site in the app passes it explicitly, so
   * nothing depends on the default value.
   */
  maxWidth?: string;
  /**
   * The dialog's action row, in its own region pinned under the body.
   *
   * Pass two elements to get ERPNext's `.modal-footer` arrangement: the first
   * sits left and the last sits right — secondary left, primary right, so the
   * dominant action lands where the eye already is.
   *
   * Omit it and the dialog has no action row, which is correct for the read-only
   * dialogs in the app.
   */
  footer?: React.ReactNode;
}

/*
  ERPNext's dialog shell.

  The values below are read out of the stylesheet the live demo actually serves,
  not eyeballed off a screenshot. The reference — every measured value, plus a
  1:1 rebuild verified against the screenshot — is
  `docs/erpnext-modal-ui-reference.html`.

    panel     max-width 575px (the default size), radius 12px
    header    15px / 20px padding, 16px title at weight 500, 1px bottom rule
    body      15px / 20px padding
    footer    15px / 20px padding, 1px top rule, secondary left / primary right
    close     32 x 29px, 8px radius, 16px glyph

  The header is deliberately NOT `surface-toolbar`. ERPNext's `.modal-header` is
  `background: inherit` — the same surface as the body — separated from it by the
  rule alone. `surface-toolbar` is the grey that table headers use, and reusing it
  here made the dialog's header read as a toolbar sitting on top of the dialog.

  Both values the flat plan withheld are now restored (Phase 2 of
  `docs/flat-ui-reversal-plan.md`):

  - **the elevation.** The dialog used to be separated by its outline alone, and
    that outline is the stronger `--app-border-hairline` rather than ERPNext's
    lighter `#ededed` — chosen because with no lift a lighter rule left the
    dialog under-separated from the page behind it. It now carries
    `shadow-elevation-lg` and keeps the border: the elevation supplies the depth,
    the border keeps the crisp edge Espresso's composite assumes.
  - **the open motion.** Espresso defines no modal of its own — the only modal
    rules in the reference are Bootstrap-era leftovers in `css/bootstrap.css` —
    so this borrows the system's floating-surface motion instead:
    `cubic-bezier(0.23, 1, 0.32, 1)` at 180ms, the same curve and duration the
    menu uses. The scrim fades over 150ms.

    ⚠ **The panel scales and rises but does NOT fade**, which is the one place it
    departs from the popover it borrows from. A receipt is printed from inside
    this dialog; the print block clears `transform`, but it is asserted verbatim
    by `printStyles.test.ts` and must not be edited to clear `animation`. A panel
    that faded would print translucent if a cashier printed inside the 180ms
    window. Transform-only is opaque on every frame.
*/
const openDialogs: { panel: HTMLElement; depth: number }[] = [];
const inertLocks = new Map<HTMLElement, { count: number; original: boolean }>();
let originalOverflow = '';
const DialogDepth = createContext(0);
const DialogPopupRoot = createContext<HTMLDivElement | null>(null);
export const useDialogPopupRoot = () => useContext(DialogPopupRoot);
const topDialog = () => openDialogs.reduce<{ panel: HTMLElement; depth: number } | undefined>((top, item) => !top || item.depth >= top.depth ? item : top, undefined)?.panel;

export const Modal: React.FC<ModalProps> = ({
  placement = 'center',
  dismissible = true,
  isOpen,
  onClose,
  title,
  children,
  maxWidth = 'max-w-[575px]',
  footer,
}) => {
  const isDrawer = placement === 'start';
  const depth = useContext(DialogDepth);
  const [popupRoot, setPopupRoot] = useState<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!isOpen || !panelRef.current) return;
    const panel = panelRef.current;
    const overlay = panel.parentElement!;
    const previous = document.activeElement as HTMLElement | null;
    if (!openDialogs.length) originalOverflow = document.body.style.overflow;
    openDialogs.push({ panel, depth });
    document.body.style.overflow = 'hidden';
    const background = Array.from(document.body.children).filter((el): el is HTMLElement => el instanceof HTMLElement && !el.contains(panel) && !el.querySelector('[role="dialog"]'));
    background.forEach(el => {
      const lock = inertLocks.get(el) ?? { count: 0, original: el.inert };
      lock.count += 1;
      inertLocks.set(el, lock);
      el.inert = true;
    });
    const focusable = () => Array.from(panel.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], summary, input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]'
    )).filter(el => el.tabIndex >= 0 && !el.closest('[hidden], [inert], [aria-hidden="true"]') && el.getClientRects().length > 0);
    const focusFirst = () => (panel.querySelector<HTMLElement>('[data-autofocus]') ?? focusable()[0] ?? panel).focus();
    if (topDialog() === panel) focusFirst();
    const handleEscape = (event: KeyboardEvent) => {
      if (topDialog() !== panel || event.defaultPrevented) return;
      if (event.key === 'Escape' && dismissible) {
        event.preventDefault(); event.stopImmediatePropagation(); closeRef.current();
      }
    };
    const containTab = (event: KeyboardEvent) => {
      if (topDialog() !== panel) return;
      if (event.key === 'Tab') {
        const items = focusable();
        const first = items[0] ?? panel;
        const last = items.at(-1) ?? panel;
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
          event.preventDefault(); last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel)) {
          event.preventDefault(); first.focus();
        }
      }
    };
    const containFocus = (event: FocusEvent) => {
      if (topDialog() === panel && !overlay.contains(event.target as Node)) focusFirst();
    };
    document.addEventListener('keydown', handleEscape);
    document.addEventListener('keydown', containTab, true);
    document.addEventListener('focusin', containFocus);
    return () => {
      document.removeEventListener('keydown', handleEscape);
      document.removeEventListener('keydown', containTab, true);
      document.removeEventListener('focusin', containFocus);
      openDialogs.splice(openDialogs.findIndex(item => item.panel === panel), 1);
      if (!openDialogs.length) document.body.style.overflow = originalOverflow;
      background.forEach(el => {
        const lock = inertLocks.get(el);
        if (lock && --lock.count === 0) { el.inert = lock.original; inertLocks.delete(el); }
      });
      if (previous?.isConnected) previous.focus();
    };
  }, [isOpen, depth, dismissible]);

  return <DialogDepth.Provider value={depth + 1}><DialogPopupRoot.Provider value={popupRoot}>{createPortal(
    <>
      {isOpen && (
        <div
          ref={setPopupRoot}
          className={cn(
            'app-dialog-overlay animate-scrim-in fixed inset-x-0 top-0 z-[1000] flex bg-[var(--app-scrim-modal)]',
            isDrawer ? 'items-stretch justify-start' : 'items-center justify-center',
          )}
          style={{ zIndex: 1000 + depth * 10 }}
          onClick={dismissible ? onClose : undefined}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <div
            className={cn(
              'surface-modal flex max-h-full min-h-0 w-full flex-col overflow-hidden shadow-elevation-lg',
              isDrawer ? 'app-nav-drawer max-w-[min(19rem,85vw)]' : 'animate-dialog-in rounded-[var(--radius-modal)]',
              maxWidth,
            )}
            onClick={(e) => e.stopPropagation()}
            ref={panelRef}
            tabIndex={-1}
          >
            {/* `items-start` is ERPNext's own `align-items: flex-start`: the 29px
                button is shorter than the 32px title line box, so it sits high
                rather than centred on the title. `pr-1` is measured, not
                arbitrary — with the button's 32px box it puts the 16px glyph's
                centre on the same 20px inset the title starts from, which is what
                makes the two edges read as balanced.

                The button is a BUTTON, not an icon-button. Measured on the live
                demo (`.btn.btn-modal-close.btn-link`): 32 x 29px, `padding: 4px 8px`,
                an 8px radius and a 16px `icon-sm` glyph. So it is the standard
                29px button height (this app's `Button` `md`), widened to 32px by
                its own horizontal padding. It shipped at `h-7 w-7` — 28px square,
                the `icon` size — with a 14px glyph, and read as visibly smaller
                than the reference. `size="icon"` is deliberately NOT changed: it
                still matches ERPNext's `.icon-btn` (28px), a different object. */}
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--color-outline-gray-1)] py-2 pl-5 pr-1 sm:py-[15px]">
              <h3 className="min-w-0 wrap-anywhere text-base font-medium leading-8 text-ink-gray-8">
                {title}
              </h3>
              {dismissible && <button
                type="button"
                onClick={onClose}
                className="flex h-[29px] w-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-button)] text-ink-gray-6 hover:bg-[var(--color-surface-gray-2)] hover:text-ink-gray-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)]"
                aria-label={isDrawer ? 'Close navigation' : 'Close modal'}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>}
            </div>
            <div className={cn('min-h-0 overflow-y-auto overscroll-contain text-ink-gray-8', isDrawer ? 'flex flex-1 flex-col' : 'px-3 py-[15px] sm:px-5')}>
              {children}
            </div>
            {footer && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--color-outline-gray-1)] px-3 py-2 sm:px-5 sm:py-[15px]">
                {footer}
              </div>
            )}
          </div>
        </div>
      )}
    </>,
    document.body,
  )}</DialogPopupRoot.Provider></DialogDepth.Provider>;
};
