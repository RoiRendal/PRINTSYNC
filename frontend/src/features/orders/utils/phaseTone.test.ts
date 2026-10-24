import { describe, expect, it } from 'vitest';
import { PHASE_FAMILY, PHASE_LIFECYCLE, phaseChipClass, phaseDotClass, phaseTone } from './phaseTone';

/**
 * The invariants the manager's condition actually needs.
 *
 * The table is a `Record<OrderStatus, …>`, so TypeScript already refuses a phase
 * with no row. What it cannot see is the two things that would still go wrong:
 * two phases quietly sharing a colour, and a phase wearing a colour that never
 * reaches the legend.
 */
describe('phaseTone', () => {
  it('gives every phase a different family', () => {
    const families = PHASE_LIFECYCLE.map((phase) => PHASE_FAMILY[phase]);
    expect(new Set(families).size).toBe(PHASE_LIFECYCLE.length);
  });

  it('keeps the six chips visually distinct, not just nominally', () => {
    // Two phases could name different families and still resolve to the same
    // classes; this is the assertion that would catch it.
    const chips = new Set(PHASE_LIFECYCLE.map(phaseChipClass));
    expect(chips.size).toBe(PHASE_LIFECYCLE.length);
  });

  it('never maps a phase to red', () => {
    // Red is the board's lateness signal. A phase that borrowed it would make the
    // overdue bar meaningless the first time the two appeared side by side.
    expect(Object.values(PHASE_FAMILY)).not.toContain('red');
  });

  it('puts every coloured phase in the legend', () => {
    // A phase with a colour and no legend entry is invisible to the one reader
    // who needs the legend: someone who cannot separate the hues.
    expect([...PHASE_LIFECYCLE].sort()).toEqual(Object.keys(PHASE_FAMILY).sort());
  });

  it('resolves a fill and a swatch for every phase', () => {
    for (const phase of PHASE_LIFECYCLE) {
      expect(phaseChipClass(phase), `${phase} chip`).toContain('bg-');
      expect(phaseDotClass(phase), `${phase} dot`).toContain('bg-');
      // The label tone and the chip fill are the same decision, read twice.
      expect(phaseTone(phase)).toBe(PHASE_FAMILY[phase]);
    }
  });
});
