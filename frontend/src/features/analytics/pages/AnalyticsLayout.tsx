import { Outlet } from 'react-router-dom';
import { Label, SurfaceCard } from '../../../shared/components/ui';
import { useAuth } from '../../../app/stores/useAuthStore';
import { useBranches } from '../../../shared/hooks/useBranches';
import { BranchSelect } from '../../../shared/components/BranchSelect';
import type { AnalyticsScope } from '../hooks/useAnalyticsScope';
import { useUrlFilter } from '../../../shared/hooks/useUrlFilter';

/**
 * The frame every analytics screen sits in.
 *
 * It owns exactly two things: the branch the whole area is reporting on, and the
 * vertical rhythm the screens are laid out with. The screens themselves are the
 * index and the three analyses.
 *
 * ### Why the branch picker is here and not on a page
 *
 * It is one decision shared by four screens. On the index alone, walking into an
 * analysis would drop it; duplicated onto each page, four copies of the same
 * control could disagree. Here it is rendered once and handed down through the
 * outlet, so it is visibly the same choice everywhere.
 *
 * ### What used to sit beside it
 *
 * A "Global Sort" period control, whose only job was to push one period into the
 * three analyses at once. It existed because three independent panels shared one
 * scroll; now that each analysis has its own screen and its own period picker,
 * there is nothing left for it to sort — and no period control on the index at
 * all, because the summary and the branch comparison are both year-to-date by
 * construction.
 *
 * ### Staff see none of it
 *
 * A staff account cannot cross branches — the server refuses it — so the row is
 * not rendered rather than rendered and rejected. The page then opens on the
 * first thing that is actually about the work.
 */
export default function AnalyticsLayout() {
  const [branchParam, setBranchParam] = useUrlFilter('branch', '');
  const branchScope = branchParam || undefined;
  const setBranchScope = (next: string | undefined) => setBranchParam(next ?? '');

  const { currentUser } = useAuth();
  const isHeadOffice = currentUser?.canViewAllBranches === true;
  // Loaded unconditionally by the hook, but only *used* below when the account
  // may cross branches.
  const { branches } = useBranches();

  return (
    <div className="space-y-5 pb-8">
      {isHeadOffice && (
        <SurfaceCard className="flex flex-col gap-2 p-3 md:flex-row md:items-center">
          <Label as="span" className="flex items-center gap-2 px-1">Branch</Label>
          <BranchSelect
            value={branchScope}
            onChange={setBranchScope}
            branches={branches}
            ownBranchId={currentUser?.branchId ?? null}
          />
        </SurfaceCard>
      )}

      <Outlet context={{ branchScope, setBranchScope } satisfies AnalyticsScope} />
    </div>
  );
}
