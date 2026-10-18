import { useEffect, useState } from 'react';

/**
 * The current date and time, ticking once a second.
 *
 * Staff run against pickup deadlines and quote times to customers ("ready by
 * 3 PM"), and every timestamp the app shows is read against "now" — but until
 * now there was no "now" anywhere in the product. Seeing it meant looking at
 * the system tray, a phone, or another window, which is exactly the kind of
 * context switch a counter workstation should not need.
 *
 * Three deliberate choices:
 *
 * - **Seconds are shown, and it ticks for real.** The point is a clock staff
 *   can trust at a glance, and a minute-resolution display that is silently
 *   47 seconds stale reads as broken. A live second proves the display works.
 * - **No live region.** The text updates every second; `aria-live` would make
 *   a screen reader speak the time once per second forever, which is worse
 *   than useless. The `<time>` element still carries the machine-readable
 *   instant (`dateTime`), so the value is available when it is navigated to.
 * - **The interval lives here, not in the shell.** `AppLayout` renders for
 *   the whole session, so a clock ticking there would re-render the entire
 *   shell every second — sidebar, toolbar and page included. The state is
 *   local to this component, so the one-second re-render costs one line of
 *   text. `new Date()` is read inside the callback rather than accumulated,
 *   so a throttled background tab self-corrects the moment it wakes up.
 *
 * The format is the app's own (`en-PH`, 12-hour) — the same one
 * `formatWhen` uses in the audit log, so a time read here matches the time
 * read there. `tabular-nums` is load-bearing: without it the digits reflow
 * sideways every second as proportional figures swap widths.
 */
export function HeaderClock() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const dateLabel = now.toLocaleDateString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
  const timeLabel = now.toLocaleTimeString('en-PH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  return (
    <time
      dateTime={now.toISOString()}
      className="select-none whitespace-nowrap text-xs font-regular tabular-nums text-ink-gray-8"
    >
      {dateLabel} · {timeLabel}
    </time>
  );
}
