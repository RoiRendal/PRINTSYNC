import { Fragment, useCallback, useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { NAV_ITEMS } from '../../shared/constants/navigation';
import { businessInitials } from '../../shared/constants/branding';
import { ChevronLeft, ChevronRight } from '../../shared/components/ui/icons';
import { Button, Skeleton } from '../../shared/components/ui';
import { cn } from '../../shared/lib/cn';
import { useAuth } from '../../app/stores/useAuthStore';
import { useBusinessBranding } from '../../app/providers/BusinessBrandingProvider';
import { withBranchScope } from '../../shared/lib/branchScope';
import { Tooltip } from '../../shared/components/ui';

/** Width of the minimized rail: the logo tile is 40px and the nav icon boxes are
 *  28px, so 56 leaves 8px of clearance on either side of the logo and still reads
 *  as a deliberate column rather than a strip. */
const MINIMIZED_WIDTH = 56;
/** Trimmed from 196. The column only has to be as wide as its widest row plus
 *  the gutters that frame it, and those gutters were tightened at the same time
 *  — so the visible inset stays comfortable while the column itself gets 20px
 *  narrower. Keep this in step with the `min-w-[176px]` floor below. */
const EXPANDED_WIDTH = 176;
const BRANCH_AWARE_PATHS = ['/dashboard', '/orders', '/inventory', '/analytics'] as const;

function isBranchAwarePath(pathname: string): boolean {
  return BRANCH_AWARE_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

function splitBranchSuffix(displayName: string): { businessName: string; branchName: string } {
  const separator = displayName.lastIndexOf(' - ');
  if (separator < 1) return { businessName: displayName, branchName: '' };

  const businessName = displayName.slice(0, separator).trim();
  const branchName = displayName.slice(separator + 3).trim();
  return branchName ? { businessName, branchName } : { businessName: displayName, branchName: '' };
}

export const Sidebar = ({
  isCollapsed,
  isMinimized,
  isNavLoading = false,
  onToggleMinimize,
  className,
  onNavigate,
}: {
  isCollapsed: boolean;
  isMinimized: boolean;
  /**
   * The navigation is RBAC-filtered — `visibleItems` is derived from
   * `currentUser.access` — so before the session resolves there is no honest list
   * to draw. This swaps the links for placeholder rows rather than showing an
   * empty column, which is the state ERPNext's own sidebar skeleton covers.
   */
  isNavLoading?: boolean;
  onToggleMinimize?: () => void;
  className?: string;
  onNavigate?: () => void;
}) => {
  const { currentUser } = useAuth();
  const { businessLogoUrl, businessDisplayName } = useBusinessBranding();
  const { businessName, branchName } = splitBranchSuffix(businessDisplayName);
  const location = useLocation();
  const [logoFailed, setLogoFailed] = useState(false);

  const handleLogoError = useCallback(() => {
    setLogoFailed(true);
  }, []);

  // A new logo URL is a fresh chance to render it, so clear any past failure.
  useEffect(() => {
    setLogoFailed(false);
  }, [businessLogoUrl]);

  /**
   * The initials fallback and the image are driven by the same condition.
   *
   * There is no bundled logo file any more, so "no logo stored" and "the stored
   * logo would not load" are the same state as far as the user is concerned —
   * both leave the initials mark. One guard therefore covers both, instead of a
   * separate `businessLogoUrl` test that could drift from the error state.
   */
  const showInitials = businessLogoUrl === '' || logoFailed;

  const visibleItems = currentUser
    ? NAV_ITEMS.filter((item) => currentUser.access.includes(item.key))
    : [];
  const branchScope = new URLSearchParams(location.search).get('branch') ?? undefined;
  const canCarryBranch = Boolean(branchScope) && isBranchAwarePath(location.pathname);

  return (
    <aside
      /* Three widths, in precedence order: collapsed (hidden) wins over
         minimized (icon rail), which wins over expanded. It is written as an
         inline style rather than a class because a class would fight the
         responsive `hidden lg:flex` the parent passes for the collapsed mobile
         case. */
      style={{ width: onToggleMinimize ? (isCollapsed ? 0 : isMinimized ? MINIMIZED_WIDTH : EXPANDED_WIDTH) : '100%' }}
      className={cn(
        /* Full-height column on the left edge of the shell. It carries the
           right border that separates it from the header and body, so
           it runs edge to edge rather than sitting in an inset rounded panel. */
        'flex shrink-0 flex-col overflow-hidden bg-surface-sidebar text-ink-gray-8',
        /* The desktop sidebar is a column beside the page, so its dark semantic
           surface is transparent. On mobile it becomes a drawer OVER the page;
           give that open drawer elevation-1 so the screen behind the scrim cannot
           show through the navigation labels. Light sidebar is the same step for
           both states. */
        'max-lg:dark:bg-surface-elevation-1',
        'border-r border-[var(--color-outline-gray-2)]',
        className,
      )}
    >
      {/* The 176px floor stops the brand and the nav labels from being squeezed
          during a width change. It has to be dropped while minimized, or it would
          hold the rail open at the expanded width. Written as a literal class
          string, not interpolated — Tailwind scans source text, so a built
          `min-w-[176px]` would never be generated. */}
      <div className={cn('flex h-full flex-col', !isMinimized && 'min-w-[176px]')}>
        {/* Center the mark, business name, and signed-in branch as one identity. */}
        <div
          className={cn(
            'app-sidebar-brand flex shrink-0 flex-col items-center justify-center text-center',
            isMinimized ? 'h-12 px-2' : 'min-h-12 gap-0.5 px-2.5 py-3',
          )}
          title={isMinimized ? businessDisplayName : undefined}
        >
          {showInitials ? (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center text-lg font-bold text-surface-gray-10 dark:text-app-accent-soft">
              {businessInitials(businessName)}
            </div>
          ) : (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center">
              <img
                src={businessLogoUrl}
                alt=""
                width={40}
                height={40}
                className="h-10 w-auto max-w-[7rem] object-contain object-left"
                onError={handleLogoError}
              />
            </span>
          )}
          <span className={cn('max-w-full truncate text-xs font-semibold leading-tight text-ink-gray-8', isMinimized && 'sr-only')} title={businessName}>
            {businessName}
          </span>
          {branchName && (
            <span className={cn('max-w-full truncate text-2xs leading-tight text-ink-gray-6', isMinimized && 'sr-only')}>
              ({branchName})
            </span>
          )}
        </div>

        {/* Navigation. The top padding is the gap between the brand and the first
            tab; it stays small so the list starts tight under the brand.

            Minimized, each row is just its icon, centred. The label is kept as
            `sr-only` — removing it would leave the links with no accessible name
            at all — and repeated as a `title` so a pointer user can still read
            what an icon is. */}
        <nav className="flex-1 overflow-y-auto overflow-x-hidden px-1 pb-3 pt-2 scrollbar-hide">
          {/* The loading state of the SAME list, not a second list. One pill per
              `NAV_ITEMS` entry is the most rows the column can ever hold, which
              is the honest ceiling while the session's access list is unknown.

              Each pill sits in an `h-7` slot — the real row's own height (the
              28px icon box) — so the rows arrive on exactly the same pitch and
              nothing moves. The pill inside is deliberately SHORTER than its
              slot: a real nav row is transparent at rest, so nine full-height
              pills stacked with no gap between them merge into one scalloped
              blob instead of reading as nine rows. The slot holds the geometry,
              the pill holds the shape. */}
          {isNavLoading
            ? NAV_ITEMS.map((item) => (
                <div key={item.key} className="flex h-7 items-center">
                  <Skeleton className={cn('h-5 rounded-lg', isMinimized ? 'mx-auto w-5' : 'w-full')} />
                </div>
              ))
            : ['Daily work', 'Oversight', 'Administration'].map((group) => {
              const keys = group === 'Daily work' ? ['dashboard', 'orders', 'pos', 'customers', 'inventory'] : group === 'Oversight' ? ['analytics', 'audit'] : ['users', 'settings'];
              const items = keys.flatMap(key => visibleItems.filter(item => item.key === key));
              if (!items.length) return null;
              return <div key={group} role="group" aria-label={group} className="mb-3">
                <p className={cn('px-2 pb-1 pt-2 text-xs text-ink-gray-6', isMinimized && 'sr-only')}>{group}</p>
                {items.map((item) => {
                  const link = (
                    <NavLink
                      to={canCarryBranch && isBranchAwarePath(item.path)
                        ? withBranchScope(item.path, branchScope)
                        : item.path}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        cn(
                          'group relative flex items-center gap-1.5 overflow-hidden rounded-xl px-2 text-sm font-semibold',
                          'text-[var(--color-ink-gray-8)]',
                          !isActive && 'hover:bg-[var(--color-surface-gray-3)]',
                          isMinimized && 'justify-center gap-0 px-0',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <span className="absolute inset-0 rounded-xl bg-[var(--color-surface-gray-4)]" />
                          )}
                          <span className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center">
                            <item.icon className="h-4 w-4" />
                          </span>
                          <span className={cn('truncate whitespace-nowrap', isMinimized ? 'sr-only' : 'relative z-10')}>
                            {item.label}
                          </span>
                        </>
                      )}
                    </NavLink>
                  );
                  return isMinimized
                    ? <Tooltip key={item.path} content={item.label}>{link}</Tooltip>
                    : <Fragment key={item.path}>{link}</Fragment>;
                })}</div>;
            })}
        </nav>

        {/* Minimize. Placed in the sidebar itself, not in the header: the
            header toggle hides the sidebar outright, whereas this collapses it
            to an icon rail and leaves it on screen. It sits at the foot of the
            column so it stays in the same place in both widths — centred in the
            rail, pushed to the outer edge when expanded.

            No divider above it and no text label: the chevron alone, which is what
            keeps a layout control quiet until it is looked for. Its name still
            says what it does, via `aria-label` and `title`. */}
        {onToggleMinimize && <div
          className={cn(
            'flex shrink-0 items-center p-1.5',
            isMinimized ? 'justify-center' : 'justify-end',
          )}
        >
          <Button
            size="icon"
            variant="ghost"
            onClick={onToggleMinimize}
            title={isMinimized ? 'Show sidebar labels' : 'Minimize sidebar to icons'}
            aria-label={isMinimized ? 'Restore sidebar' : 'Minimize sidebar'}
            aria-expanded={!isMinimized}
            className="h-7 w-7 rounded-lg text-ink-gray-6 hover:text-ink-gray-8"
          >
            {isMinimized ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </Button>
        </div>}
      </div>
    </aside>
  );
};
