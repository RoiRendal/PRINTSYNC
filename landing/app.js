/* PRINTSYNC landing page — the only script it has.
 *
 * It is a separate file rather than an inline block because the API serves this
 * page under a Content Security Policy of `script-src 'self'`, which refuses
 * inline script silently. The failure that would cause is worth naming: the
 * scroll-reveal below would never run, and because the hidden state is scoped to
 * a class *this file* adds, the page would still render — just without any of
 * the reveal. Nothing about it is load-bearing for the content.
 *
 * It is loaded synchronously from `<head>`, with no `defer`, on purpose: the
 * theme has to be resolved before the first paint, or a visitor whose operating
 * system prefers dark would see a frame of the light theme first.
 *
 * No build step, no modules, no dependencies. ES5-shaped syntax throughout so it
 * cannot fail to parse in an older browser — the rest of the page is the same.
 */

(function () {
  var root = document.documentElement;

  /* --------------------------------------------------------------- theme --
   * An explicit choice in localStorage wins; otherwise the operating system's
   * preference is followed, which is the application's own default. The CSS
   * carries a matching `prefers-color-scheme` fallback, so a browser that never
   * runs this file still gets the right theme — it just cannot switch.
   */
  var stored = null;
  try {
    stored = localStorage.getItem('printsync.landing.theme');
  } catch (e) {
    /* Private browsing can refuse localStorage; the system preference stands. */
  }

  var dark = stored
    ? stored === 'dark'
    : window.matchMedia('(prefers-color-scheme: dark)').matches;

  root.setAttribute('data-theme', dark ? 'dark' : 'light');

  /* Scroll-reveal is opt-in from CSS: `.reveal` is visible unless this class is
   * present. So a browser that never runs this file — scripting off, or a policy
   * that refused it — shows the whole page rather than a column of invisible
   * sections. Add it before paint, so nothing is visible-then-hidden. */
  root.classList.add('js');

  function start() {
    /* ------------------------------------------------------ theme toggle -- */
    var toggle = document.getElementById('theme-toggle');

    if (toggle) {
      var label = function (theme) {
        toggle.setAttribute(
          'aria-label',
          theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
        );
      };

      label(root.getAttribute('data-theme'));

      toggle.addEventListener('click', function () {
        var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-theme', next);
        label(next);
        try {
          localStorage.setItem('printsync.landing.theme', next);
        } catch (e) {
          /* A refused write only costs the preference being remembered. */
        }
      });
    }

    /* ------------------------------------------------------ scroll reveal -- */
    var items = document.querySelectorAll('.reveal');

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      items.forEach(function (item) {
        item.classList.add('is-visible');
      });
      return;
    }

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { rootMargin: '0px 0px -40px 0px', threshold: 0.1 }
    );

    items.forEach(function (item) {
      observer.observe(item);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
