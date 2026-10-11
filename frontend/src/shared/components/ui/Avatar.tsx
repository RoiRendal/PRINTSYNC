import { cn } from '../../lib/cn';

export type AvatarSize = 'sm' | 'md';

export interface AvatarProps {
  /** The person's full name. Used to derive the initials and the image alt text. */
  name: string;
  /** Public URL of the account's photo, or `null`/`''`/`undefined` when there is none. */
  imageUrl?: string | null;
  /**
   * Box size. `sm` (28px) is the header avatar; `md` (32px) is the staff list,
   * where a 28px box reads small against the row height.
   *
   * ⚠ This is a SIZE, not a mode. Both sizes fall back to initials exactly the
   * same way — see the note below.
   */
  size?: AvatarSize;
  className?: string;
}

/**
 * One renderer for every place an account is shown as a face.
 *
 * It draws the photo when there is one, and the initials box when there is not —
 * **always**, with no "compact" or "hide" variant. Two call sites (the account
 * menu in the app header and the staff list) show the same thing about the same
 * person, so they must not be able to drift into two different renderings of it.
 * A photo is optional, which makes the initials the default state rather than an
 * edge case; hiding them would leave a hole wherever an account has no photo.
 *
 * The geometry — a rounded SQUARE, not a circle — is the app's own: one step up
 * the shared radius ladder (`--radius-card`, 12px) from the 8px
 * `--radius-button`. The fill is the app accent with the contrast-matched ink
 * token, which is what the header avatar already painted before this existed.
 */
export function Avatar({ name, imageUrl, size = 'sm', className }: AvatarProps) {
  /* The house guard: an absent URL arrives as `null`, `undefined` or `''`
     depending on the endpoint, and an `<img src="">` fetches the current page. */
  const hasImage = typeof imageUrl === 'string' && imageUrl.trim().length > 0;

  /* Empty while the session is unknown, and the avatar is a placeholder then —
     so this never has to invent a name. It used to fall back to 'Admin', which
     rendered "AD" for a signed-out visitor. */
  const initials = name
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const sizeClass = size === 'md' ? 'h-8 w-8' : 'h-7 w-7';

  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-card)]',
        sizeClass,
        hasImage
          ? 'bg-[var(--color-surface-gray-2)]'
          : 'bg-surface-gray-10 text-2xs font-regular text-[var(--color-ink-base)]',
        className,
      )}
    >
      {hasImage ? (
        <img src={imageUrl} alt={`${name}'s profile photo`} className="h-full w-full object-cover" />
      ) : (
        <span aria-hidden="true">{initials}</span>
      )}
    </div>
  );
}
