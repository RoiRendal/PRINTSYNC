import { Link } from 'react-router-dom';

/**
 * The way back to the analytics index from one of its analyses.
 *
 * Plain text and no glyph. An arrow or a chevron beside a word that already says
 * where it goes is ornament, which is the rule the rest of this feature follows —
 * and the toolbar above already names the screen, so this only has to say where
 * it leads.
 */
export function BackToAnalyticsLink() {
  return (
    <Link
      to="/analytics"
      className="inline-block rounded-md text-xs text-ink-gray-6 underline-offset-2 hover:text-ink-gray-8 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-gray-10"
    >
      Back to Analytics
    </Link>
  );
}
