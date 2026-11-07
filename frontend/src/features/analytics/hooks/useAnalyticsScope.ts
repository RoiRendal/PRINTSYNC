import { useOutletContext } from 'react-router-dom';

/**
 * The one branch choice the whole analytics area reports on.
 *
 * The selected branch is stored in the Analytics URL by `AnalyticsLayout` and
 * read through the router's outlet context rather than a bespoke React context:
 * the layout is the route element, so its value is exactly this subtree's context.
 *
 * ### Why it lives on the layout and not on each page
 *
 * Every screen under `/analytics` reports over the same branch, so it is one
 * decision rather than four. Kept per-page, walking from the index into an
 * analysis — or between two analyses — would silently drop a branch the reader
 * had already picked and quietly answer a different question.
 *
 * `undefined` means "my own branch", which is what a staff account always gets
 * and what head office starts on. It is the only value the server would accept
 * from a staff account anyway, so nothing here can widen what a page can see.
 */
export interface AnalyticsScope {
  branchScope: string | undefined;
  setBranchScope: (next: string | undefined) => void;
}

export function useAnalyticsScope(): AnalyticsScope {
  return useOutletContext<AnalyticsScope>();
}
