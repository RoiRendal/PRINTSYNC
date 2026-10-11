import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

interface EmptyStateProps {
  title: string;
  message?: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  message,
  action,
  className = '',
}: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 text-center text-app-text-muted', className)}>
      {/*
        No glyph above the sentence. These states used to lead with an icon — an
        Inbox, a Package, an image frame — but each one only restated the words
        under it, so the copy carries the message on its own now.
      */}
      <div className="space-y-1">
        <p className="text-xs font-semibold text-app-ink">{title}</p>
        {message && <p className="max-w-sm text-xs leading-relaxed text-app-text-muted">{message}</p>}
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
