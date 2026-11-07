import { cn } from '../../../../shared/lib/cn';
import type { Order } from '../../types';
import { PHASE_LIFECYCLE } from '../../utils/phaseTone';

export const workPhases = PHASE_LIFECYCLE;

export function PhaseProgress({ status }: { status: Order['status'] }) {
  const activeIndex = workPhases.indexOf(status);

  return (
    <div className="flex gap-1.5">
      {workPhases.map((phase, index) => {
        const isDone = index <= activeIndex;
        return (
          <span
            key={phase}
            className={cn(
              'h-1.5 flex-1 rounded-full',
              isDone ? 'bg-surface-gray-10' : 'bg-[var(--color-surface-gray-3)] dark:bg-[var(--app-tint-neutral)]',
            )}
          />
        );
      })}
    </div>
  );
}
