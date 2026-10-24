import type { BadgeVariant } from '../../../shared/components/ui';
import type { OrderStatus } from '../types';

/**
 * Which colour family each work phase wears, and the one place it is decided.
 *
 * ### The rule this replaces
 *
 * Until 2026-10-24 a work phase deliberately carried **no** colour: the manager's
 * professor had asked for the words alone to name the phase, so every surface drew
 * it `neutral` and `Badge`'s status-to-tone helper was deleted outright. The
 * manager retracted that decision on 2026-10-24, with one condition that is
 * stricter than "colour the phases": **every phase gets a different colour, and no
 * two phases may share one.**
 *
 * That condition is why this is a table and not a predicate. A helper that decided
 * a colour from a phase could quietly answer the same thing twice; six rows with
 * six distinct families cannot, and `phaseTone.test.ts` pins the distinctness
 * rather than trusting the table to stay that way.
 *
 * ### Why the mapping lives here and not in `Badge`
 *
 * `Badge` is a shared primitive that knows about tones, not about print shops. A
 * phase is a domain fact, so the domain owns the answer and the primitive owns the
 * vocabulary. `Badge` gained `blue` and `teal` for this; it did not gain an
 * opinion about `In Production`.
 *
 * ### Red is not in the table, on purpose
 *
 * Red is the app's *lateness* signal — the overdue bar on a chip, the Due Date cell
 * in the table, the balance owed in the Balance column. A phase painted red would
 * make "this job is late" and "this job is Designing" the same colour, and the
 * colour would stop meaning either. So no phase is red, and red keeps one meaning.
 */
export type PhaseFamily = 'orange' | 'purple' | 'yellow' | 'blue' | 'green' | 'teal';

/**
 * Six phases, six families.
 *
 * The order of the values is the work's own order — untaken, pre-press, on the
 * press, waiting on the customer, done, gone — so the grid reads as a progression
 * rather than as six unrelated hues.
 *
 * ### Why `Pending` is orange and `In Production` is yellow (manager, 2026-10-24)
 *
 * `Pending` wore `gray` for its first few hours, on the theory that the quietest
 * phase should be the quietest colour, since it is also the most common one. The
 * manager read it in light mode and said the grey "doesn't read well" — a grey pill
 * beside a grey table is a pill you stop seeing, which defeats the point of having
 * coloured phases at all. `Pending` took `orange`, which `In Production` had been
 * wearing, so `In Production` moved to `yellow`.
 *
 * `gray` is therefore gone from this table rather than kept as an unused seventh
 * family: a family no phase wears is a colour someone will reach for by accident.
 * The two warm hues now sit on adjacent phases, which is the one cost of this
 * change — the words, the legend and the accessible name still carry the phase, so
 * a reader who cannot separate orange from yellow loses speed, not information.
 */
export const PHASE_FAMILY: Record<OrderStatus, PhaseFamily> = {
  Pending: 'orange',
  Designing: 'purple',
  'In Production': 'yellow',
  'Ready for Pickup': 'blue',
  Completed: 'green',
  Delivered: 'teal',
};

/** The phases in the order the work happens, for the legend and for tests. */
export const PHASE_LIFECYCLE: readonly OrderStatus[] = [
  'Pending',
  'Designing',
  'In Production',
  'Ready for Pickup',
  'Completed',
  'Delivered',
];

/**
 * The tone a phase's *text* takes, in the vocabulary `StatusLabel` and `Badge`
 * already speak.
 *
 * `PhaseFamily` is a subset of `BadgeVariant` by construction — the six names here
 * are six of the primitive's variants — so this is a narrowing, not a translation,
 * and a family added without a tone is a compile error rather than a silent grey.
 */
export function phaseTone(status: OrderStatus): BadgeVariant {
  return PHASE_FAMILY[status];
}

/**
 * The calendar chip's fill and ink, per family.
 *
 * ### Why literal strings and not an interpolated token
 *
 * Tailwind reads source *text* to decide which utilities exist. `bg-[var(--color-
 * surface-${family}-2)]` generates nothing, so the class would be silently absent
 * and the chip would render transparent — a failure with no error attached. Each
 * family therefore spells its own classes out, and `phaseTone.test.ts` asserts that
 * every phase resolves to a non-empty string.
 *
 * ### Why a tint rather than a solid fill
 *
 * Three chips share a 104px cell. A solid fill at that density turns a busy month
 * into a wall of colour and the customer's name — the thing the chip is *for* —
 * becomes the least legible part of it. The tint carries the phase, the `ink-X-8`
 * keeps the name above 4.5:1 on it, and the hover step is the family's own step 3
 * so hovering does not invent a seventh colour.
 */
const CHIP_CLASSES: Record<PhaseFamily, string> = {
  purple:
    'bg-[var(--color-surface-purple-2)] text-ink-purple-8 hover:bg-[var(--color-surface-purple-3)]',
  orange:
    'bg-[var(--color-surface-orange-2)] text-ink-orange-8 hover:bg-[var(--color-surface-orange-3)]',
  yellow:
    'bg-[var(--color-surface-yellow-2)] text-ink-yellow-8 hover:bg-[var(--color-surface-yellow-3)]',
  blue: 'bg-[var(--color-surface-blue-2)] text-ink-blue-8 hover:bg-[var(--color-surface-blue-3)]',
  green: 'bg-[var(--color-surface-green-2)] text-ink-green-8 hover:bg-[var(--color-surface-green-3)]',
  teal: 'bg-[var(--color-surface-teal-2)] text-ink-teal-8 hover:bg-[var(--color-surface-teal-3)]',
};

/** The chip's classes for one phase — fill, ink and its own hover step. */
export function phaseChipClass(status: OrderStatus): string {
  return CHIP_CLASSES[PHASE_FAMILY[status]];
}

/**
 * The legend's swatch, per family.
 *
 * Deliberately `ink-X-8` and not `surface-X-6`: a dot is read against the page, not
 * against the chip, and the surface ramp is pale enough that a `surface-X-2` dot
 * would be invisible. The ink is the same colour the chip's text uses, so the swatch
 * and the chip cannot disagree about what a phase looks like.
 */
const DOT_CLASSES: Record<PhaseFamily, string> = {
  purple: 'bg-ink-purple-8',
  orange: 'bg-ink-orange-8',
  yellow: 'bg-ink-yellow-8',
  blue: 'bg-ink-blue-8',
  green: 'bg-ink-green-8',
  teal: 'bg-ink-teal-8',
};

/** The legend's swatch colour for one phase. */
export function phaseDotClass(status: OrderStatus): string {
  return DOT_CLASSES[PHASE_FAMILY[status]];
}
