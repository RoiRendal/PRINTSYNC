/**
 * Domain-event batching.
 *
 * A domain event is authoritative, so it bypasses each store's `staleTime`. The
 * thing that used to be wrong is that it did so **once per event**, and one user
 * action produces several events: a sale publishes three domains, the tab that
 * wrote receives its own change back over the event stream, and a bulk delete
 * publishes one event per row. Each of those started its own revalidation pass,
 * and the `orders` pass reads the whole board twice over.
 *
 * So the property under test is not "does it refresh" — it always did. It is
 * **how many passes a burst costs**, and that the batching cannot be used to
 * starve the refresh. The last test is the one that matters most: a steady
 * trickle must still flush on the first window rather than postponing forever,
 * which is the difference between batching and a true debounce.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emitDataChange } from '../../shared/store/dataEvents';
import { REVALIDATE_BATCH_MS, useDataRevalidation } from './useDataRevalidation';

const h = vi.hoisted(() => ({
  revalidateDataDomains: vi.fn(),
  revalidateAllDataStores: vi.fn(),
}));

vi.mock('../stores', () => ({
  revalidateDataDomains: (...args: unknown[]) => h.revalidateDataDomains(...args),
  revalidateAllDataStores: () => h.revalidateAllDataStores(),
}));

/*
 * The push channel is not what this file is about, and starting a real
 * `EventSource` in jsdom would throw. `getRealtimeSnapshot` reports `live` so the
 * degraded-mode poll stays out of the way.
 */
vi.mock('../../shared/realtime/eventStream', () => ({
  startEventStream: () => () => {},
  getRealtimeSnapshot: () => ({ status: 'live' }),
}));

/** Advances past one batching window, inside `act` so React sees any state change. */
function advanceOneWindow(): void {
  act(() => {
    vi.advanceTimersByTime(REVALIDATE_BATCH_MS);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  h.revalidateDataDomains.mockClear();
  h.revalidateAllDataStores.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useDataRevalidation — domain-event batching', () => {
  it('does not refresh on the event itself, but once the window closes', () => {
    renderHook(() => useDataRevalidation(true));

    act(() => {
      emitDataChange('orders');
    });

    // Nothing yet: the window is still open. This is the whole point — acting
    // immediately is what made every event its own pass.
    expect(h.revalidateDataDomains).not.toHaveBeenCalled();

    advanceOneWindow();

    expect(h.revalidateDataDomains).toHaveBeenCalledTimes(1);
    expect(h.revalidateDataDomains).toHaveBeenCalledWith(['orders'], { force: true });
  });

  it('collapses one sale — three domains, emitted twice — into one pass', () => {
    renderHook(() => useDataRevalidation(true));

    // A retail sale: the writing tab emits locally, and the server pushes the
    // same change back to every client including that one.
    act(() => {
      emitDataChange('orders', 'inventory', 'payments');
      emitDataChange('orders', 'inventory', 'payments');
    });

    advanceOneWindow();

    expect(h.revalidateDataDomains).toHaveBeenCalledTimes(1);
    // The union, deduplicated — not six entries.
    expect(h.revalidateDataDomains).toHaveBeenCalledWith(
      ['orders', 'inventory', 'payments'],
      { force: true },
    );
  });

  it('collapses a bulk delete into one pass over the same domain', () => {
    renderHook(() => useDataRevalidation(true));

    // `confirmDeleteSelected` loops the single-row endpoint, so twenty deletes
    // are twenty events. Before batching this was twenty whole-board reads.
    act(() => {
      for (let i = 0; i < 20; i += 1) emitDataChange('orders');
    });

    advanceOneWindow();

    expect(h.revalidateDataDomains).toHaveBeenCalledTimes(1);
    expect(h.revalidateDataDomains).toHaveBeenCalledWith(['orders'], { force: true });
  });

  it('opens a fresh window for a burst that arrives after a flush', () => {
    renderHook(() => useDataRevalidation(true));

    act(() => {
      emitDataChange('orders');
    });
    advanceOneWindow();

    act(() => {
      emitDataChange('customers');
    });
    advanceOneWindow();

    // Two separate bursts are two separate passes; batching must not swallow a
    // change that arrives after the previous window has closed.
    expect(h.revalidateDataDomains).toHaveBeenCalledTimes(2);
    expect(h.revalidateDataDomains).toHaveBeenLastCalledWith(['customers'], { force: true });
  });

  it('still flushes when events keep arriving — the window is not a debounce', () => {
    renderHook(() => useDataRevalidation(true));

    /*
     * An event every 50ms, well inside the 250ms window, for a full second. A
     * resetting debounce would never fire; arming on the first event only means
     * the flush happens at 250ms regardless. Without this test the batching could
     * be "improved" into a starvation bug by moving the timer reset one line.
     */
    act(() => {
      for (let elapsed = 0; elapsed < 1_000; elapsed += 50) {
        emitDataChange('inventory');
        vi.advanceTimersByTime(50);
      }
    });

    // 1,000ms / 250ms = four windows, and never zero.
    expect(h.revalidateDataDomains.mock.calls.length).toBeGreaterThanOrEqual(4);
    for (const [domains] of h.revalidateDataDomains.mock.calls) {
      expect(domains).toEqual(['inventory']);
    }
  });

  it('drops a pending window on unmount instead of refetching after teardown', () => {
    const { unmount } = renderHook(() => useDataRevalidation(true));

    act(() => {
      emitDataChange('orders');
    });
    unmount();

    // Advancing past the window must not reach the stores: the session is over
    // and `resetDataStores()` has already emptied them.
    act(() => {
      vi.advanceTimersByTime(REVALIDATE_BATCH_MS * 2);
    });

    expect(h.revalidateDataDomains).not.toHaveBeenCalled();
  });

  it('ignores events entirely while signed out', () => {
    renderHook(() => useDataRevalidation(false));

    act(() => {
      emitDataChange('orders');
    });
    advanceOneWindow();

    expect(h.revalidateDataDomains).not.toHaveBeenCalled();
  });
});
