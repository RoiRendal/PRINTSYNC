import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Sidebar } from './AppSidebar';
import { useLocation } from 'react-router-dom';
import { Bell, Check, ChevronLeft, Monitor, Moon, PanelLeft, Sun } from '../../shared/components/ui/icons';
import { useTheme } from '../providers/ThemeProvider';
import { useNotifications } from '../providers/NotificationProvider';
import { NotificationPanel } from '../components/NotificationPanel';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { HeaderClock } from '../components/HeaderClock';
import { cn } from '../../shared/lib/cn';
import { getNavItem, getPageLabel } from '../../shared/constants/navigation';
import { useAuth } from '../../app/stores/useAuthStore';
import { Avatar, Button, Modal, Skeleton } from '../../shared/components/ui';
import { Toast, type ToastMessage } from '../../shared/components/feedback/Toast';

const ThemeIcon: React.FC<{ theme: 'light' | 'dark' | 'system'; isDark: boolean }> = ({ theme, isDark }) => {
  if (theme === 'light') return <Sun className="h-4 w-4" />;
  if (theme === 'dark') return <Moon className="h-4 w-4" />;
  // 'system' — show a neutral monitor icon so the state is unambiguous.
  // Tone the icon with the actual rendered mode for a subtle visual cue.
  return (
    <Monitor
      className={cn(
        'h-4 w-4',
        isDark ? 'text-surface-gray-10' : 'text-ink-gray-8',
      )}
    />
  );
};

/**
 * The application shell: sidebar, header, body.
 *
 * `navLoading` exists so the shell can be drawn BEFORE the session is known —
 * during a session restore the sidebar's links are RBAC-filtered and the account
 * avatar has no name to show, but the frame around them is already decided. The
 * shell therefore renders for real and only its unknowable parts become
 * placeholders, which is what keeps the boot screen from being a second,
 * parallel copy of the layout that could drift away from this one.
 */
export const Layout = ({ children, navLoading = false }: { children: React.ReactNode; navLoading?: boolean }) => {
  const location = useLocation();
  const currentPath = location.pathname;
  /* Resolved through the shared helpers rather than a bare `find`, so a nested
     route reports the page it belongs to. A sub-page that matched nothing here
     used to fall through to the "Dashboard" default below — the header would
     have named the wrong screen outright, and `isPosRoute` would have gone
     false for any child of `/pos` as well. */
  const currentItem = getNavItem(currentPath);
  const currentLabel = getPageLabel(currentPath) || 'Dashboard';
  /* Read off the nav item rather than a hard-coded '/pos' string, so the route
     and the layout that special-cases it cannot drift apart. */
  const isPosRoute = currentItem?.key === 'pos';
  const { theme, setTheme, isDark } = useTheme();
  const { currentUser, logout } = useAuth();
  const { unreadCount } = useNotifications();
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const confirmLogout = async () => {
    setIsLoggingOut(true);
    setLogoutError(null);
    try {
      await logout();
      setIsLogoutConfirmOpen(false);
    } catch {
      setLogoutError('We could not log you out. Check your connection and try again.');
    } finally {
      setIsLoggingOut(false);
    }
  };

  useEffect(() => {
    const showToast = (event: Event) => {
      const toast = (event as CustomEvent<ToastMessage>).detail;
      setToasts((current) => [...current, toast]);
    };
    window.addEventListener('printsync:toast', showToast);
    return () => window.removeEventListener('printsync:toast', showToast);
  }, []);

  const [isDesktop, setIsDesktop] = useState(() => matchMedia('(min-width: 1024px)').matches);
  const [isCollapsed, setIsCollapsed] = useState(() => localStorage.getItem('sidebar-collapsed') === 'true');
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const notificationButton = useRef<HTMLButtonElement>(null);
  const profileButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    localStorage.setItem('sidebar-collapsed', String(isCollapsed));
  }, [isCollapsed]);

  useEffect(() => {
    const query = matchMedia('(min-width: 1024px)');
    const update = () => { setIsDesktop(query.matches); setIsDrawerOpen(false); };
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    const update = () => {
      // Follow the visible area when the keyboard opens without constraining zoom.
      if (viewport.scale !== 1) return;
      root.style.setProperty('--app-viewport-height', viewport.height + 'px');
      root.style.setProperty('--app-viewport-top', viewport.offsetTop + 'px');
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      root.style.removeProperty('--app-viewport-height');
      root.style.removeProperty('--app-viewport-top');
    };
  }, []);

  useEffect(() => {
    setIsDrawerOpen(false);
    setIsProfileOpen(false);
    setIsNotificationsOpen(false);
  }, [currentPath]);

  /* Kept deliberately independent of `isCollapsed`. Collapsed hides the sidebar
     outright (width 0); minimized keeps it on screen as an icon rail — logo plus
     icons, no labels. Remembering the two separately is what lets someone hide
     the sidebar and come back to the width they had chosen. */
  const [isMinimized, setIsMinimized] = useState(() => {
    return localStorage.getItem('sidebar-minimized') === 'true';
  });

  useEffect(() => {
    localStorage.setItem('sidebar-minimized', String(isMinimized));
  }, [isMinimized]);

  /* Whether the page is allowed to fill the window, or is held at
     `--app-page-max-width` and centred.

     This is the one preference here whose DEFAULT is the constrained state, so
     the initialiser reads for `'true'` rather than defaulting to true the way a
     "collapse" flag would. Read inside the initialiser, not in an effect: an
     effect would paint one frame at the wrong width and then jump, and the jump
     is the whole window re-laying out. Same reason `isCollapsed` is written this
     way. Persisted per browser, like `theme` and the two sidebar flags.

     ERPNext keeps the equivalent in `localStorage.container_fullwidth` and
     mirrors it as a `full-width` class on `<body>` (`ui/toolbar/toolbar.js:229`).
     It needs the class because its cap is declared in SCSS across eight files
     with a `body:not(.full-width)` guard. Here there is exactly one consumer, in
     this component, so a piece of state is the whole mechanism — no document
     class, no context, nothing to keep in sync. */
  const [isFullWidth, setIsFullWidth] = useState(() => {
    return localStorage.getItem('content-full-width') === 'true';
  });

  useEffect(() => {
    localStorage.setItem('content-full-width', String(isFullWidth));
  }, [isFullWidth]);

  /* The header row and page body share the same content cap. The shell header
     border remains full width. `/pos` fills the available column, so only the
     other pages use the page-width cap. */
  const capClass = isPosRoute || isFullWidth ? 'max-w-none' : 'mx-auto max-w-[var(--app-page-max-width)]';

  /* The block the sidebar and the header live in, and therefore the one thing
     that decides whether the application is a bounded column or the window.

     It has to answer to `isFullWidth` as well, and that is not obvious: once the
     block is capped at `--app-shell-max-width`, the room left for the page is
     exactly `--app-page-max-width`, so the inner cap can never bind and "Full
     width" would appear to do nothing at all. Measured at 2560 before this was
     wired: the body was 1280 with the preference on and 1280 with it off.

     `/pos` is NOT exempt here, unlike `capClass` below. The till is exempt from
     the PAGE limit — it should fill whatever room it has — but the sidebar is
     the anchor of this layout, and letting the block open up for the till would
     slide it 528px sideways on a wide screen every time someone walked to the
     till and back. */
  const shellCapClass = isFullWidth ? 'max-w-none' : 'max-w-[var(--app-shell-max-width)]';

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest('#user-profile-trigger')) {
        setIsProfileOpen(false);
      }
      if (!target.closest('#notification-trigger')) {
        setIsNotificationsOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (isNotificationsOpen) {
        setIsNotificationsOpen(false);
        notificationButton.current?.focus();
      } else if (isProfileOpen) {
        setIsProfileOpen(false);
        profileButton.current?.focus();
      }
    };
    if (isProfileOpen || isNotificationsOpen) {
      window.addEventListener('click', handleClickOutside);
      window.addEventListener('keydown', handleEscape);
    }
    return () => {
      window.removeEventListener('click', handleClickOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [isProfileOpen, isNotificationsOpen]);

  const toggleCollapse = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (isDesktop) setIsCollapsed(value => !value);
    else {
      // WebKit does not focus a button on click. The dialog restores this trigger.
      event.currentTarget.focus({ preventScroll: true });
      setIsDrawerOpen(value => !value);
    }
  };
  const sidebarLabel = isDesktop ? (isCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar') : 'Open navigation';

  /* The header avatar's initials used to be computed here. They live in `Avatar`
     now, which is the one place that derives them — so the account menu and the
     staff list cannot render the same person two different ways. */
  return (
    /* The window, and one block inside it.
     *
     * The block is what the width limit now applies to, so the sidebar and the
     * header are bounded with the content instead of being stranded at the two
     * far edges of a wide monitor. `justify-center` centres it; `w-full` lets it
     * fill anything narrower than the ceiling, so below `--app-shell-max-width`
     * this is the same full-bleed layout it has always been.
     *
     * `relative` is on the BLOCK, not just the window, because the sidebar's
     * mobile drawer is absolutely positioned — it has to measure from the
     * block's left edge, or on a wide screen the drawer would open 528px away
     * from the column it belongs to.
     *
     * The block keeps no background of its own. The window behind it is already
     * `--color-surface-base`, so the margin reads as the page rather than as a
     * card floating on it; the only visible edge is the sidebar's own tint
     * starting where it now starts. */
    <div className="app-shell relative flex w-full justify-center overflow-hidden bg-[var(--color-surface-base)] text-[var(--color-ink-gray-8)] font-sans">
      <Toast toasts={toasts} onDismiss={dismissToast} />
      <Modal
        isOpen={isLogoutConfirmOpen}
        onClose={() => {
          setIsLogoutConfirmOpen(false);
          setLogoutError(null);
        }}
        dismissible={!isLoggingOut}
        title="Log out?"
        maxWidth="max-w-sm"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setIsLogoutConfirmOpen(false);
                setLogoutError(null);
              }}
              disabled={isLoggingOut}
              data-autofocus
            >
              Cancel
            </Button>
            <Button type="button" variant="danger" isLoading={isLoggingOut} onClick={() => void confirmLogout()}>
              Log out
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-ink-gray-8">Are you sure you want to log out of PRINTSYNC?</p>
          {logoutError && <p role="alert" className="text-sm text-ink-red-8">{logoutError}</p>}
        </div>
      </Modal>
      <div className={cn('relative flex h-full w-full', shellCapClass)}>
      {isDesktop ? (
        <Sidebar
          isCollapsed={isCollapsed}
          isMinimized={isMinimized}
          isNavLoading={navLoading}
          onToggleMinimize={() => setIsMinimized(value => !value)}
          className={isCollapsed ? "hidden" : undefined}
        />
      ) : (
        <Modal isOpen={isDrawerOpen} onClose={() => setIsDrawerOpen(false)} title="Navigation" placement="start">
          <Sidebar
            isCollapsed={false}
            isMinimized={false}
            isNavLoading={navLoading}
            onNavigate={() => setIsDrawerOpen(false)}
            className="min-h-0 grow border-r-0"
          />
        </Modal>
      )}

      {/* Right column — header and content, stacked top to bottom. */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Global header: the current page and live connection state lead the
            row; account and display controls stay on the right. */}
        <header className="relative z-[60] flex min-h-12 shrink-0 items-center border-b border-[var(--color-outline-gray-2)] bg-[var(--color-surface-base)] px-3 lg:px-5 xl:px-6">
          {/* The bar spans its column; the ROW inside it is what takes the cap,
              so the page title and the controls land on the same two edges
              as the page card below. Capping the bar itself would have cut the
              rule short of the window, which reads as a broken border rather
              than as a narrow page.

              This is also what keeps the two aligned when the sidebar is
              collapsed or minimized: both the header row and the page card are
              1280px centred in the same column, so they move together. */}
          <div className={cn('flex w-full items-center justify-between', capClass)}>
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <Button
                size="icon"
                variant="ghost"
                onClick={toggleCollapse}
                title={sidebarLabel}
                aria-label={sidebarLabel}
                aria-expanded={isDesktop ? !isCollapsed : isDrawerOpen}
                aria-haspopup={isDesktop ? undefined : 'dialog'}
                className="shrink-0 rounded-full text-ink-gray-6 hover:text-ink-gray-8"
              >
                {(!isDesktop || isCollapsed) ? <PanelLeft className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
              </Button>
              <h1 className="min-w-0 truncate text-lg font-semibold text-ink-gray-8 sm:text-xl">{currentLabel}</h1>
              <ConnectionStatus className="shrink-0 text-[11px] sm:text-2xs" />
            </div>
            <div className="flex shrink-0 items-center gap-0 sm:gap-2">
            {/* The clock leads the cluster so it sits beside the page's own
                name, not lost among the buttons to its right. It is the one
                item here that is information rather than a control, so it
                takes the ordinary text colour and no hover treatment. */}
            <div className="hidden sm:block"><HeaderClock /></div>
            {/*
              The native `title` is the only hover text here, deliberately.
              This button used to carry both it and a `Tooltip` wrapper, so
              hovering drew two boxes stacked on each other — one styled, one
              not — which is worse than either alone. Native `title` is what
              every table cell now uses, and the accessible name already spells
              the action out in full, so the wrapper was the one to drop.
            */}
            <details className="relative">
              <summary aria-label={`Theme: ${theme}`} className="flex cursor-pointer list-none items-center justify-center gap-1 rounded px-1 py-1 text-sm text-ink-gray-8 focus-visible:outline focus-visible:outline-2">
                <ThemeIcon theme={theme} isDark={isDark} /><span className="hidden sm:inline">Theme</span>
              </summary>
              <div className="absolute right-0 z-50 mt-2 min-w-32 rounded-[var(--radius-card)] border bg-surface-elevation-1 p-1 shadow-elevation-sm">
                {(['light', 'dark', 'system'] as const).map(option => <Button key={option} variant="ghost" fullWidth aria-pressed={theme === option} onClick={event => { setTheme(option); event.currentTarget.closest('details')?.removeAttribute('open'); }}>{option === 'light' ? 'Light' : option === 'dark' ? 'Dark' : 'Use system'}</Button>)}
              </div>
            </details>
            <div
              id="notification-trigger"
              className="sm:relative"
            >
              <Button
                size="icon"
                variant="ghost"
                ref={notificationButton}
                onClick={() => { setIsNotificationsOpen(value => !value); setIsProfileOpen(false); }}
                aria-label="Notifications"
                aria-expanded={isNotificationsOpen}
                className="relative rounded-full text-ink-gray-6 hover:text-ink-gray-8"
              >
                <Bell className="h-4 w-4" />
                {/* The count used to sit at `right-1.5 top-1.5` at 16px square —
                    which is the exact 16px box the bell occupies inside this 28px
                    button, so it covered the icon outright rather than annotating
                    it. It now hangs off the button's top-right corner (negative
                    offsets) and is a step smaller, so only its own corner meets
                    the bell's box. `px-0.5` is deliberate: at `px-1` the "9+"
                    label alone widens the pill back across the icon. */}
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full border border-white bg-ink-red-8 px-0.5 text-2xs font-regular text-white dark:border-zinc-950">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </Button>
              {isNotificationsOpen && <NotificationPanel onClose={() => { setIsNotificationsOpen(false); notificationButton.current?.focus(); }} />}
            </div>

            <div
              id="user-profile-trigger"
              className="sm:relative"
            >
              {/* Just the avatar now — no pill, no border, no name beside it.
                  The name was the button's only accessible text, so it is carried
                  over into `aria-label`: without it the control would announce as
                  a bare "button" to a screen reader. The pill's old hover fill is
                  gone with the pill, because the avatar is opaque and would have
                  hidden it anyway; what is left to signal the control is the
                  pointer cursor, the press animation, and the focus ring.

                  With no session there is no name to show, so the whole control
                  is replaced by a placeholder. The old `?? 'Admin'` fallback drew
                  a confident "AD" — and opened a menu naming a user — for a
                  session that had not been established yet. */}
              {!currentUser ? (
                <Skeleton className="h-7 w-7 rounded-[var(--radius-card)]" />
              ) : (
                <button
                  type="button"
                  className="flex cursor-pointer items-center rounded-[var(--radius-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-gray-10 active:scale-[0.98]"
                  ref={profileButton}
                  onClick={() => { setIsProfileOpen(value => !value); setIsNotificationsOpen(false); }}
                  aria-expanded={isProfileOpen}
                  aria-label={`Account menu for ${currentUser.name}`}
                >
                  {/* The shared renderer: the photo when the account has one, the
                      initials box otherwise. The button wrapper matches the
                      `--radius-card` corner so the focus ring hugs the avatar's own
                      corners instead of cutting across them. */}
                  <Avatar name={currentUser.name} imageUrl={currentUser.imageUrl} size="sm" />
                </button>
              )}

              {isProfileOpen && (
                <div
                  /* Same fix as the notification panel: `surface-panel` has no
                     background of its own, which is correct for a card on the
                     page and wrong for a menu floating over it. */
                  className="animate-menu-in surface-panel app-header-panel absolute top-full z-[100] mt-2 sm:right-0 sm:w-64 rounded-2xl bg-[var(--color-surface-elevation-1)] py-1 shadow-elevation-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                    <div className="border-b px-4 py-3">
                      <div className="mb-2 sm:hidden"><HeaderClock /></div>
                      <p className="text-sm font-regular leading-tight text-ink-gray-8">
                        {currentUser?.name ?? 'Admin'}
                      </p>
                      <p className="mt-1 text-2xs font-semibold text-ink-gray-6">
                        {(currentUser?.role ?? 'admin').replace(/_/g, ' ')}
                      </p>
                      {/* `truncate` is load-bearing: the panel is a fixed 256px,
                          and an address can be longer than that. Rendered only
                          when there is one, so the block does not leave a blank
                          line for a session that has no email. */}
                      {currentUser?.email && (
                        <p className="mt-1 truncate text-2xs text-[var(--color-ink-gray-6)]" title={currentUser.email}>
                          {currentUser.email}
                        </p>
                      )}
                    </div>
                    {/* The width control, where ERPNext puts it too (its
                        "Toggle Full Width" is a standard Navbar Item in this
                        same dropdown).

                        Labelled with the STATE, not an imperative. ERPNext says
                        "Toggle Full Width", which names the verb and never says
                        which way it is set — you have to click it to find out,
                        and clicking is also what changes it. Here the row reads
                        "Full width" and carries a tick when it is on, so it can
                        be read without being used. `aria-pressed` is what
                        carries that state to a screen reader; the menu is not
                        `role="menu"`, so the checkbox roles would be invalid
                        without a larger refactor.

                        Closes the menu on click. Nothing here did that before
                        because the only item was Logout, which navigates away. */}
                    <button
                      type="button"
                      aria-pressed={isFullWidth}
                      onClick={() => {
                        setIsFullWidth((full) => !full);
                        setIsProfileOpen(false);
                      }}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-semibold text-ink-gray-8 hover:bg-[var(--color-surface-gray-2)]"
                    >
                      <span>Full width</span>
                      {isFullWidth && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileOpen(false);
                        setLogoutError(null);
                        setIsLogoutConfirmOpen(true);
                      }}
                      /* `text-ink-red-8` (#ff3b30) measured 3.55:1 at rest on the
                         raised panel and 3.01:1 on the red hover tint — and 3.93 /
                         3.37 in dark. This label is 12px, so it needs the full
                         4.5:1, not the 3:1 large-text allowance. red-700 / red-300
                         measure 6.42 / 5.45 and 7.26 / 6.24 (browser-resolved). */
                      className="w-full cursor-pointer border-t px-4 py-2.5 text-left text-xs font-semibold text-ink-red-8 hover:bg-[var(--color-surface-red-2)]"
                    >
                      Logout
                    </button>
                </div>
              )}
            </div>
            </div>
          </div>
        </header>

        {/* Main Content Area. The body keeps its responsive inset below the
            header.

            The page frame's outline and its paired lift came out at the Boss's
            request (2026-10-19): the Phase 2 doctrine refuses a lone lift with
            no outline, so the two went together and the content area is now
            unframed on every page. The section keeps its surface fill and
            radius, but no longer draws an edge. `/pos` was already unframed —
            it is a till that fills whatever height is left and never scrolls as
            a page, because a cashier's panels (catalog, cart, totals) have to
            stay put while only the lists inside them move. The gutter stays
            12 / 20 / 24 either way. */}
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden bg-transparent">
          {isPosRoute ? (
            <div className="min-h-0 flex-1 p-3 pt-2 lg:p-5 lg:pt-2 xl:p-6 xl:pt-2">
              {children}
            </div>
          ) : (
            <div className="scrollbar-thin flex-1 overflow-y-auto p-3 pt-2 lg:p-5 lg:pt-2 xl:p-6 xl:pt-2">
              {/* The cap goes straight on the section. The body's inset is
                  padding on this scroll container (`p-3 lg:p-5 xl:p-6`), so
                  the section has no margin of its own for `mx-auto` to fight
                  with. Keep this section directly inside the scroll container:
                  `min-h-full` below is a percentage, and it resolves against the scroll
                  container's definite height. An auto-height div in between
                  would break the chain and the section would stop filling the
                  viewport when the page is short. */}
              <section
                className={cn(
                  'min-h-full rounded-[1.5rem] bg-[var(--color-surface-base)] p-3 lg:p-4',
                  capClass,
                )}
              >
                {children}
              </section>
            </div>
          )}
        </main>
      </div>
      </div>
    </div>
  );
};
