import { cn } from '../../../../shared/lib/cn';
import { PHASE_LIFECYCLE, phaseDotClass } from '../../utils/phaseTone';

/**
 * What the four chip colours mean, spelled out under the grid.
 *
 * ### Why a legend exists at all
 *
 * The manager asked for a colour per phase so the board reads at a glance, and it
 * does — but inside a grid the fill is the *only* thing that carries the phase: a
 * chip shows the customer's name and nothing else. Colour as the sole carrier is
 * unlearnable the first time and unusable for anyone who cannot separate the hues,
 * so the mapping is written down where the reader is already looking, rather than
 * buried in a tooltip or in the source.
 *
 * It is not a filter and not a control: nothing here is clickable, because the
 * status dropdown in the toolbar above is already the way to narrow by phase, and
 * a second control that looked like it filtered but did not would be worse than no
 * legend at all.
 *
 * ### Why the order is the work's order
 *
 * Quiet → pre-press → on the press → waiting on the customer → done → gone. A
 * legend sorted alphabetically would answer "what colours exist"; sorted by the
 * lifecycle it also answers "what comes next", which is the question a shop asks.
 */
export function PhaseLegend() {
  return (
    <ul aria-label="Work phase colours" className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {PHASE_LIFECYCLE.map((phase) => (
        <li key={phase} className="flex items-center gap-1">
          {/*
            The dot is decorative — the label beside it is the meaning, and a
            screen reader that announced "grey dot Pending" twice would be worse
            off than one that just heard the phase.
          */}
          <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', phaseDotClass(phase))} />
          <span>{phase}</span>
        </li>
      ))}
    </ul>
  );
}
