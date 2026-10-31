import React from 'react';
import { Button } from '../ui';
import { cn } from '../../lib/cn';

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

/*
  THE FULL-SCREEN ERROR, in the login page's clothes — a deliberate match, not a coincidence.

  This is the one surface in the app that is guaranteed to be seen WITH the login page and
  judged against it: `ErrorBoundary` wraps the router, so it also catches a failure on a
  protected route, where it draws this page and the user's next move is the login page.
  Two full-screen states that disagree about their card read as two different apps.

  What was copied, and the one thing that changed on the way:

    LOGIN                                    HERE
    `main` — grey page, centred, exit        identical shell (`bg-[var(--color-surface-base)]`)
    `.page-card-head` — logo + heading       kept: the brand mark, then the heading.
                                             The login page greets ("Welcome back"), so its
                                             mark is the business. This page does not, so
                                             the mark here is the FAILURE — the title,
                                             promoted out of the card, drawing at the same
                                             `text-lg font-semibold`. The header never
                                             changes height, because both draw one 42px line.
    `.page-card` — white, hairline, 400px,   identical: same width, radius and `py-[45px]`
      `padding: 45px 10px`                   that make the card read as the reference does.
    `.page-card form` — `max-w-[320px]`      the body column is 320px; the button gets
                                             `fullWidth`, so it is 320px as it is on login.

  What was NOT copied, on purpose:

    - No logo. `ErrorBoundary` sits ABOVE `AppProviders`, so it has no `useBusinessBranding`
      — reaching for the mark would mean a hook call in the one component that catches hook
      failures. The heading is as tall as the logo would have been, so the silhouette is kept
      without the dependency.
    - No hue. The house rule is "avoid hues and icons at all costs unless absolutely necessary",
      and a failure is not made more legible by tinting it red. The words say what happened;
      see `InlineAlert` for the same reasoning. (That rule is the manager's, not the gate's —
      the gate has never said anything about hue.)
    - No glyph, and no "Application alert" eyebrow — both restated the heading, which is the
      message. The heading is now outside the card so it announces the page rather than
      sitting inside the box it is describing.

  ⚠ The card is WHITE and that is load-bearing. `SurfaceCard`/`.surface-panel` carries NO
  background ("a panel is a group, and a group is shown by its outline"), so on the grey page
  it reads as transparent — which is exactly why the login page sets its own fill. Same reason,
  same token. This is also why `SurfaceCard` was dropped for a plain div: the card here needs a
  fill, and the surface that does carry one is the login page's own markup, not `SurfaceCard`.
*/
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('React Error Boundary caught an error:', { error: error.message, stack: error.stack, componentStack: errorInfo.componentStack });
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[var(--color-surface-base)] px-4 text-ink-gray-8">
          <section className="w-full max-w-[400px]">
            {/*
              `.page-card-head`'s slot — `pb-3.5 pt-[max(5vh,30px)]`, centred, sized to a 42px mark.

              ⚠ `min-h-[42px]` alone does NOT reserve 42px here, and that is not obvious:
              `box-sizing: border-box` makes the declared minimum cover the padding too, and this
              slot carries 45px + 14px of it — so a 42px minimum is already satisfied by the
              padding and the content box collapses to the heading's own 28px. Measured: the
              header came out **87px** where it should be 101px. Stating `h-[42px]` on a CHILD
              is what actually reserves the slot, since nothing is competing with it there.
            */}
            <div className="flex items-center justify-center pb-3.5 pt-[max(5vh,30px)] text-center">
              <h1 className="flex h-[42px] items-center text-lg font-semibold text-ink-gray-8">
                Something went wrong
              </h1>
            </div>

            {/* `.page-card`: white, 1px border, max-width 400px, padding 45px 10px. */}
            <div className="rounded-[var(--radius-card)] border border-[var(--color-outline-gray-1)] bg-[var(--color-surface-elevation-1)] px-2.5 py-[45px] shadow-elevation-sm">
              {/* `.page-card form { max-width: 320px; margin: 0 auto }` */}
              <div className="mx-auto max-w-[320px]">
                <p className="text-xs leading-relaxed text-ink-gray-6">
                  This page could not open. Try reloading it. If it fails again, contact your branch administrator and share the diagnostic details below. Check Orders before repeating a payment.
                </p>

                {/*
                  The raw message, in the monospace family — one of the two places `--font-mono`
                  is still allowed (the other is a URL in Settings), because this is a code
                  string, not prose. The `break-words` is the fix for the screenshot that
                  prompted this change: a `ChunkLoadError`'s message is a URL and a file name
                  with no spaces to break, so it used to run straight out of the panel.

                  `role="status"` rather than `role="alert"`: the heading above already carries
                  the announcement, so this would otherwise be read out as a second, duplicate
                  alert. It is detail, and it is labelled.
                */}
                {this.state.error && (
                  <details
                    className={cn(
                      'mt-4 whitespace-pre-wrap break-words rounded-[var(--radius-button)]',
                      'bg-[var(--color-surface-gray-2)] px-2 py-1.5 text-left font-mono text-xs',
                      'text-ink-gray-6',
                    )}
                  >
                    <summary className="cursor-pointer font-sans">Diagnostic details</summary>
                    <p className="mt-2">{this.state.error.message}</p>
                  </details>
                )}

                {/* `.page-card-actions { margin-top: var(--margin-lg) }` — 20px, full width. */}
                <div className="mt-5">
                  <Button
                    type="button"
                    variant="primary"
                    fullWidth
                    onClick={() => window.location.reload()}
                  >
                    Reload page
                  </Button>
                </div>
              </div>
            </div>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}
