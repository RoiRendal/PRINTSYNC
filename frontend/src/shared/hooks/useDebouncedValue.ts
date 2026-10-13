import { useEffect, useState } from 'react';

/**
 * A value that only follows its input after a pause.
 *
 * For a search box whose term goes to the server: without this, every keystroke
 * is a request, so "restock" fires seven of them and the answers can land out of
 * order. The pause is the difference between a search field and a denial of
 * service against your own API.
 *
 * The first value is returned immediately — a reader who arrives with a term
 * already set (a link, a restored state) does not wait for a pause to see the
 * results. Every later change is delayed, and a change that arrives before the
 * timer fires replaces the pending one, so only the final term is sent.
 *
 * The timer is cleared on unmount as well as on the next change: a component
 * that goes away mid-typing must not set state after it is gone.
 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return settled;
}
