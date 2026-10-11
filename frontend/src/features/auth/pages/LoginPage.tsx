import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Lock, Mail } from '../../../shared/components/ui/icons';
import { businessInitials } from '../../../shared/constants/branding';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';
import { Button, Input } from '../../../shared/components/ui';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { useAuth } from '../../../app/stores/useAuthStore';

/*
  ERPNext's login page, measured off its live `login.bundle.css` rather than eyeballed.

  The shape is `.page-card-head` (logo + heading, centred, above the card) then `.page-card`
  (WHITE, 1px border, max-width 400px, `padding: 45px 10px`) wrapping a form capped at
  `max-width: 320px` and centred. So the fields are 320px wide inside a 400px card — narrower
  than the card, which is what makes the reference look the way it does.

  Three things differ from what this page used to be, all deliberate:

    - the card is WHITE. `SurfaceCard`/`.surface-panel` carries NO background — a panel is shown
      by its outline — so on the grey page it read as transparent. ERPNext's `.page-card` sets
      `background-color: #fff`, which is the whole reason the reference card stands out.
    - the heading is small. ERPNext's `.page-card-head h4` is `var(--text-xl)` = **17px / 600**,
      and there is NO subtitle. Ours was 30px/700 with a line of copy under it.
    - the labels are `sr-only` and the PLACEHOLDERS carry the meaning, exactly as the reference
      does (`<label class="form-label sr-only">` + `placeholder="jose@example.com"`). The label
      element stays for screen readers and for clicking; only its paint is removed.

  ⚠ NOT copied, on the manager's call:
    - the "Forgot Password?" link — PrintSync has no password-reset flow at all (no route, no
      backend), so it would be a dead link.
    - the top nav bar in the screenshot — that is ERPNext's marketing WEBSITE navigation, not
      part of its login form.

  That last one has changed since: PrintSync now has a public front door at `/`, served by
  the API ahead of this SPA. So there is somewhere for a "back to home" link to point at
  now — but it sits BELOW the card rather than in a bar above it, because this card's
  measurements are the whole point of the file and a bar would change them.
*/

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
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[var(--app-surface)] px-4 text-app-ink dark:text-zinc-100">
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
            <div className="mx-auto flex h-[42px] w-[42px] items-center justify-center text-lg font-semibold text-app-accent dark:text-app-accent-soft">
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
          <h1 className="mt-4 text-lg font-semibold text-app-ink dark:text-zinc-100">Welcome back</h1>
        </div>

        {/* `.page-card`: white, 1px border, max-width 400px, padding 45px 10px. */}
        <div className="rounded-[var(--radius-card)] border border-[var(--app-border-hairline)] bg-[var(--app-surface-raised)] px-2.5 py-[45px] shadow-elevation-sm">
          {/* `.page-card form { max-width: 320px; margin: 0 auto }` */}
          <form onSubmit={handleSubmit} className="mx-auto max-w-[320px]">
            {/* `.form-group { margin-bottom: var(--margin-sm) }` — 10px between fields. */}
            <div className="space-y-2.5">
              <div>
                <label className="sr-only" htmlFor="email">Email</label>
                <div className="relative">
                  {/* `.field-icon { left: 9px; top: 5px }` — anchored to the top, not centred. */}
                  <Mail className="pointer-events-none absolute left-[9px] top-[5px] h-4 w-4 text-app-text-muted dark:text-zinc-500" aria-hidden="true" />
                  <Input
                    id="email"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="jose@example.com"
                    className="pl-[35px]"
                    autoComplete="email"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="sr-only" htmlFor="password">Password</label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-[9px] top-[5px] h-4 w-4 text-app-text-muted dark:text-zinc-500" aria-hidden="true" />
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="•••••"
                    className="pl-[35px] pr-14"
                    autoComplete="current-password"
                    required
                  />
                  {/*
                    ERPNext's `.toggle-password { right: 9px; top: 5px; font-size: 12px }`. It says
                    "Show" and does not change the word when toggled — that is the reference's
                    behaviour, and the accessible name carries the state instead.
                  */}
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-[9px] top-[5px] cursor-pointer text-xs text-app-text-muted dark:text-zinc-500"
                  >
                    Show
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
              <Button type="submit" variant="primary" fullWidth isLoading={isSessionLoading} disabled={isSessionLoading}>
                Login
              </Button>
            </div>
          </form>
        </div>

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
            className="text-sm text-app-text-muted underline decoration-dotted underline-offset-4 hover:text-app-text dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            Back to home
          </a>
        </div>
      </section>
    </main>
  );
}
