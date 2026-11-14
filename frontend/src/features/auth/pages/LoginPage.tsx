import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { ChevronLeft, ClipboardList, Lock, Mail, Package, Phone, ShoppingCart } from '../../../shared/components/ui/icons';
import bundledBusinessLogo from '../../../../../backend/assets/brand-logo.jpg';
import { businessInitials } from '../../../shared/constants/branding';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';
import { Button, Input, Label } from '../../../shared/components/ui';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { useAuth } from '../../../app/stores/useAuthStore';
import { getLoginReturnTo } from '../loginReturnTo';

// Keep the compact ERP layout while giving staff persistent labels and touch-sized controls.
export default function LoginPage() {
  const { login, currentUser, isSessionLoading, authError } = useAuth();
  const location = useLocation();
  const { businessLogoUrl, businessDisplayName } = useBusinessBranding();
  const loginBusinessName = businessDisplayName
    .replace(/\s*[-–—]\s*(?:Balayan|Nasugbu)\s*$/i, '')
    .trim() || businessDisplayName;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [logoSource, setLogoSource] = useState(bundledBusinessLogo);
  const [logoFailed, setLogoFailed] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const loginInFlight = useRef(false);

  useEffect(() => {
    setLogoSource(businessLogoUrl || bundledBusinessLogo);
    setLogoFailed(false);
  }, [businessLogoUrl]);

  // Keep a signed-in user out of the sign-in screen and inside the application.
  if (currentUser) {
    return <Navigate to={getLoginReturnTo(location.state) ?? '/dashboard'} replace />;
  }

  if (isSessionLoading) {
    return (
      <main className="login-page flex items-center justify-center bg-surface-gray-1 text-ink-gray-8">
        <p role="status" aria-live="polite" className="text-sm text-ink-gray-6">Checking saved session…</p>
      </main>
    );
  }

  const renderBusinessMark = (size: 'compact' | 'large') => (
    <div className={`login-business-mark login-business-mark-${size}`}>
      {logoFailed ? (
        <span>{businessInitials(loginBusinessName)}</span>
      ) : (
        <img
          src={logoSource}
          alt=""
          aria-hidden="true"
          className="max-h-full max-w-full object-contain"
          onError={() => {
            if (logoSource !== bundledBusinessLogo) {
              setLogoSource(bundledBusinessLogo);
              return;
            }
            setLogoFailed(true);
          }}
        />
      )}
    </div>
  );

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
    <main className="login-page bg-surface-gray-1 text-ink-gray-8">
      <div className="login-shell mx-auto grid w-full max-w-[1600px] grid-cols-1 overflow-hidden bg-surface-base lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:rounded-[var(--radius-card)] lg:border lg:border-outline-gray-1">
        <section className="login-form-panel flex items-center justify-center px-4 py-10 sm:px-6 md:px-10 lg:px-12 xl:px-20" aria-labelledby="login-title">
          <div className="w-full max-w-[440px]">
            <Link
              to="/"
              className="mb-6 inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-button)] text-sm font-medium text-ink-gray-6 underline-offset-4 hover:text-ink-gray-8 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-outline-gray-5)]"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Back to home
            </Link>

            <div className="login-mobile-business flex items-center lg:hidden">
              {renderBusinessMark('compact')}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink-gray-8">{loginBusinessName}</p>
                <p className="mt-0.5 text-sm text-ink-gray-6">Balayan · Nasugbu</p>
                <p className="mt-1 text-xs leading-relaxed text-ink-gray-6">Custom print orders and walk-in sales, coordinated across both branches.</p>
              </div>
            </div>

            <header className="login-heading">
              <p className="login-access-label text-xs font-medium uppercase tracking-[0.08em] text-ink-gray-6 lg:hidden">Owner and staff access</p>
              <h1 id="login-title" className="mt-2 text-xl font-semibold text-ink-gray-8 sm:text-2xl lg:text-3xl">Sign in to PRINTSYNC</h1>
              <p className="mt-2 text-sm text-ink-gray-6">Use your PRINTSYNC account to continue.</p>
            </header>

            <form onSubmit={handleSubmit} className="login-form mt-7">
              <div className="login-fields space-y-2.5">
                <div>
                  <Label htmlFor="email" required className="login-field-label mb-1 text-sm text-ink-gray-8">Email address</Label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-[9px] top-1/2 h-4 w-4 -translate-y-1/2 text-ink-gray-6" aria-hidden="true" />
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
                  <Label htmlFor="password" required className="login-field-label mb-1 text-sm text-ink-gray-8">Password</Label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-[9px] top-1/2 h-4 w-4 -translate-y-1/2 text-ink-gray-6" aria-hidden="true" />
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

              <div className="login-submit mt-5">
                <Button
                  type="submit"
                  variant="primary"
                  fullWidth
                  className="min-h-11 text-base"
                  isLoading={isSessionLoading || isSubmitting}
                  aria-live="polite"
                >
                  {isSessionLoading ? 'Checking saved session…' : isSubmitting ? 'Signing in…' : 'Sign in'}
                </Button>
              </div>

              {authError && (
                <div className="mt-4">
                  <InlineAlert message={authError} />
                </div>
              )}
            </form>

            <p className="login-help mt-5 text-sm leading-relaxed text-ink-gray-6">
              Forgot your password or need your staff account set up? Ask your branch administrator.
            </p>
          </div>
        </section>

        <aside className="login-brand-panel hidden flex-col justify-between border-l border-outline-gray-1 px-10 py-12 lg:flex xl:px-16" aria-labelledby="login-brand-title">
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm font-semibold tracking-[0.08em] text-ink-gray-8">PRINTSYNC</span>
            <span className="text-xs text-ink-gray-6">OWNER + STAFF WORKSPACE</span>
          </div>

          <div className="login-brand-identity">
            {renderBusinessMark('large')}
            <h2 id="login-brand-title" className="mt-6 text-3xl font-semibold text-ink-gray-8">{loginBusinessName}</h2>
            <p className="mt-2 text-base text-ink-gray-6">Balayan · Nasugbu</p>
            <p className="mt-2 text-sm leading-relaxed text-ink-gray-6">Mon–Sat: Balayan 9:00 am–5:00 pm · Nasugbu 8:00 am–6:00 pm. Sunday closed.</p>
            <p className="mt-3 max-w-[36rem] text-base leading-relaxed text-ink-gray-6">Full sublimation, jerseys, tarpaulins, T-shirts, and custom uniforms for teams, schools, and businesses.</p>
          </div>

          <section className="login-workspace-modules border-t border-outline-gray-1 pt-6" aria-label="Workspace modules">
            <p className="mb-2 text-xs font-medium uppercase tracking-[0.08em] text-ink-gray-6">Workspace</p>
            <ul className="divide-y divide-outline-gray-1">
              <li className="flex items-center gap-3 py-3 text-sm text-ink-gray-8">
                <ClipboardList className="h-4 w-4 text-ink-gray-6" aria-hidden="true" />
                <span>Orders</span>
              </li>
              <li className="flex items-center gap-3 py-3 text-sm text-ink-gray-8">
                <ShoppingCart className="h-4 w-4 text-ink-gray-6" aria-hidden="true" />
                <span>Point of sale</span>
              </li>
              <li className="flex items-center gap-3 py-3 text-sm text-ink-gray-8">
                <Package className="h-4 w-4 text-ink-gray-6" aria-hidden="true" />
                <span>Inventory</span>
              </li>
            </ul>
          </section>

          <section className="login-business-contact border-t border-outline-gray-1 pt-4" aria-label="Business contact details">
            <a className="flex items-center gap-2 text-sm text-ink-gray-8 underline underline-offset-4" href="tel:+639672813602">
              <Phone className="h-4 w-4 text-ink-gray-6" aria-hidden="true" />
              <span>+63 967 281 3602</span>
            </a>
            <a className="mt-2 flex items-center gap-2 text-sm text-ink-gray-8 underline underline-offset-4" href="mailto:icprintingservices@gmail.com">
              <Mail className="h-4 w-4 text-ink-gray-6" aria-hidden="true" />
              <span>icprintingservices@gmail.com</span>
            </a>
          </section>
        </aside>
      </div>
    </main>
  );
}
