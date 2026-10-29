import { useEffect } from 'react';
import { getRealtimeSnapshot, startEventStream } from '../../shared/realtime/eventStream';
import { subscribeToDataChanges, type DataDomain } from '../../shared/store/dataEvents';
import { revalidateAllDataStores, revalidateDataDomains } from '../stores';

/**
 * How long a workstation must stay blurred before returning to the tab is
 * allowed to trigger a refresh. Without it, alt-tabbing between the POS screen
 * and a receipt printer would fire a refetch every few seconds.
 *
 * The stores also enforce their own `staleTime`, so this is a second guard
 * rather than the primary one.
 */
const FOCUS_COOLDOWN_MS = 5_000;

/**
 * How long a burst of domain events is collected before it becomes one refresh.
 *
 * ### Why a domain event is not acted on immediately
 *
 * A domain event is authoritative, so it bypasses each store's `staleTime` — see
 * the subscription below. That is correct, and it is also why events arrive in
 * bursts rather than one at a time:
 *
 *   - **One write, several domains.** Ringing up a retail sale publishes
 *     `orders`, `inventory` and `payments` together.
 *   - **One write, several events.** The tab that performed a write emits locally
 *     *and* receives its own change back over the event stream, so every write
 *     arrives at least twice.
 *   - **One action, many writes.** A bulk delete loops the single-row endpoint, so
 *     clearing twenty orders publishes twenty separate events.
 *
 * Each of those used to start its own revalidation pass, and a pass is not cheap:
 * `orders` revalidates the paged board *and* the whole-board copy the alert
 * generator watches, and that copy pages the entire table. Twenty deletes were
 * twenty full-board reads on every connected workstation.
 *
 * Collecting the window collapses all of it into **one** pass over the union of
 * the domains, which is the same work as a single event would have caused.
 *
 * ### Why 250ms, and why it is not a debounce
 *
 * The timer is armed by the *first* event of a window and never pushed back, so a
 * continuous stream cannot starve the refresh the way a true debounce can — the
 * flush always happens within a quarter second of the burst starting. 250ms is
 * below the threshold at which a person notices data "arriving late", and well
 * above the gap between two events from the same write.
 *
 * Exported because the test has to advance the clock by exactly this much.
 */
export const REVALIDATE_BATCH_MS = 250;

/**
 * Poll interval used **only while the push channel is down**.
 *
 * The server-sent-events stream is the primary mechanism for noticing another
 * workstation's changes; this is its fallback, not a companion. When the stream
 * is `live` the interval fires and does nothing, because polling alongside a
 * working push channel is pure waste.
 *
 * It still earns its place: if the stream cannot connect — an aggressive proxy,
 * a browser that blocks it, a misconfigured deployment — the app degrades to
 * the Tier 1 behaviour of refreshing on a timer instead of going silently
 * stale. That failure mode is exactly what this whole effort set out to remove.
 */
const DEGRADED_POLL_MS = 60_000;

/**
 * Central revalidation driver.
 *
 * Mounted once, inside the authenticated shell. It owns the two ways the app
 * learns its cached data may be out of date:
 *
 *   1. **The push channel** — one `EventSource` per tab, open for the life of
 *      the session, turning a server-pushed `data-change` into a domain event.
 *   2. **Local triggers** — a domain event from a mutation in this tab,
 *      returning to the tab, regaining connectivity, and the degraded-mode poll.
 *
 * Every path funnels into the stores' `revalidate()`, which never blanks the
 * rendered data. That is what makes it safe for several of them to fire at once.
 *
 * @param isActive `false` while signed out, so a login screen neither polls nor
 *                 holds a stream open.
 */
export function useDataRevalidation(isActive: boolean): void {
  // The push channel's lifetime is the session's lifetime.
  useEffect(() => {
    if (!isActive) return;
    return startEventStream();
  }, [isActive]);

  useEffect(() => {
    if (!isActive) return;

    let lastFocusRevalidateAt = 0;

    const revalidateIfVisible = (force = false) => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (!force && now - lastFocusRevalidateAt < FOCUS_COOLDOWN_MS) return;
      lastFocusRevalidateAt = now;
      revalidateAllDataStores();
    };

    const handleFocus = () => revalidateIfVisible();
    const handleOnline = () => revalidateIfVisible(true);
    const handleVisibilityChange = () => revalidateIfVisible();

    // A domain event is authoritative: it is only emitted after a write
    // committed, here or on another workstation. `force` makes it bypass each
    // store's `staleTime` — otherwise a change pushed one second after a fetch
    // would be discarded for the next fifteen, which is the very staleness this
    // is meant to eliminate.
    //
    // Because `force` skips the one guard that would have rate-limited this, the
    // burst handling has to happen here instead: see `REVALIDATE_BATCH_MS` for
    // why one write produces several events and what that used to cost.
    const pendingDomains = new Set<DataDomain>();
    let flushTimer: number | null = null;

    const flushPendingDomains = () => {
      flushTimer = null;
      if (pendingDomains.size === 0) return;
      const domains = [...pendingDomains];
      // Cleared before the pass, not after: `revalidateDataDomains` only starts
      // fetches, so an event arriving while they run must arm a NEW window rather
      // than be folded into a flush that has already read the set.
      pendingDomains.clear();
      revalidateDataDomains(domains, { force: true });
    };

    const unsubscribe = subscribeToDataChanges((domains) => {
      for (const domain of domains) pendingDomains.add(domain);
      // Armed by the first event only — never reset. A reset would be a true
      // debounce, and a steady trickle of events would then postpone the refresh
      // indefinitely, which is worse than one extra pass.
      if (flushTimer === null) {
        flushTimer = window.setTimeout(flushPendingDomains, REVALIDATE_BATCH_MS);
      }
    });

    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const pollId = window.setInterval(() => {
      if (getRealtimeSnapshot().status !== 'live') revalidateIfVisible();
    }, DEGRADED_POLL_MS);

    return () => {
      unsubscribe();
      /*
       * A pending window is dropped rather than flushed. Unmounting means the
       * session ended (or the shell is gone), so the refresh it would have caused
       * has nothing left to update — and firing it after teardown would refetch
       * stores `resetDataStores()` has just emptied, on behalf of a user who is
       * no longer signed in.
       */
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(pollId);
    };
  }, [isActive]);
}
