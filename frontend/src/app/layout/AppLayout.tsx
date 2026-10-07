import React, { useState, useEffect } from 'react';
import { Sidebar } from './AppSidebar';
import { useLocation } from 'react-router-dom';
import { Bell, ChevronLeft, Monitor, Moon, PanelLeft, Sun } from '../../shared/components/ui/icons';
import { useTheme } from '../providers/ThemeProvider';
import { useNotifications } from '../providers/NotificationProvider';
import { NotificationPanel } from '../components/NotificationPanel';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { cn } from '../../shared/lib/cn';
import { NAV_ITEMS } from '../../shared/constants/navigation';
import { useAuth } from '../../app/stores/useAuthStore';
import { useBusinessBranding } from '../providers/BusinessBrandingProvider';
import { Button, Skeleton } from '../../shared/components/ui';

const NEXT_THEME_LABEL: Record<'light' | 'dark' | 'system', string> = {
  light: 'Dark',
  dark: 'System',
  system: 'Light',
};

const ThemeIcon: React.FC<{ theme: 'light' | 'dark' | 'system'; isDark: boolean }> = ({ theme, isDark }) => {
  if (theme === 'light') return <Sun className="h-4 w-4" />;
  if (theme === 'dark') return <Moon className="h-4 w-4" />;
  // 'system' — show a neutral monitor icon so the state is unambiguous.
  // Tone the icon with the actual rendered mode for a subtle visual cue.
  return (
    <Monitor
      className={cn(
        'h-4 w-4',
        isDark ? 'text-app-accent' : 'text-app-ink',
      )}
    />
  );
};

/**
 * The application shell: sidebar, header, page toolbar, body.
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
  const currentItem = NAV_ITEMS.find(item => item.path === currentPath);
  const currentLabel = currentItem?.label || 'Dashboard';
  /* Read off the nav item rather than a hard-coded '/pos' string, so the route
     and the layout that special-cases it cannot drift apart. */
  const isPosRoute = currentItem?.key === 'pos';
  const { theme, toggleTheme, isDark } = useTheme();
  const { currentUser, logout } = useAuth();
  const { businessDisplayName } = useBusinessBranding();
  const { unreadCount } = useNotifications();
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);

  const [isCollapsed, setIsCollapsed] = useState(() => {
    const saved = localStorage.getItem('sidebar-collapsed');
    // Default to collapsed (isCollapsed = true) on small screens if not explicitly saved
    if (saved === null && typeof window !== 'undefined' && window.innerWidth < 1024) {
      return true;
    }
    return saved === 'true';
  });

  useEffect(() => {
    localStorage.setItem('sidebar-collapsed', String(isCollapsed));
  }, [isCollapsed]);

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

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 1024) {
        setIsCollapsed(true);
      } else {
        setIsCollapsed(false);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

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
    if (isProfileOpen || isNotificationsOpen) {
      window.addEventListener('click', handleClickOutside);
    }
    return () => window.removeEventListener('click', handleClickOutside);
  }, [isProfileOpen, isNotificationsOpen]);

  const toggleCollapse = () => setIsCollapsed(!isCollapsed);
  const toggleMinimize = () => setIsMinimized(!isMinimized);
  const closeSidebar = () => {
    if (window.innerWidth < 1024) {
      setIsCollapsed(true);
    }
  };

  /* Empty while the session is unknown, and the avatar is a placeholder then —
     so this never has to invent a name. It used to fall back to 'Admin', which
     rendered "AD" for a signed-out visitor. */
  const initials = (currentUser?.name ?? '')
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    /* One row, two columns: the sidebar owns the entire left edge for the full
       height of the window, and everything else stacks in the column to its
       right. The flex default `align-items: stretch` is what makes the sidebar
       reach from the top of the window to the bottom — it is never given a
       height of its own.

       `mx-auto` + `max-w-[var(--app-content-max-width)]` is the ERPNext
       stretch limit. On a wide monitor the desk stops growing at 1290px and
       centres, exactly as ERPNext's `.container` does; below that width the
       `max-width` never binds and this is the same full-bleed shell it always
       was. The cap sits on THIS row rather than on the content column on
       purpose — in ERPNext the sidebar lives inside `.container.page-body`
       (`ui/page.html`), so the sidebar centres along with the content instead
       of being pinned to the window's left edge. The gutters either side are
       painted by `html`/`body`, which already carry the same
       `var(--app-surface)` fill, so nothing new has to be drawn behind it. */
    <div className="relative mx-auto flex h-screen w-full max-w-[var(--app-content-max-width)] overflow-hidden bg-[var(--app-surface)] text-[var(--app-text)] font-sans dark:text-zinc-100">
      {/* Left sidebar — full height, and the home of the business LOGO (the name
          now lives in the top header's left). On small screens it becomes an
          overlay drawer. It has to sit ABOVE the header (`z-[70]` vs the header's
          `z-[60]`): the drawer starts at y=0 and spans the top of the window, and
          the header spans the full width, so at a lower z the header would paint
          over the drawer's logo block — the top 48px of the sidebar. On `lg` and
          up the sidebar is `static`, so this z-index does not apply and the two
          never overlap horizontally. */}
      <Sidebar
        isCollapsed={isCollapsed}
        isMinimized={isMinimized}
        isNavLoading={navLoading}
        onToggleMinimize={toggleMinimize}
        onNavigate={closeSidebar}
        className={cn(
          'absolute bottom-0 left-0 top-0 z-[70] lg:static',
          isCollapsed && 'hidden lg:flex',
        )}
      />
      {!isCollapsed && (
        <div
          className="absolute inset-0 z-40 bg-[var(--app-scrim)] lg:hidden"
          onClick={toggleCollapse}
        />
      )}

      {/* Right column — header, page toolbar and content, stacked top to bottom. */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Global Top Header. The business NAME now lives on the left here; the
            business LOGO stays in the sidebar. The bar carries the name on the
            left and the global controls on the right, so it is a justified row
            rather than the old right-only one. */}
        <header className="relative z-[60] flex h-12 shrink-0 items-center justify-between border-b border-[var(--app-border-frame)] bg-[var(--app-surface)] px-3 lg:px-5 xl:px-6">
          <div className="flex min-w-0 items-center">
            <span
              className="truncate text-sm font-semibold text-app-ink dark:text-zinc-100"
              title={businessDisplayName}
            >
              {businessDisplayName}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {/*
              The native `title` is the only hover text here, deliberately.
              This button used to carry both it and a `Tooltip` wrapper, so
              hovering drew two boxes stacked on each other — one styled, one
              not — which is worse than either alone. Native `title` is what
              every table cell now uses, and the accessible name already spells
              the action out in full, so the wrapper was the one to drop.
            */}
            <Button
              size="icon"
              variant="ghost"
              onClick={toggleTheme}
              title={`Theme: ${theme}. Click to switch to ${NEXT_THEME_LABEL[theme]}.`}
              aria-label={`Theme is ${theme}. Activate to switch to ${NEXT_THEME_LABEL[theme]}.`}
              className="rounded-full text-app-text-muted hover:text-app-ink dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              <ThemeIcon theme={theme} isDark={isDark} />
            </Button>
            <div
              id="notification-trigger"
              className="relative"
              onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}
            >
              <Button
                size="icon"
                variant="ghost"
                aria-label="Notifications"
                aria-expanded={isNotificationsOpen}
                className="relative rounded-full text-app-text-muted hover:text-app-ink dark:text-zinc-400 dark:hover:text-zinc-100"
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
                  <span className="absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full border border-white bg-app-danger px-0.5 text-2xs font-regular text-white dark:border-zinc-950">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </Button>
              {isNotificationsOpen && <NotificationPanel onClose={() => setIsNotificationsOpen(false)} />}
            </div>

            <div
              id="user-profile-trigger"
              className="relative"
              onClick={() => setIsProfileOpen(!isProfileOpen)}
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
                  className="flex cursor-pointer items-center rounded-[var(--radius-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-app-accent active:scale-[0.98]"
                  aria-expanded={isProfileOpen}
                  aria-label={`Account menu for ${currentUser.name}`}
                >
                  {/* A rounded SQUARE, not a circle — one step up the shared radius
                      ladder (`--radius-card`, 12px) from the 8px `--radius-button`,
                      which is a little soft for a 28px box while still reading as
                      the same family as Button/Input rather than a one-off. The
                      button wrapper matches it so the focus ring hugs the avatar's
                      own corners instead of cutting across them. */}
                  <div className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-card)] bg-app-accent text-2xs font-regular text-[var(--app-accent-ink)]">
                    {initials}
                  </div>
                </button>
              )}

              {isProfileOpen && (
                <div
                  /* Same fix as the notification panel: `surface-panel` has no
                     background of its own, which is correct for a card on the
                     page and wrong for a menu floating over it. */
                  className="surface-panel absolute right-0 top-full z-[100] mt-2 w-64 overflow-hidden rounded-2xl bg-[var(--app-surface-raised)] py-1"
                  onClick={(e) => e.stopPropagation()}
                >
                    <div className="border-b px-4 py-3">
                      <p className="text-sm font-regular leading-tight text-app-ink dark:text-zinc-100">
                        {currentUser?.name ?? 'Admin'}
                      </p>
                      <p className="mt-1 text-2xs font-semibold text-app-text-muted dark:text-zinc-500">
                        {(currentUser?.role ?? 'admin').replace(/_/g, ' ')}
                      </p>
                      {/* `truncate` is load-bearing: the panel is a fixed 256px,
                          and an address can be longer than that. Rendered only
                          when there is one, so the block does not leave a blank
                          line for a session that has no email. */}
                      {currentUser?.email && (
                        <p className="mt-1 truncate text-2xs text-[var(--app-text-muted)]" title={currentUser.email}>
                          {currentUser.email}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={logout}
                      /* `text-app-danger` (#ff3b30) measured 3.55:1 at rest on the
                         raised panel and 3.01:1 on the red hover tint — and 3.93 /
                         3.37 in dark. This label is 12px, so it needs the full
                         4.5:1, not the 3:1 large-text allowance. red-700 / red-300
                         measure 6.42 / 5.45 and 7.26 / 6.24 (browser-resolved). */
                      className="w-full cursor-pointer px-4 py-2.5 text-left text-xs font-semibold text-red-700 hover:bg-[var(--app-tint-red)] dark:text-red-300"
                    >
                      Logout
                    </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Toolbar. Inset from the column's edges and fully outlined — it
            shares one fill with the header, so the outline is the only thing that
            makes it read as a bar of its own. The corner is one step smaller than
            the body card's: at this height that larger radius would round the ends
            into a capsule instead of a corner.

            Its left and right margins track the content area's horizontal inset at
            each breakpoint (12 / 20 / 24), so the bar's edges land on the body
            card's edges. The horizontal padding is a flat 8px, which is what sets
            the chevron's left edge just inside the bar's own border.

            It is 32px tall, down from 40px. The bar's only contents are one icon
            button and one line of text, so the extra 8px was empty space
            above and below them. The collapse button also drops its `h-8 w-8`
            override and takes the standard 28px icon size — that override existed
            to fill the taller bar, and keeping it at 32px inside a 32px box would
            leave the hover circle touching the bar's own border.

            The bar now carries the page's name instead of only repeating it. Every
            page used to print its own `h1` plus a subtitle in the body, directly
            under a bar that already said the same thing, and the duplicate cost a
            heading's worth of vertical space on every screen. The pages' headers
            and subtitles are gone; this line is the one name a page has.

            That is why the line is not 10px. At `--text-2xs` it read as a caption
            for the collapse chevron rather than as the page's title — the two sat
            on the same line and nothing said which one named the screen. It stepped
            up once to `text-sm` and then again to `text-xl` (20px): the page name
            is now the screen's only heading, so it carries a little more weight
            than a caption without going back to the 28px page heading it replaced.

            Deliberately NOT `--text-title` (28px) or `text-2xl` (24px): the old
            heading was 24px at narrow widths and 28px above `lg`, and both would
            fill the 32px bar edge-to-edge or overflow it. `text-xl` sits at 20px
            with a 28px line box, which leaves a couple of pixels either side and
            never clips. It is also NOT bold: the page name is a label for the
            current screen, not a brand lockup, so it reads at the regular weight
            while the business name in the header's left carries the bold. The two
            are distinct on purpose — the bar names the page, the header names the
            business. */}
        <div className="relative z-[40] mx-3 mt-2 flex h-8 shrink-0 items-center justify-between rounded-2xl border border-[var(--app-border-frame)] bg-[var(--app-surface)] px-2 lg:mx-5 xl:mx-6">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              size="icon"
              variant="ghost"
              onClick={toggleCollapse}
              title={isCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              aria-label={isCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              className="rounded-full text-app-text-muted hover:text-app-ink dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              {isCollapsed ? <PanelLeft className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
            </Button>
            {/* No wrapper div: the span is the only child, so the flex row
                already lays it out. The extra box was a leftover from the
                two-line block (title + 10px sub-label) that used to sit here. */}
            <span className="block min-w-0 truncate text-xl text-app-ink dark:text-zinc-100">{currentLabel}</span>
          </div>
          <ConnectionStatus className="shrink-0" />
        </div>

        {/* Main Content Area. The body card sits in the same 12 / 20 / 24 gutter
            as the header and the toolbar above it, so all three share one left
            and right edge down the column. The 8px of top padding is the same 8px
            that sits above the toolbar.

            The card used to carry `min-h-full`, which forced its height to track
            the scroll container — itself `flex-1` of the viewport. On a tall
            window that leaves the card as a stretched rectangle with a long
            bordered gap below the table; on a low-zoom window the card grows
            taller still because the CSS viewport grows with it. ERPNext does not
            do this: `.layout-main-section` sizes to its content (`page.scss` /
            `desktop.scss` in the Frappe reference set it without `min-height`),
            so the bordered frame ends where the content does and the area beneath
            is the bare `--bg-color` surface, not a stretched card. The card here
            therefore sizes to its content; if the table is short the bordered
            area is short and the page continues as empty surface, matching the
            reference. The scroll container above it still owns the overflow.

            `/pos` is the one route that opts out of that card. It is a till: it
            fills whatever height is left and never scrolls as a page, because a
            cashier's panels (catalog, cart, totals) have to stay put while only
            the lists inside them move. Every other route keeps the scrolling
            body card exactly as it was — this branch is route-aware, not a new
            default, and the gutter is the same 12 / 20 / 24 either way so the
            POS still reads as part of the app. */}
        <main className="flex flex-1 flex-col overflow-hidden bg-transparent">
          {isPosRoute ? (
            <div className="min-h-0 flex-1 p-3 pt-2 lg:p-5 lg:pt-2 xl:p-6 xl:pt-2">
              {children}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-3 pt-2 scrollbar-hide lg:p-5 lg:pt-2 xl:p-6 xl:pt-2">
              <section className="rounded-[1.5rem] border border-[var(--app-border-frame)] bg-[var(--app-surface)] p-3 lg:p-4">
                {children}
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
