import React, { useRef, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Lock, Mail } from '../../../shared/components/ui/icons';
import { businessInitials } from '../../../shared/constants/branding';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';
import { Button, Input } from '../../../shared/components/ui';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { useAuth } from '../../../app/stores/useAuthStore';
import { getLoginReturnTo } from '../loginReturnTo';

// Keep the compact ERP layout while giving staff persistent labels and touch-sized controls.
export default function LoginPage() {
  const { login, currentUser, isSessionLoading, authError } = useAuth();
  const location = useLocation();
  const { businessLogoUrl, businessDisplayName } = useBusinessBranding();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [logoFailed, setLogoFailed] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const loginInFlight = useRef(false);

  // Keep a signed-in user out of the sign-in screen and inside the application.
  if (currentUser) {
    return <Navigate to={getLoginReturnTo(location.state) ?? '/dashboard'} replace />;
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loginInFlight.current) {
      return;
    }

    loginInFlight.current = true;
    setIsSubmitting(true);
    try {
      await login(email, password);
    } finally {
      loginInFlight.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <main className="login-page relative flex min-h-screen items-center justify-center overflow-y-auto bg-[var(--color-surface-base)] px-4 text-ink-gray-8">
      <section className="w-full min-w-0 max-w-[400px]">
        {/*
          `.page-card-head` — `padding: max(5vh,30px) 0 14px`, centred, with the logo capped at
          `max-height: 42px` and the heading 1rem below it. The logo still stands on its own: it
          used to sit in an 80px bordered tile, which is the same box the icon frames use, and a
          logo is not a badge. No bundled fallback either — with no stored logo (or one that will
          not load) the mark is the business initials, so the header never collapses and never
          shows a second, conflicting logo file.
        */}
        <div className="login-header pb-3.5 pt-[max(5vh,30px)] text-center">
          {businessLogoUrl === '' || logoFailed ? (
            <div className="mx-auto flex h-[42px] w-[42px] items-center justify-center text-lg font-semibold text-surface-gray-10 dark:text-app-accent-soft">
              {businessInitials(businessDisplayName)}
            </div>
          ) : (
            <img
              src={businessLogoUrl}
              alt={`${businessDisplayName} logo`}
              className="mx-auto max-h-[42px] w-auto max-w-[200px] object-contain"
              onError={() => setLogoFailed(true)}
            />
          )}

          {/*
            17px in ERPNext (`--text-xl`). Our ramp has no 17px step, so this is `text-lg` (18px)
            — one pixel, and on the ramp rather than an arbitrary value. Tracking comes from the
            ramp too; ERPNext sets .01em here against the ramp's .02em, which is imperceptible.
          */}
          <h1 className="login-title mt-4 text-lg font-semibold text-ink-gray-8">Sign in to PRINTSYNC</h1>
          <p className="login-caption mt-2 text-sm text-ink-gray-6">IC Printing Services · Balayan and Nasugbu</p>
        </div>

        {/* `.page-card`: white, 1px border, max-width 400px, padding 45px 10px. */}
        <div className="login-card rounded-[var(--radius-card)] border border-[var(--color-outline-gray-1)] bg-[var(--color-surface-elevation-1)] px-2.5 py-[45px] shadow-elevation-sm">
          {/* `.page-card form { max-width: 320px; margin: 0 auto }` */}
          <form onSubmit={handleSubmit} className="mx-auto max-w-[320px]">
            {/* `.form-group { margin-bottom: var(--margin-sm) }` — 10px between fields. */}
            <div className="login-fields space-y-2.5">
              <div>
                <label className="login-field-label mb-1 block text-sm text-ink-gray-8" htmlFor="email">Email address</label>
                <div className="relative">
                  {/* `.field-icon { left: 9px; top: 5px }` — anchored to the top, not centred. */}
                  <Mail className="pointer-events-none absolute left-[9px] top-1/2 -translate-y-1/2 h-4 w-4 text-ink-gray-6" aria-hidden="true" />
                  <Input
                    id="email"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="name@example.com"
                    className="min-h-11 pl-[35px] text-base"
                    autoComplete="email"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="login-field-label mb-1 block text-sm text-ink-gray-8" htmlFor="password">Password</label>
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
            <div className="login-submit mt-5">
              <Button
                type="submit"
                variant="primary"
                fullWidth
                className="min-h-11 text-base"
                isLoading={isSubmitting}
                disabled={isSessionLoading || isSubmitting}
                aria-live="polite"
              >
                {isSubmitting ? 'Signing in…' : 'Sign in'}
              </Button>
            </div>
          </form>
        </div>

        <p className="login-help mt-4 text-sm leading-relaxed text-ink-gray-6">
          Forgot your password or need your staff account set up? Ask your branch administrator.
        </p>
      </section>
    </main>
  );
}
