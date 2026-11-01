import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import LoginPage from './LoginPage';
import { getLoginReturnTo } from '../loginReturnTo';
const { mockLogin, mockAuthState } = vi.hoisted(() => ({
  mockLogin: vi.fn(),
  mockAuthState: { currentUser: null as { id: string } | null, isSessionLoading: false, authError: null as string | null },
}));
vi.mock('../../../app/providers/BusinessBrandingProvider', () => ({ useBusinessBranding: () => ({ businessLogoUrl: '', businessDisplayName: 'IC Printing Services' }) }));
vi.mock('../../../app/stores/useAuthStore', () => ({ useAuth: () => ({ ...mockAuthState, login: mockLogin }) }));

beforeEach(() => {
  mockLogin.mockReset();
  mockAuthState.currentUser = null;
  mockAuthState.isSessionLoading = false;
  mockAuthState.authError = null;
});

it('shows password state clearly without losing the entered value', () => {
  render(<MemoryRouter><LoginPage /></MemoryRouter>);
  const password = screen.getByLabelText('Password', { exact: true });
  fireEvent.change(password, { target: { value: 'example-only' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
  expect(password).toHaveAttribute('type', 'text');
  expect(password).toHaveValue('example-only');
  const hide = screen.getByRole('button', { name: 'Hide password' });
  expect(hide).toHaveTextContent('Hide');
  fireEvent.click(hide);
  expect(password).toHaveAttribute('type', 'password');
});

it('shows sign-in progress and ignores repeated submissions while the request is pending', async () => {
  let resolveLogin!: (success: boolean) => void;
  mockLogin.mockImplementation(() => new Promise<boolean>((resolve) => {
    resolveLogin = resolve;
  }));

  render(<MemoryRouter><LoginPage /></MemoryRouter>);
  const form = screen.getByRole('button', { name: 'Sign in' }).closest('form');
  expect(form).not.toBeNull();

  fireEvent.submit(form!);

  const pendingButton = await screen.findByRole('button', { name: 'Signing in…' });
  expect(pendingButton).toBeDisabled();
  expect(pendingButton).toHaveAttribute('aria-busy', 'true');

  // Dispatch directly to verify the synchronous guard as well as the disabled button.
  fireEvent.submit(form!);
  fireEvent.submit(form!);
  expect(mockLogin).toHaveBeenCalledTimes(1);

  await act(async () => {
    resolveLogin(false);
  });

  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeEnabled();
});

it('returns an already signed-in user to a safe internal destination with its query and hash', () => {
  mockAuthState.currentUser = { id: 'signed-in-user' };

  function DestinationProbe() {
    const location = useLocation();
    return <p>{`${location.pathname}${location.search}${location.hash}`}</p>;
  }

  render(
    <MemoryRouter
      initialEntries={[{
        pathname: '/login',
        state: { from: { pathname: '/orders/ORD-0042', search: '?layout=month', hash: '#payments' } },
      }]}
    >
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/orders/:orderId" element={<DestinationProbe />} />
        <Route path="/dashboard" element={<p>Default dashboard</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByText('/orders/ORD-0042?layout=month#payments')).toBeInTheDocument();
});

it.each([
  { from: { pathname: '//example.com' } },
  { from: { pathname: '/login' } },
  { from: { pathname: '/not-a-route' } },
  { from: { pathname: '/orders/ORD-0042', search: 'https://example.com' } },
])('rejects an invalid post-login destination %#', (state) => {
  expect(getLoginReturnTo(state)).toBeNull();
});
