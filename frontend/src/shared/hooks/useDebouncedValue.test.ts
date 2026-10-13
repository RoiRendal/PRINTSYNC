import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useDebouncedValue } from './useDebouncedValue';

/*
 * The pause between typing and asking the server.
 *
 * What it has to guarantee, in order of how badly each would hurt:
 *   - the value the reader finished typing is what gets sent (not an earlier
 *     keystroke, which would show results for a word they abandoned);
 *   - intermediate keystrokes are never sent at all — that is the point;
 *   - the first value is returned immediately, so a term that arrives already
 *     set does not sit blank for the length of the pause;
 *   - the timer is cleared on unmount, so a component that goes away mid-typing
 *     cannot set state after it is gone.
 */
describe('useDebouncedValue', () => {
  it('returns the first value immediately', () => {
    const { result } = renderHook(() => useDebouncedValue('restock', 400));
    expect(result.current).toBe('restock');
  });

  it('holds the previous value until the pause elapses, then follows', async () => {
    vi.useFakeTimers();
    try {
      const { result, rerender } = renderHook(
        ({ value }: { value: string }) => useDebouncedValue(value, 400),
        { initialProps: { value: '' } },
      );

      rerender({ value: 'restock' });
      expect(result.current).toBe('');

      await act(async () => {
        vi.advanceTimersByTime(399);
      });
      expect(result.current).toBe('');

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(result.current).toBe('restock');
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends only the final value when keystrokes arrive in quick succession', async () => {
    vi.useFakeTimers();
    try {
      const { result, rerender } = renderHook(
        ({ value }: { value: string }) => useDebouncedValue(value, 400),
        { initialProps: { value: '' } },
      );

      for (const value of ['r', 're', 'res', 'rest', 'resto', 'restock']) {
        rerender({ value });
        await act(async () => {
          vi.advanceTimersByTime(50);
        });
      }
      await act(async () => {
        vi.advanceTimersByTime(400);
      });

      // Every keystroke replaced the pending one; only the last was published.
      expect(result.current).toBe('restock');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not set state after unmount', async () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args));
    try {
      const { rerender, unmount } = renderHook(
        ({ value }: { value: string }) => useDebouncedValue(value, 400),
        { initialProps: { value: '' } },
      );

      rerender({ value: 'restock' });
      unmount();

      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(errors).toHaveLength(0);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });
});
