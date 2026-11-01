import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LoginPage from './LoginPage';
const { mockLogin } = vi.hoisted(() => ({ mockLogin: vi.fn() }));
vi.mock('../../../app/providers/BusinessBrandingProvider', () => ({ useBusinessBranding: () => ({ businessLogoUrl: '', businessDisplayName: 'IC Printing Services' }) }));
vi.mock('../../../app/stores/useAuthStore', () => ({ useAuth: () => ({ login: mockLogin, currentUser: null, isSessionLoading: false, authError: null }) }));

beforeEach(() => {
  mockLogin.mockReset();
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
