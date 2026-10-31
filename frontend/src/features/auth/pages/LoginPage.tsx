import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Lock, Mail } from '../../../shared/components/ui/icons';
import { businessInitials } from '../../../shared/constants/branding';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';
import { Button, Input } from '../../../shared/components/ui';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { useAuth } from '../../../app/stores/useAuthStore';

// Keep the compact ERP layout while giving staff persistent labels and touch-sized controls.
export default function LoginPage() {
  const { login, currentUser, isSessionLoading, authError } = useAuth();
  const { businessLogoUrl, businessDisplayName } = useBusinessBranding();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [logoFailed, setLogoFailed] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // `/dashboard`, not `/`: the bare address is the public front door now, so
  // sending a signed-in user there would bounce them out of the application.
  if (currentUser) {
    return <Navigate to="/dashboard" replace />;
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const ok = await login(email, password);
    if (!ok) {
      return;
    }
  };

  return (
    <main className="login-page relative flex min-h-screen items-center justify-center overflow-y-auto bg-[var(--color-surface-base)] px-4 text-ink-gray-8">
      <section className="w-full max-w-[400px]">
        {/*
          `.page-card-head` — `padding: max(5vh,30px) 0 14px`, centred, with the logo capped at
          `max-height: 42px` and the heading 1rem below it. The logo still stands on its own: it
          used to sit in an 80px bordered tile, which is the same box the icon frames use, and a
          logo is not a badge. No bundled fallback either — with no stored logo (or one that will
          not load) the mark is the business initials, so the header never collapses and never
          shows a second, conflicting logo file.
        */}
        <div className="pb-3.5 pt-[max(5vh,30px)] text-center">
          {businessLogoUrl === '' || logoFailed ? (
            <div className="mx-auto flex h-[42px] w-[42px] items-center justify-center text-lg font-semibold text-surface-gray-10 dark:text-app-accent-soft">
              {businessInitials(businessDisplayName)}
            </div>
          ) : (
            <img
              src={businessLogoUrl}
              alt="PRINTSYNC logo"
              className="mx-auto max-h-[42px] w-auto max-w-[200px] object-contain"
              onError={() => setLogoFailed(true)}
            />
          )}

          {/*
            17px in ERPNext (`--text-xl`). Our ramp has no 17px step, so this is `text-lg` (18px)
            — one pixel, and on the ramp rather than an arbitrary value. Tracking comes from the
            ramp too; ERPNext sets .01em here against the ramp's .02em, which is imperceptible.
          */}
          <h1 className="mt-4 text-lg font-semibold text-ink-gray-8">Sign in to PRINTSYNC</h1>
          <p className="mt-2 text-sm text-ink-gray-6">IC Printing Services · Balayan and Nasugbu</p>
        </div>

        {/* `.page-card`: white, 1px border, max-width 400px, padding 45px 10px. */}
        <div className="rounded-[var(--radius-card)] border border-[var(--color-outline-gray-1)] bg-[var(--color-surface-elevation-1)] px-2.5 py-[45px] shadow-elevation-sm">
          {/* `.page-card form { max-width: 320px; margin: 0 auto }` */}
          <form onSubmit={handleSubmit} className="mx-auto max-w-[320px]">
            {/* `.form-group { margin-bottom: var(--margin-sm) }` — 10px between fields. */}
            <div className="space-y-2.5">
              <div>
                <label className="mb-1 block text-sm text-ink-gray-8" htmlFor="email">Email</label>
                <div className="relative">
                  {/* `.field-icon { left: 9px; top: 5px }` — anchored to the top, not centred. */}
                  <Mail className="pointer-events-none absolute left-[9px] top-1/2 -translate-y-1/2 h-4 w-4 text-ink-gray-6" aria-hidden="true" />
                  <Input
                    id="email"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="jose@example.com"
                    className="min-h-11 pl-[35px] text-base"
                    autoComplete="email"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-sm text-ink-gray-8" htmlFor="password">Password</label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-[9px] top-1/2 -translate-y-1/2 h-4 w-4 text-ink-gray-6" aria-hidden="true" />
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="•••••"
                    className="min-h-11 pl-[35px] pr-16 text-base"
                    autoComplete="current-password"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    className="absolute inset-y-0 right-0 min-h-11 min-w-14 cursor-pointer rounded-[var(--radius-button)] px-2 text-sm text-ink-gray-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)]"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
            </div>

            {authError && (
              <div className="mt-4">
                <InlineAlert message={authError} />
              </div>
            )}

            {/* `.page-card-actions { margin-top: var(--margin-lg) }` — 20px. */}
            <div className="mt-5">
              <Button type="submit" variant="primary" fullWidth className="min-h-11 text-base" isLoading={isSessionLoading} disabled={isSessionLoading}>
                Login
              </Button>
            </div>
          </form>
        </div>

        <details className="mt-4 text-sm text-ink-gray-6">
          <summary className="cursor-pointer">Need help signing in?</summary>
          <p className="mt-2">Use your staff account. Check your connection and try signing in again. If you still cannot sign in, ask your branch administrator for account help.</p>
        </details>
        {/*
          A plain anchor, not a `<Link>`: `/` is the public front door, served by
          the API as a static page that is not part of this SPA. Routing it
          through React Router would try to match it as an app route and fall
          through to the first allowed page instead.

          It goes back to the front door rather than "back" in the history sense,
          because the only ways into this screen are that page or a bookmark —
          there may be nothing behind it to go back to.
        */}
        <div className="mt-5 text-center">
          <a
            href="/"
            className="inline-flex min-h-11 items-center px-2 text-sm text-ink-gray-6 underline decoration-dotted underline-offset-4 hover:text-ink-gray-8"
          >
            Back to home
          </a>
        </div>
      </section>
    </main>
  );
}
