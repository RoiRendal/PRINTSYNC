import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties } from 'react';
import { X } from '../../../shared/components/ui/icons';
import { Input } from '../../../shared/components/ui';
import type { Customer } from '../types';

interface CustomerSelectorProps {
  customers: Customer[];
  customerId: string | null;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  disabled?: boolean;
  onChange: (customerId: string | null, customerName: string, customerPhone: string, customerEmail: string) => void;
}

/** Where the list should sit, in VIEWPORT coordinates. */
interface ListAnchor {
  top: number;
  left: number;
  width: number;
}

export function CustomerSelector({ customers, customerId, customerName, customerPhone = '', customerEmail = '', disabled = false, onChange }: CustomerSelectorProps) {
  const [query, setQuery] = useState(customerName);
  const [isOpen, setIsOpen] = useState(false);
  /**
   * The field's position, captured when the list opens.
   *
   * ⚠ The list is `position: fixed` AND PORTALLED to `document.body`. It used to
   * be fixed but still rendered inside the field's wrapper, on the reasoning
   * that a fixed element is clipped only by an ancestor that creates a
   * containing block and "nothing on that path has one". That reasoning is what
   * broke: the dialog panel grew an entrance animation (`dialog-in`, 180ms,
   * `fill-mode: both`, a `transform` keyframe), and **a fill-mode animation
   * makes its element a containing block even after it finishes, even with the
   * computed transform reading `none`**. So the list's viewport coordinates
   * resolved against the PANEL, not the viewport: it landed ~355px right of and
   * ~240–330px below the field — the modal's bottom-right corner — with its
   * last rows unreachable, in both dialog modes. That is the same trap the
   * printable receipt hit (TRAPS.md, Phase 5); the receipt was fixed by clearing
   * the animation under print, which a screen-side popup cannot do.
   *
   * `createPortal` to `document.body` lifts the list out of that containing
   * block entirely, the way `DropdownMenu`, `Tooltip` and `DateField` already
   * place their floating panels — a popup that must hang outside its own
   * container is portalled, never accommodated (the container must not be
   * resized to fit it, which ties its size to the popup's content).
   */
  const [anchor, setAnchor] = useState<ListAnchor | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  /**
   * The list itself — it is portalled out of the container, so the two
   * containment checks below (click-outside, scroll-close) have to ask about it
   * as well as the container: a click on a customer row is not "outside", and a
   * scroll of the list is the user reading it, not the page moving.
   */
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(customerName);
  }, [customerName]);

  useEffect(() => { if (disabled) setIsOpen(false); }, [disabled]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      // The portalled list is outside the container, so it counts as INSIDE:
      // a mousedown on a customer row must not close the list before the row's
      // own click lands.
      const inside = [containerRef.current, listRef.current].some((element) => element?.contains(target));
      if (!inside) setIsOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  /**
   * Re-pin the list to the field, then show it.
   *
   * `+ 4` is the old `mt-1`, now part of the offset rather than a margin.
   */
  const openList = useCallback(() => {
    const field = inputRef.current;
    if (field) {
      const rect = field.getBoundingClientRect();
      setAnchor({ top: rect.bottom + 4, left: rect.left, width: rect.width });
    }
    setIsOpen(true);
  }, []);

  /*
   * The dialog's entrance animation is a 180ms scale, and the field can be
   * focused while it is still running — an anchor measured mid-scale is ~3%
   * small and a few pixels off, so the list would hang slightly narrow beside
   * the field for that one open. Re-pin once the animation has certainly
   * finished; a list the user has already closed by then (a scroll, a pick)
   * clears this through the effect's cleanup and is never re-shown.
   */
  useEffect(() => {
    if (!isOpen) return;
    const settle = window.setTimeout(() => {
      const field = inputRef.current;
      if (!field) return;
      const rect = field.getBoundingClientRect();
      setAnchor({ top: rect.bottom + 4, left: rect.left, width: rect.width });
    }, 200);
    return () => window.clearTimeout(settle);
  }, [isOpen]);

  /*
   * A fixed list does not travel with the field, so anything that moves the field
   * has to close it. `capture` is deliberate: the scroll may come from the
   * dialog's own body rather than from the window, and a non-capturing listener
   * on `window` never sees that one.
   *
   * ⚠ But capture also catches the LIST'S OWN scrollbar, and a `scroll` event
   * carries no clue where it came from beyond its target. Closing on that made the
   * list vanish the instant anyone tried to read down it — by wheel or by dragging
   * the bar, since both fire a scroll on the list itself. A scroll INSIDE the
   * picker is the user reading it, not the page moving, so it is the one scroll
   * that must be ignored. That is the whole of this guard: the target is the only
   * thing that can tell the two apart — and it has to name BOTH the container and
   * the portalled list, since the list no longer sits inside the container.
   */
  useEffect(() => {
    if (!isOpen) return;
    const close = (event: Event) => {
      // `instanceof Node` rather than a cast: a scroll on the window reports the
      // window (or the document) as its target, and `Node.contains` throws on
      // anything that is not a Node.
      const target = event.target;
      if (
        target instanceof Node &&
        [containerRef.current, listRef.current].some((element) => element?.contains(target))
      ) {
        return;
      }
      setIsOpen(false);
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [isOpen]);

  const filtered = customers.filter((c) =>
    c.name.toLowerCase().includes(query.toLowerCase()) ||
    c.phone.includes(query) ||
    c.email.toLowerCase().includes(query.toLowerCase())
  );

  const selectedCustomer = customerId ? customers.find((c) => c.id === customerId) : null;

  const handleSelect = (customer: Customer) => {
    onChange(customer.id, customer.name, customer.phone ?? '', customer.email ?? '');
    setQuery(customer.name);
    setIsOpen(false);
  };

  const handleInputChange = (value: string) => {
    setQuery(value);
    openList();
    if (selectedCustomer && value !== selectedCustomer.name) {
      onChange(null, value, '', '');
    } else if (!selectedCustomer) {
      // Editing a new, unlinked customer's name must not erase contact details
      // already entered for that same draft customer.
      onChange(null, value, customerPhone, customerEmail);
    }
  };

  const handleClear = () => {
    onChange(null, '', '', '');
    setQuery('');
    setIsOpen(false);
  };

  /*
   * One string for the floating list, in both of its states. The list keeps a
   * `bg` of its own because it now paints OVER the dialog's edge and the page
   * behind it rather than inside the field's own block.
   *
   * `z-[1100]` is above the dialog shell's `z-[1000]`. The list is portalled to
   * `document.body`, so it is a SIBLING of that shell rather than a descendant:
   * the two now share the root stacking context, and 1100 still outranks 1000.
   */
  const listClasses =
    'animate-menu-in z-[1100] max-h-48 overflow-auto rounded-[var(--radius-card)] border border-[var(--color-outline-gray-1)] bg-[var(--color-surface-elevation-1)] shadow-elevation-2xl';
  const listStyle: CSSProperties | undefined = anchor
    ? { position: 'fixed', top: anchor.top, left: anchor.left, width: anchor.width }
    : undefined;

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <Input
          ref={inputRef}
          disabled={disabled}
          className="pl-2 pr-8 text-xs"
          value={query}
          onChange={(e) => handleInputChange(e.target.value)}
          onFocus={openList}
          placeholder="Search or type new customer..."
          aria-label="Customer name"
          data-autofocus
          autoComplete="off"
        />
        {query && !disabled && (
          <button
            type="button"
            onClick={handleClear}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-gray-6 hover:text-ink-gray-8"
            aria-label="Clear customer"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
      </div>

      {/*
        Portalled to `document.body` — see the note on `anchor` for why. Both
        states (a filtered list, and the "no matches" note) travel through the
        same portal: the note is the list's empty state, not a second surface.
      */}
      {isOpen && anchor && filtered.length > 0 &&
        createPortal(
          <div ref={listRef} style={listStyle} className={listClasses}>
            {filtered.map((customer) => (
              <button
                key={customer.id}
                type="button"
                onClick={() => handleSelect(customer)}
                className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-xs hover:bg-[var(--color-surface-gray-2)]"
              >
                <span className="font-medium text-ink-gray-8">{customer.name}</span>
                {(customer.phone || customer.email) && (
                  <span className="text-2xs text-ink-gray-6">
                    {customer.phone}{customer.phone && customer.email ? ' · ' : ''}{customer.email}
                  </span>
                )}
              </button>
            ))}
          </div>,
          document.body,
        )}

      {isOpen && anchor && query && filtered.length === 0 &&
        createPortal(
          <div ref={listRef} style={listStyle} className={`${listClasses} px-3 py-2 text-xs text-ink-gray-6`}>
            No matching customers. Type to create a new one.
          </div>,
          document.body,
        )}

      {selectedCustomer && (
        <div className="mt-1.5 flex items-center gap-1.5 text-2xs font-regular text-surface-gray-10 dark:text-app-accent-soft">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-surface-gray-10" />
          Linked to customer record
        </div>
      )}
    </div>
  );
}
