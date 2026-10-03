import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/*
  ⚠ ORDER MATTERS for line-height, and when it is wrong it fails SILENTLY.

  tailwind-merge treats a `text-*` SIZE class as a shorthand that also sets line-height —
  Tailwind's own `text-lg` does set both — so it declares `font-size` to conflict with
  `leading`. The conflict is directional: a LATER font-size drops an EARLIER `leading`.

      cn('leading-4 text-md')   ->  leading-4 is DROPPED; line-height falls back to normal
      cn('text-md leading-4')   ->  both survive

  So always write `leading-*` AFTER `text-*`.

  This cost a real bug (2026-10-03). The filter chips were written
  `px-3 py-[5px] leading-4 text-md`, the `leading-4` vanished, and they rendered 32px
  instead of the 26px ERPNext pill they were meant to match. Nothing warns and nothing
  errors — the class is simply not in the DOM, so reading the source says it is there while
  reading the browser says it is not. Check the COMPUTED value, not the class list.

  (`!` does not help here; it changes the key rather than the conflict. The existing `!`
  workaround in `Input.tsx` is for a different tailwind-merge quirk.)
*/
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
