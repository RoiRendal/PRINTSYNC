import { ButtonLink } from '../../../shared/components/ui';

/**
 * The way back to the analytics index from one of its analyses.
 *
 * It keeps link semantics for navigation and uses the shared secondary-button
 * style so the action reads as a control rather than underlined text.
 */
export function BackToAnalyticsLink() {
  return (
    <ButtonLink to="/analytics">
      Back to Analytics
    </ButtonLink>
  );
}
