import { cn } from '../../../shared/lib/cn';
import { estimatePasswordStrength, type PasswordStrengthBand } from '../utils/passwordStrength';

/**
 * The four-segment meter shown under the password field.
 *
 * ### Why the number is in words and the bar is decorative
 *
 * The bar alone is not readable: four coloured segments carry no meaning to
 * anybody using a screen reader, and barely more to somebody who cannot tell
 * `lime-500` from `green-600` on a dim shop monitor. So the label carries the
 * meaning and the bar is `aria-hidden` — a picture of the label, not a second
 * channel.
 *
 * ### Why the colours are not `--app-*`
 *
 * The strength band is the one place in the app that needs a four-step ramp, and
 * `--app-*` has no ramp — it has `accent` and `danger` and nothing in between.
 * The red end does reuse the decision made for the logout label: `text-app-danger`
 * (#ff3b30) measures 3.55:1, under the 4.5:1 this 12px text needs, so the label
 * uses `red-700` / `red-300` instead. The fills are backgrounds rather than text
 * and are held to no ratio, but they follow the same ramp so the two agree.
 */

const FILL_CLASS: Record<PasswordStrengthBand, string> = {
  'very-weak': 'bg-red-600',
  weak: 'bg-orange-500',
  fair: 'bg-lime-500',
  strong: 'bg-green-600',
};

const LABEL_CLASS: Record<PasswordStrengthBand, string> = {
  'very-weak': 'text-red-700 dark:text-red-300',
  weak: 'text-orange-700 dark:text-orange-300',
  fair: 'text-lime-700 dark:text-lime-300',
  strong: 'text-green-700 dark:text-green-300',
};

const TRACK_CLASS = 'bg-zinc-200 dark:bg-zinc-700';

const SEGMENTS = [0, 1, 2, 3];

export function PasswordStrengthMeter({ password }: { password: string }) {
  const strength = estimatePasswordStrength(password);

  return (
    <div className="mt-2 flex items-center gap-2">
      <div className="flex flex-1 gap-1" aria-hidden="true">
        {SEGMENTS.map((index) => (
          <span
            key={index}
            className={cn('h-1 flex-1 rounded-full', index < strength.score ? FILL_CLASS[strength.band] : TRACK_CLASS)}
          />
        ))}
      </div>
      <span className={cn('text-xs', LABEL_CLASS[strength.band])}>{strength.label}</span>
    </div>
  );
}
