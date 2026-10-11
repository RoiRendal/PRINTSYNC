import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { X } from '../../../shared/components/ui/icons';
import { Input } from '../../../shared/components/ui';
import type { Customer } from '../types';

interface CustomerSelectorProps {
  customers: Customer[];
  customerId: string | null;
  customerName: string;
  onChange: (customerId: string | null, customerName: string) => void;
}

/** Where the list should sit, in VIEWPORT coordinates. */
interface ListAnchor {
  top: number;
  left: number;
  width: number;
}

export function CustomerSelector({ customers, customerId, customerName, onChange }: CustomerSelectorProps) {
  const [query, setQuery] = useState(customerName);
  const [isOpen, setIsOpen] = useState(false);
  /**
   * The field's position, captured when the list opens.
   *
   * ⚠ The list is `position: fixed` and placed from this, NOT absolutely placed
   * inside the field's wrapper. It is used inside a dialog, and a dialog clips
   * its own overflow — so an absolutely-positioned list is cut off at the
   * dialog's edge as soon as the dialog is shorter than the list. That is exactly
   * what the RETAIL order dialog is: it holds one field, its body measures 106px,
   * and the list needs 148px, so two of three customers were unreachable (114px
   * past the visible edge, and the body started scrolling to reach them).
   *
   * A fixed element is not clipped by any `overflow` ancestor — only by an
   * ancestor that creates a containing block (a transform, filter or
   * `contain: paint`), and nothing on that path has one. So the list can hang
   * below a short dialog the way a native select does.
   */
  const [anchor, setAnchor] = useState<ListAnchor | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setQuery(customerName);
  }, [customerName]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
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
   * thing that can tell the two apart.
   */
  useEffect(() => {
    if (!isOpen) return;
    const close = (event: Event) => {
      // `instanceof Node` rather than a cast: a scroll on the window reports the
      // window (or the document) as its target, and `Node.contains` throws on
      // anything that is not a Node.
      const target = event.target;
      if (target instanceof Node && containerRef.current?.contains(target)) return;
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
    onChange(customer.id, customer.name);
    setQuery(customer.name);
    setIsOpen(false);
  };

  const handleInputChange = (value: string) => {
    setQuery(value);
    openList();
    if (selectedCustomer && value !== selectedCustomer.name) {
      onChange(null, value);
    } else if (!selectedCustomer) {
      onChange(null, value);
    }
  };

  const handleClear = () => {
    onChange(null, '');
    setQuery('');
    setIsOpen(false);
  };

  /*
   * One string for the floating list, in both of its states. The list keeps a
   * `bg` of its own because it now paints OVER the dialog's edge and the page
   * behind it rather than inside the field's own block.
   *
   * `z-[1100]` is above the dialog shell's `z-[1000]` — the list is inside that
   * stacking context, so it only has to outrank the panel it hangs out of.
   */
  const listClasses =
    'animate-menu-in z-[1100] max-h-48 overflow-auto rounded-[var(--radius-card)] border border-[var(--app-border-hairline)] bg-[var(--app-surface-raised)] shadow-elevation-2xl';
  const listStyle: CSSProperties | undefined = anchor
    ? { position: 'fixed', top: anchor.top, left: anchor.left, width: anchor.width }
    : undefined;

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <Input
          ref={inputRef}
          className="pl-2 pr-8 text-xs"
          value={query}
          onChange={(e) => handleInputChange(e.target.value)}
          onFocus={openList}
          placeholder="Search or type new customer..."
          aria-label="Customer name"
          autoComplete="off"
        />
        {query && (
          <button
            type="button"
            onClick={handleClear}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-app-text-muted hover:text-app-ink dark:text-zinc-500 dark:hover:text-zinc-300"
            aria-label="Clear customer"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
      </div>

      {isOpen && anchor && filtered.length > 0 && (
        <div style={listStyle} className={listClasses}>
          {filtered.map((customer) => (
            <button
              key={customer.id}
              type="button"
              onClick={() => handleSelect(customer)}
              className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-xs hover:bg-[var(--app-state-hover)]"
            >
              <span className="font-medium text-app-ink dark:text-zinc-100">{customer.name}</span>
              {(customer.phone || customer.email) && (
                <span className="text-2xs text-app-text-muted dark:text-zinc-400">
                  {customer.phone}{customer.phone && customer.email ? ' · ' : ''}{customer.email}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {isOpen && anchor && query && filtered.length === 0 && (
        <div style={listStyle} className={`${listClasses} px-3 py-2 text-xs text-app-text-muted dark:text-zinc-400`}>
          No matching customers. Type to create a new one.
        </div>
      )}

      {selectedCustomer && (
        <div className="mt-1.5 flex items-center gap-1.5 text-2xs font-regular text-app-accent dark:text-app-accent-soft">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-app-accent" />
          Linked to customer record
        </div>
      )}
    </div>
  );
}
