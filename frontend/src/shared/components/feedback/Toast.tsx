import { useEffect } from 'react';
import { CheckCircle2, X } from '../ui/icons';

export interface ToastMessage {
  id: number;
  message: string;
}

export function Toast({ toast, onDismiss }: { toast: ToastMessage | null; onDismiss: (id: number) => void }) {
  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => onDismiss(toast.id), 5000);
    return () => window.clearTimeout(timeout);
  }, [toast, onDismiss]);

  if (!toast) return null;

  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-3 z-[120] flex justify-end sm:inset-x-6 sm:bottom-4">
      <div
        key={toast.id}
        role="status"
        aria-live="polite"
        className="pointer-events-auto flex min-h-14 w-full max-w-[min(32rem,100%)] animate-menu-in items-center gap-3 rounded-xl bg-emerald-900 px-4 py-3 text-sm font-semibold text-white shadow-elevation-2xl dark:bg-emerald-950 sm:px-5"
      >
        <CheckCircle2 aria-hidden="true" className="h-5 w-5 shrink-0 text-emerald-300" />
        <span className="min-w-0 flex-1">{toast.message}</span>
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={() => onDismiss(toast.id)}
          className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white/80 transition-colors hover:bg-emerald-800 dark:hover:bg-emerald-900 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
