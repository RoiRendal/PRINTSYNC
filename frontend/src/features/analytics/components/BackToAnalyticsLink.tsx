import { ButtonLink } from '../../../shared/components/ui';
import { useAnalyticsScope } from '../hooks/useAnalyticsScope';
import { withBranchScope } from '../../../shared/lib/branchScope';

/**
 * The way back to the analytics index from one of its analyses.
 *
 * It keeps link semantics for navigation and uses the shared secondary-button
 * style so the action reads as a control rather than underlined text.
 */
export function BackToAnalyticsLink() {
  const { branchScope } = useAnalyticsScope();
  return (
    <ButtonLink to={withBranchScope('/analytics', branchScope)}>
      Back to Analytics
    </ButtonLink>
  );
}
