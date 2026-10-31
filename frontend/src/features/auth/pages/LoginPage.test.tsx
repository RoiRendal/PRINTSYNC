import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LoginPage from './LoginPage';
vi.mock('../../../app/providers/BusinessBrandingProvider', () => ({ useBusinessBranding: () => ({ businessLogoUrl: '', businessDisplayName: 'IC Printing Services' }) }));
vi.mock('../../../app/stores/useAuthStore', () => ({ useAuth: () => ({ login: vi.fn(), currentUser: null, isSessionLoading: false, authError: null }) }));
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
