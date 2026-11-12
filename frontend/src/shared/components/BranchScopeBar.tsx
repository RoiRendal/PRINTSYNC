import type { Branch } from '@printsync/shared-types';
import { BranchSelect } from './BranchSelect';
import { Label, SurfaceCard } from './ui';

export interface BranchScopeBarProps {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  branches: readonly Branch[];
  ownBranchId: string | null;
  includeAllBranches?: boolean;
}

/**
 * A visible, consistent location for cross-branch context on operational pages.
 * The server remains the authority for whether a user may request a wider scope.
 */
export function BranchScopeBar({ value, onChange, branches, ownBranchId, includeAllBranches = true }: BranchScopeBarProps) {
  return (
    <SurfaceCard className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
      <Label as="span" className="px-1">Branch</Label>
      <BranchSelect
        value={value}
        onChange={onChange}
        branches={branches}
        ownBranchId={ownBranchId}
        includeAllBranches={includeAllBranches}
        ariaLabel="Branch scope"
        className="w-full sm:w-64"
      />
    </SurfaceCard>
  );
}
