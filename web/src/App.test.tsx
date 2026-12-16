// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import i18n from './i18n';
import { useAuth } from './state/auth';
import { useLobby } from './state/lobby';

// happy-dom rejects when framer-motion cancels an animation on navigation.
vi.mock('framer-motion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('framer-motion')>();
  return {
    ...actual,
    motion: {
      div: ({ children, className }: React.ComponentProps<'div'>) => <div className={className}>{children}</div>,
      section: ({ children, className }: React.ComponentProps<'section'>) => <section className={className}>{children}</section>,
    },
  };
});

function Location() {
  return <output aria-label="Current location">{useLocation().pathname}</output>;
}

afterEach(() => {
  cleanup();
  useAuth.setState(useAuth.getInitialState());
  useLobby.getState().disconnect();
  vi.unstubAllGlobals();
});

it.each([
  { role: 'admin', destination: '/admin/invites' },
  { role: 'user', destination: '/' },
])('opens the emailed invite link after sign-in as $role', async ({ role, destination }) => {
  await i18n.changeLanguage('en');
  let signedIn = false;
  const user = { id: 1, username: 'player', role, profile: { display_name: 'Player', language: 'en', site_theme: 'dark' } };
  const fetchApi = vi.fn(async (url: string) => {
    switch (url) {
      case '/api/setup/status': return Response.json({ setup_required: false });
      case '/api/auth/config': return Response.json({ signup_enabled: true, signup_mode: 'invite', oidc_enabled: true });
      case '/api/auth/me': return Response.json({ user: signedIn ? user : null });
      case '/api/auth/login':
        signedIn = true;
        return Response.json({ user });
      case '/api/admin/invites': return Response.json({ invites: [], signup_mode: 'invite' });
      default: return new Response(null, { status: 404 });
    }
  });
  vi.stubGlobal('fetch', fetchApi);
  vi.stubGlobal('WebSocket', class { close() {} });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/admin/invites']}>
        <Location />
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const sso = await screen.findByRole('link', { name: 'Sign in with SSO' });
  expect(sso.getAttribute('href')).toBe('/api/auth/oidc/start?return_to=%2Fadmin%2Finvites');
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'player' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'test-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

  if (role === 'admin') {
    expect(await screen.findByRole('heading', { name: 'Invites' })).toBeTruthy();
  } else {
    await screen.findByText('Your next lesson');
    await waitFor(() => expect(screen.getByLabelText('Current location').textContent).toBe('/'));
    expect(screen.queryByRole('heading', { name: 'Invites' })).toBeNull();
    expect(fetchApi.mock.calls.map(([url]) => url)).not.toContain('/api/admin/invites');
  }
  expect(screen.getByLabelText('Current location').textContent).toBe(destination);
});
