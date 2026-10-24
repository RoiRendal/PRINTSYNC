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
  if (!main || !bar) throw new Error('the shell did not render a main area and a toolbar bar');
  return { ...view, main, body, bar };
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
  it('caps the body and the toolbar bar by default', () => {
    const { body, bar } = renderAt('/dashboard');
    if (!body) throw new Error('/dashboard must render a page card');

    expect(body.className).toContain(CAP);
    expect(bar.className).toContain(CAP);
  });

  it('does not cap anything when the stored preference is full width', () => {
    localStorage.setItem('content-full-width', 'true');
    const { body, bar } = renderAt('/dashboard');
    if (!body) throw new Error('/dashboard must render a page card');

    expect(body.className).not.toContain(CAP);
    expect(bar.className).not.toContain(CAP);
  });

  it('leaves the till alone, and its toolbar with it', () => {
    const { main, bar } = renderAt('/pos');

    expect(cappedInside(main)).toBeNull();
    expect(bar.className).not.toContain(CAP);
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
