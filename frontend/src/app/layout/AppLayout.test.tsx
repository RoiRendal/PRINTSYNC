import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

/*
 * The content width cap, and the "Full width" item that lifts it.
 *
 * The cap is a PAIR of classes on two elements that are documented to share one
 * left and right edge (`CONVENTIONS.md`: the 12 / 20 / 24 gutter). A test that
 * only checked the body would pass while the toolbar stayed full width, and the
 * bar's ends would no longer land on the card's ends — which is the defect this
 * file exists to catch.
 *
 * The class string is asserted rather than a measured width on purpose. jsdom
 * does not lay out, so every `getBoundingClientRect()` here is zero; the real
 * geometry check belongs in the browser pass. What IS provable here is that both
 * elements carry the same decision, that the decision follows the stored flag,
 * and that the control writes it back.
 */

vi.mock('./AppSidebar', () => ({ Sidebar: () => <div data-testid="sidebar" /> }));
vi.mock('../components/NotificationPanel', () => ({ NotificationPanel: () => <div /> }));
vi.mock('../components/HeaderClock', () => ({ HeaderClock: () => <div /> }));
/* The stub is how the toolbar bar is reached: its parentElement is the bar. */
vi.mock('../components/ConnectionStatus', () => ({
  ConnectionStatus: () => <div data-testid="connection-status" />,
}));
vi.mock('../providers/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'dark', toggleTheme: vi.fn(), isDark: true }),
}));
vi.mock('../providers/NotificationProvider', () => ({ useNotifications: () => ({ unreadCount: 0 }) }));
vi.mock('../providers/BusinessBrandingProvider', () => ({
  useBusinessBranding: () => ({ businessDisplayName: 'PrintSync' }),
}));
vi.mock('../stores/useAuthStore', () => ({
  useAuth: () => ({
    currentUser: { name: 'Grantly Cruz', role: 'admin', email: 'grantly@example.com', imageUrl: null },
    logout: vi.fn(),
  }),
}));

import { Layout } from './AppLayout';

const CAP = 'max-w-[var(--app-page-max-width)]';
const SHELL = 'max-w-[var(--app-shell-max-width)]';

function renderAt(path: string) {
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <Layout>
        <p>page body</p>
      </Layout>
    </MemoryRouter>,
  );
  const main = view.container.querySelector('main');
  /* `/pos` renders its children straight into the padded div — it has no page
     card at all — so the section is legitimately absent there. */
  const body = main?.querySelector('section') ?? null;
  const bar = screen.getByTestId('connection-status').parentElement;
  /* The block the whole shell lives in — reached by structure, not by class,
     because the class is what some of these cases are asserting about. */
  const shell = view.container.firstElementChild?.firstElementChild;
  const headerRow = view.container.querySelector('header > div');
  if (!main || !bar || !shell || !headerRow) {
    throw new Error('the shell did not render a block, a main area, a header row and a toolbar bar');
  }
  return { ...view, main, body, bar, shell, headerRow };
}

/** Any element inside the content area that carries the cap. */
function cappedInside(main: Element) {
  return main.querySelector('[class*="app-page-max-width"]');
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe('content width cap', () => {
  it('caps the body, the toolbar bar and the header row by default', () => {
    const { body, bar, headerRow } = renderAt('/dashboard');
    if (!body) throw new Error('/dashboard must render a page card');

    expect(body.className).toContain(CAP);
    expect(bar.className).toContain(CAP);
    expect(headerRow.className).toContain(CAP);
  });

  it('keeps the sidebar inside the shell block, which is capped on every route', () => {
    for (const path of ['/dashboard', '/pos']) {
      const { shell, unmount } = renderAt(path);
      expect(shell.className).toContain(SHELL);
      unmount();
    }
  });

  it('does not cap the page or the header row when the stored preference is full width', () => {
    localStorage.setItem('content-full-width', 'true');
    const { body, bar, headerRow, shell } = renderAt('/dashboard');
    if (!body) throw new Error('/dashboard must render a page card');

    expect(body.className).not.toContain(CAP);
    expect(bar.className).not.toContain(CAP);
    expect(headerRow.className).not.toContain(CAP);
    /* The block has to open up as well. Capped, it leaves exactly the page's own
       limit of room inside it, so the inner cap could never bind and the
       preference would change nothing at all. */
    expect(shell.className).not.toContain(SHELL);
  });

  it('leaves the till alone, and its toolbar and header with it', () => {
    const { main, bar, headerRow } = renderAt('/pos');

    expect(cappedInside(main)).toBeNull();
    expect(bar.className).not.toContain(CAP);
    expect(headerRow.className).not.toContain(CAP);
  });

  it('is reachable from the account menu, writes the flag, and closes the menu', () => {
    const { body } = renderAt('/dashboard');
    if (!body) throw new Error('/dashboard must render a page card');

    fireEvent.click(screen.getByLabelText('Account menu for Grantly Cruz'));
    const item = screen.getByRole('button', { name: 'Full width' });
    expect(item.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(item);

    expect(body.className).not.toContain(CAP);
    expect(localStorage.getItem('content-full-width')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Full width' })).toBeNull();
  });

  it('reports the current state before it is clicked', () => {
    localStorage.setItem('content-full-width', 'true');
    renderAt('/dashboard');

    fireEvent.click(screen.getByLabelText('Account menu for Grantly Cruz'));
    expect(screen.getByRole('button', { name: 'Full width' }).getAttribute('aria-pressed')).toBe('true');
  });
});
