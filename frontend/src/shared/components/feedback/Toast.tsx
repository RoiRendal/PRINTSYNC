import { useEffect } from 'react';
import { AlertCircle, CheckCircle2, X } from '../ui/icons';

export interface ToastMessage {
  id: number;
  message: string;
  variant?: 'success' | 'error';
}

function ToastItem({ toast, onDismiss }: { toast: ToastMessage; onDismiss: (id: number) => void }) {
  const isError = toast.variant === 'error';
  useEffect(() => {
    const timeout = window.setTimeout(() => onDismiss(toast.id), 5000);
    return () => window.clearTimeout(timeout);
  }, [toast.id, onDismiss]);

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className={`pointer-events-auto flex min-h-14 w-full max-w-[min(32rem,100%)] shrink-0 animate-menu-in items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-elevation-2xl sm:px-5 ${isError ? 'bg-red-800 dark:bg-red-950' : 'bg-emerald-900 dark:bg-emerald-950'}`}
    >
      {isError
        ? <AlertCircle aria-hidden="true" className="h-5 w-5 shrink-0 text-red-200" />
        : <CheckCircle2 aria-hidden="true" className="h-5 w-5 shrink-0 text-emerald-300" />}
      <span className="min-w-0 flex-1">{toast.message}</span>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => onDismiss(toast.id)}
        className={`-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white/80 transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${isError ? 'hover:bg-red-700 dark:hover:bg-red-900' : 'hover:bg-emerald-800 dark:hover:bg-emerald-900'}`}
      >
        <X aria-hidden="true" className="h-4 w-4" />
      </button>
    </div>
  );
}

export function Toast({ toasts, onDismiss }: { toasts: ToastMessage[]; onDismiss: (id: number) => void }) {
  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-3 z-[120] flex max-h-[calc(100dvh-1.5rem)] flex-col items-end justify-end gap-3 overflow-y-auto sm:inset-x-6 sm:bottom-4 sm:max-h-[calc(100dvh-2rem)]">
      {toasts.map((toast) => <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />)}
    </div>
  );
}
