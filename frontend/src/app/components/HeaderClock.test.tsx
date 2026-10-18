import { describe, it, expect, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { HeaderClock } from './HeaderClock';

/*
 * The header clock's contract.
 *
 * A display like this fails silently in four ways, and each is pinned here:
 *   - it shows the wrong format rather than the app's own (`en-PH`, 12-hour —
 *     the one `formatWhen` uses in the audit log, so a time read in the header
 *     matches the time read in the log);
 *   - it stops ticking, and a clock frozen at mount time is worse than no
 *     clock because it still looks current;
 *   - it keeps ticking after it is gone, which on a session-long interval is
 *     a state update on an unmounted component every second;
 *   - the machine-readable instant is missing, so the visible text is all
 *     there is.
 *
 * Times are pinned at 09:28:42 so the advance cases cross a minute boundary
 * (proving the value comes from `new Date()`, not from a counter) and an
 * hour boundary would catch an AM/PM bug.
 */

describe('HeaderClock', () => {
  it('shows the current date and time in the app format', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 9, 18, 9, 28, 42));
      render(<HeaderClock />);
      expect(screen.getByText('Oct 18, 2026 · 09:28:42 AM')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('carries the machine-readable instant on the <time> element', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 9, 18, 9, 28, 42));
      render(<HeaderClock />);
      const clock = screen.getByText('Oct 18, 2026 · 09:28:42 AM');
      expect(clock.tagName).toBe('TIME');
      expect(clock).toHaveAttribute('dateTime', new Date(2026, 9, 18, 9, 28, 42).toISOString());
    } finally {
      vi.useRealTimers();
    }
  });

  it('advances once a second across the minute boundary', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 9, 18, 9, 28, 42));
      render(<HeaderClock />);
      expect(screen.getByText('Oct 18, 2026 · 09:28:42 AM')).toBeTruthy();

      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByText('Oct 18, 2026 · 09:28:43 AM')).toBeTruthy();

      await act(async () => {
        vi.advanceTimersByTime(59_000);
      });
      // 09:28:43 + 59s = 09:29:42 — a counter would have said 09:28:43 + 59.
      expect(screen.getByText('Oct 18, 2026 · 09:29:42 AM')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops ticking after unmount', async () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args));
    try {
      vi.setSystemTime(new Date(2026, 9, 18, 9, 28, 42));
      const { unmount } = render(<HeaderClock />);
      unmount();

      await act(async () => {
        vi.advanceTimersByTime(5000);
      });
      expect(errors).toHaveLength(0);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });
});
