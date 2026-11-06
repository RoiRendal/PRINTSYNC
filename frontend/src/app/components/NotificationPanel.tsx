import React from 'react';
import { Bell, Box, PackageSearch, X, CheckCheck, Trash2 } from '../../shared/components/ui/icons';
import { useNotifications, type Notification } from '../providers/NotificationProvider';
import { cn } from '../../shared/lib/cn';

function formatTimeAgo(timestamp: number): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function NotificationIcon({ type }: { type: Notification['type'] }) {
  switch (type) {
    case 'stock':
      return <Box className="h-4 w-4" aria-hidden="true" />;
    case 'order':
      return <PackageSearch className="h-4 w-4" aria-hidden="true" />;
    default:
      return <Bell className="h-4 w-4" aria-hidden="true" />;
  }
}

export const NotificationPanel = React.forwardRef<
  HTMLDivElement,
  { onClose: () => void }
>(({ onClose }, ref) => {
  const {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    dismissNotification,
    clearAll,
  } = useNotifications();

  return (
    /* `surface-panel` deliberately carries no background — a panel is a group and
       is shown by its outline. That is right for a card sitting ON the page, but
       wrong for this one: it floats OVER the page, so with no fill the table
       underneath read straight through it. Floating surfaces keep a fill
       (`surface-modal`, tooltips, this one), and `--app-surface-raised` is the
       token they share. */
    <div
      ref={ref}
      className="animate-menu-in surface-panel app-header-panel absolute top-full z-[100] mt-2 sm:right-0 sm:w-96 rounded-2xl bg-[var(--color-surface-elevation-1)] shadow-elevation-2xl"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-ink-gray-6" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-ink-gray-8">Notifications</h3>
          {unreadCount > 0 && (
            <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-ink-red-8 px-1.5 text-2xs font-regular text-white">
              {unreadCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {notifications.length > 0 && (
            <>
              <button
                type="button"
                onClick={markAllAsRead}
                title="Mark all as read"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-ink-gray-6 hover:bg-[var(--color-surface-gray-2)] hover:text-ink-gray-8"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={clearAll}
                title="Clear all"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-ink-gray-6 hover:bg-[var(--color-surface-gray-2)] hover:text-ink-red-8 dark:hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          )}
          {/*
            Always rendered, unlike the two above: the panel can be empty, and
            without this the only way to dismiss it would be to click outside it.
          */}
          <button
            type="button"
            onClick={onClose}
            title="Close"
            aria-label="Close notifications"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-ink-gray-6 hover:bg-[var(--color-surface-gray-2)] hover:text-ink-gray-8"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* List */}
      <div className="max-h-80 overflow-y-auto scrollbar-hide">
        <>
          {notifications.length === 0 ? (
            <div
              className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center"
            >
              <p className="text-xs font-semibold text-ink-gray-6">No notifications yet</p>
              <p className="text-2xs text-[var(--color-ink-gray-6)]">Alerts for stock and orders appear here.</p>
            </div>
          ) : (
            notifications.map((notification) => (
              <div
                key={notification.id}
                className={cn(
                  'group relative flex gap-3 border-b px-4 py-3 last:border-b-0',
                  notification.read ? 'bg-transparent' : 'bg-[var(--color-surface-gray-2)] dark:bg-[var(--color-surface-gray-2)]'
                )}
              >
                {/*
                  The glyph is bare. It used to sit in a 32px rounded box tinted
                  per notification type — amber for stock, blue for orders, grey
                  for system — which was a frame around an icon plus a second,
                  colour-only cue. The three shapes already tell the types apart,
                  so the tint added nothing and made the list read as a stack of
                  badges. Muted, like the message beside it.
                */}
                <span className="mt-0.5 shrink-0 text-ink-gray-6">
                  <NotificationIcon type={notification.type} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className={cn('text-xs font-medium', notification.read ? 'text-ink-gray-6' : 'text-ink-gray-8')}>
                      {notification.title}
                    </p>
                    <span className="shrink-0 text-2xs text-[var(--color-ink-gray-6)]">
                      {formatTimeAgo(notification.createdAt)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-gray-6">
                    {notification.message}
                  </p>
                </div>
                <div className="flex flex-col gap-1 opacity-0 group-hover:opacity-100">
                  {!notification.read && (
                    <button
                      type="button"
                      onClick={() => markAsRead(notification.id)}
                      title="Mark as read"
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-ink-gray-6 hover:bg-[var(--color-surface-gray-2)] hover:text-ink-gray-8"
                    >
                      <CheckCheck className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => dismissNotification(notification.id)}
                    title="Dismiss"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-ink-gray-6 hover:bg-[var(--color-surface-gray-2)] hover:text-ink-red-8 dark:hover:text-red-300"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))
          )}
        </>
      </div>
    </div>
  );
});

NotificationPanel.displayName = 'NotificationPanel';
