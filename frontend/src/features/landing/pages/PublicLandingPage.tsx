import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { useAuth } from '../../../app/stores/useAuthStore';
import { useTheme } from '../../../app/providers/ThemeProvider';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';
import bundledBusinessLogo from '../../../assets/brand-logo.png';
import { NAV_ITEMS } from '../../../shared/constants/navigation';
import { ChevronDown, Monitor, Moon, Sun } from '../../../shared/components/ui/icons';
import shopProductDisplay from '../assets/shop-product-display.jpg';
import shirtPoloFeature from '../assets/shirt-polo-feature.jpg';
import teamJerseys from '../assets/team-jerseys.jpg';
import customShirts from '../assets/custom-shirts.jpg';
import { OrderTrackingPanel } from '../components/OrderTrackingPanel';
import sportsShorts from '../assets/sports-shorts.jpg';
import teamJackets from '../assets/team-jackets.jpg';
import './public-landing.css';

const branchMaps = {
  balayan: 'https://www.google.com/maps/place/Ic+Printing+Services/@13.9409497,120.7286902,17z/data=!3m1!4b1!4m6!3m5!1s0x33bda3211d729757:0xe968a28681fab474!8m2!3d13.9409497!4d120.7312651!16s%2Fg%2F11jzw7w64_?entry=ttu&g_ep=EgoyMDI2MTExMC4wIKXMDSoASAFQAw%3D%3D',
  nasugbu: 'https://www.google.com/maps/place/iC+Printing+SERVICES/@14.0633775,120.6314462,17z/data=!3m1!4b1!4m6!3m5!1s0x33bd96bcf95fb6a3:0x2a1b3bad4b168421!8m2!3d14.0633775!4d120.6340211!16s%2Fg%2F11x6w1_l1q?entry=ttu&g_ep=EgoyMDI2MTExMC4wIKXMDSoASAFQAw%3D%3D',
};

const products = [
  {
    title: 'Team jerseys',
    detail: 'Custom uniforms made for the whole lineup.',
    image: teamJerseys,
    alt: 'Black and orange custom team jerseys with names and numbers',
    className: 'landing-work-item--jersey',
  },
  {
    title: 'Shirts & polos',
    detail: 'Wearable prints for teams, schools and businesses.',
    image: customShirts,
    alt: 'Yellow and navy custom shirts displayed front and back',
    className: 'landing-work-item--shirt',
  },
  {
    title: 'Sports shorts',
    detail: 'Custom sports shorts in your team colors.',
    image: sportsShorts,
    alt: 'White custom sports shorts with pink and black detailing',
    className: 'landing-work-item--shorts',
  },
  {
    title: 'Jackets & warmups',
    detail: 'Custom jackets and warmups for your crew.',
    image: teamJackets,
    alt: 'Green and black custom team jackets',
    className: 'landing-work-item--jacket',
  },
];

const themeOptions = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
] as const;

function ArrowUpRight() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="landing-arrow">
      <path d="M4 12 12 4M5 4h7v7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ArrowDown() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="landing-arrow">
      <path d="M8 2.5v10M4 8.5l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function PublicLandingPage() {
  const { currentUser, isSessionLoading } = useAuth();
  const { theme, setTheme } = useTheme();
  const { businessDisplayName, businessLogoUrl } = useBusinessBranding();
  const [logoSource, setLogoSource] = useState(bundledBusinessLogo);
  const [selectedImage, setSelectedImage] = useState<{ src: string; alt: string } | null>(null);
  const landingBusinessName = businessDisplayName
    .replace(/\s*[-–—]\s*(?:Balayan|Nasugbu)\s*$/i, '')
    .trim() || businessDisplayName;
  const activeThemeOption = themeOptions.find((option) => option.value === theme) ?? themeOptions[2];
  const ActiveThemeIcon = activeThemeOption.Icon;
  const firstAllowedPage = currentUser && NAV_ITEMS.find((item) => currentUser.access.includes(item.key));

  useEffect(() => {
    document.title = `${landingBusinessName} · Custom printing in Balayan & Nasugbu`;
    const description = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    description?.setAttribute(
      'content',
      'Custom jerseys, shirts, sports shorts and warmups from IC Printing Services in Balayan and Nasugbu.',
    );
  }, [landingBusinessName]);

  useEffect(() => {
    setLogoSource(businessLogoUrl || bundledBusinessLogo);
  }, [businessLogoUrl]);

  useEffect(() => {
    if (!selectedImage) return;

    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedImage(null);
    };

    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedImage]);

  if (!isSessionLoading && currentUser) {
    return <Navigate to={firstAllowedPage?.path ?? '/login'} replace />;
  }

  // A fresh tab has to restore its cookie-backed session before we know whether
  // this is a public visit or a returning staff member. Keep the public page
  // hidden during that check so authenticated users never see it flash first.
  if (isSessionLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-surface-gray-1 px-6 text-sm text-ink-gray-5" role="status" aria-label="Checking your session" aria-live="polite">
        Checking your session…
      </main>
    );
  }

  return (
    <main className="public-landing">
      <header className="landing-header">
        <a className="landing-brand" href="#top" aria-label={`${landingBusinessName}, home`}>
          <span className="landing-brand-mark" aria-hidden="true">
            <img
              src={logoSource}
              alt=""
              onError={() => {
                if (logoSource !== bundledBusinessLogo) setLogoSource(bundledBusinessLogo);
              }}
            />
          </span>
          <span className="landing-brand-copy">
            <span className="landing-brand-name">{landingBusinessName}</span>
            <span className="landing-brand-locations">Balayan <i /> Nasugbu</span>
          </span>
        </a>

        <nav className="landing-nav" aria-label="Main navigation">
          <a href="#work">What we make</a>
          <a href="#track">Track an order</a>
          <a href="#locations">Find us</a>
        </nav>

        <div className="landing-header-actions">
          <details
            className="landing-theme-menu"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.currentTarget.removeAttribute('open');
                event.currentTarget.querySelector('summary')?.focus();
              }
            }}
          >
            <summary aria-label={`Color theme: ${activeThemeOption.label}`} title={`Color theme: ${activeThemeOption.label}`}>
              <ActiveThemeIcon aria-hidden="true" className="landing-theme-icon" />
              <span>{activeThemeOption.label}</span>
              <ChevronDown aria-hidden="true" className="landing-theme-chevron" />
            </summary>
            <div className="landing-theme-options" role="group" aria-label="Choose color theme">
              {themeOptions.map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={theme === value}
                  onClick={(event) => {
                    setTheme(value);
                    const menu = event.currentTarget.closest('details');
                    menu?.removeAttribute('open');
                    menu?.querySelector('summary')?.focus();
                  }}
                >
                  <Icon aria-hidden="true" className="landing-theme-option-icon" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </details>
          <Link className="landing-login-link" to="/login" aria-label="Sign in to PRINTSYNC">
            <span className="landing-login-full" aria-hidden="true">PRINTSYNC sign in</span>
            <span className="landing-login-compact" aria-hidden="true">Sign in</span>
            <ArrowUpRight />
          </Link>
        </div>
      </header>

      <section className="landing-hero" id="top" aria-labelledby="landing-title">
        <div className="landing-hero-copy">
          <h1 id="landing-title">Make your team <span>stand out.</span></h1>
          <p className="landing-intro">
            Custom jerseys, shirts, shorts and warmups for teams, schools and businesses.
            Bring your idea to IC Printing Services and let’s make it yours.
          </p>
          <div className="landing-hero-actions">
            <a className="landing-button landing-button--primary" href="tel:+639672813602">
              Talk to the shop <ArrowUpRight />
            </a>
            <a className="landing-text-link" href="#work">Explore our work <ArrowDown /></a>
          </div>
          <p className="landing-hero-note">Two local branches. One team behind every print.</p>
        </div>

        <div className="landing-hero-art" aria-label="A look at custom printed apparel">
          <figure className="landing-hero-main-photo">
            <button
              type="button"
              className="landing-image-open"
              aria-label="View full image: Blue and white custom sleeveless team jersey on display"
              onClick={() => setSelectedImage({ src: shirtPoloFeature, alt: 'Blue and white custom sleeveless team jersey on display' })}
            >
              <img src={shirtPoloFeature} alt="Blue and white custom sleeveless team jersey on display" fetchPriority="high" />
            </button>
          </figure>
          <figure className="landing-hero-secondary-photo">
            <button
              type="button"
              className="landing-image-open"
              aria-label="View full image: A selection of printed apparel and products at the shop"
              onClick={() => setSelectedImage({ src: shopProductDisplay, alt: 'A selection of printed apparel and products at the shop' })}
            >
              <img src={shopProductDisplay} alt="A selection of printed apparel and products at the shop" />
            </button>
          </figure>
          <div className="landing-hero-stamp" aria-hidden="true">
            <span>Made for</span>
            <strong>your<br />people.</strong>
          </div>
          <p className="landing-photo-caption">Printed with your colors, names & details</p>
        </div>
      </section>

      <section className="landing-work" id="work" aria-labelledby="landing-work-title">
        <div className="landing-section-heading">
          <h2 id="landing-work-title">A good fit for your crew.</h2>
          <p>From the first shirt to the full team set, explore a few of the pieces we print.</p>
        </div>
        <div className="landing-work-grid">
          {products.map((product) => (
            <article className={`landing-work-item ${product.className}`} key={product.title}>
              <div className="landing-work-image">
                <button
                  type="button"
                  className="landing-image-open"
                  aria-label={`View full image: ${product.alt}`}
                  onClick={() => setSelectedImage({ src: product.image, alt: product.alt })}
                >
                  <img src={product.image} alt={product.alt} loading="lazy" />
                </button>
              </div>
              <div className="landing-work-copy">
                <h3>{product.title}</h3>
                <p>{product.detail}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <OrderTrackingPanel />

      <section className="landing-visit" id="locations" aria-labelledby="landing-visit-title">
        <div className="landing-visit-heading">
          <h2 id="landing-visit-title">Local printing.<br />Close to your team.</h2>
          <p>Visit either IC Printing Services branch or contact us to talk through your next custom print project.</p>
          <a className="landing-contact-link" href="mailto:icprintingservices@gmail.com">
            icprintingservices@gmail.com <ArrowUpRight />
          </a>
          <a className="landing-contact-link" href="tel:+639672813602">
            +63 967 281 3602 <ArrowUpRight />
          </a>
          <a
            className="landing-contact-link"
            href="https://www.facebook.com/people/IC-Printing-Services/100063736183280/"
            target="_blank"
            rel="noopener noreferrer"
          >
            IC Printing Services on Facebook <ArrowUpRight />
          </a>
        </div>
        <div className="landing-branch-list">
          <div className="landing-branch-row">
            <span className="landing-branch-pin" aria-hidden="true"><span /></span>
            <div>
              <h3>Balayan</h3>
              <p>Monday–Saturday · 9:00 am–5:00 pm</p>
            </div>
            <a className="landing-map-link" href={branchMaps.balayan} target="_blank" rel="noopener noreferrer" aria-label="Open the Balayan branch in Google Maps">
              Directions <ArrowUpRight />
            </a>
          </div>
          <div className="landing-branch-row">
            <span className="landing-branch-pin" aria-hidden="true"><span /></span>
            <div>
              <h3>Nasugbu</h3>
              <p>Monday–Saturday · 8:00 am–6:00 pm</p>
            </div>
            <a className="landing-map-link" href={branchMaps.nasugbu} target="_blank" rel="noopener noreferrer" aria-label="Open the Nasugbu branch in Google Maps">
              Directions <ArrowUpRight />
            </a>
          </div>
          <p className="landing-closed-note">Closed Sundays</p>
        </div>
      </section>

      {selectedImage && createPortal(
        <div
          className="landing-image-viewer"
          role="dialog"
          aria-modal="true"
          aria-label="Full-size image"
          onKeyDown={(event) => {
            if (event.key === 'Tab') {
              event.preventDefault();
              event.currentTarget.querySelector('button')?.focus();
            }
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) setSelectedImage(null);
          }}
        >
          <button
            type="button"
            className="landing-image-viewer-close"
            aria-label="Close full-size image"
            autoFocus
            onClick={() => setSelectedImage(null)}
          >
            ×
          </button>
          <img
            className="landing-image-viewer-image"
            src={selectedImage.src}
            alt={selectedImage.alt}
            onClick={(event) => event.stopPropagation()}
          />
        </div>,
        document.body,
      )}

      <footer className="landing-footer">
        <a className="landing-footer-brand" href="#top">{landingBusinessName}</a>
        <span>Made for teams, schools & businesses.</span>
        <Link to="/login">PRINTSYNC workspace <ArrowUpRight /></Link>
      </footer>
    </main>
  );
}
