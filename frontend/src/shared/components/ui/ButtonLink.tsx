import { Link, type LinkProps } from 'react-router-dom';
import { cn } from '../../lib/cn';

type ButtonLinkProps = Omit<LinkProps, 'className'> & { className?: string };

/** A router link styled as the shared secondary button. */
export function ButtonLink({ className, ...props }: ButtonLinkProps) {
  return (
    <Link
      className={cn(
        'inline-flex h-[29px] cursor-pointer items-center justify-center gap-2 rounded-[var(--radius-button)] bg-[var(--color-surface-gray-2)] px-2 text-sm font-regular tracking-[0.02em] text-ink-gray-8 transition-colors duration-fast hover:bg-[var(--color-surface-gray-3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)] focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-zinc-950',
        className,
      )}
      {...props}
    />
  );
}
