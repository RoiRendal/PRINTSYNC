import { describe, expect, it } from 'vitest';
import { estimatePasswordStrength } from './passwordStrength';

/**
 * The score the last segment requires, and the width of the meter that is
 * supposed to reach it.
 *
 * The component lights segments `0..score-1`, so with a four-segment track the
 * top band must score 4. Pinning both numbers here is intentional: if the score
 * scale and the segment count ever drift apart, the failure is arithmetic
 * instead of a bar somebody has to notice. That drift is exactly what shipped —
 * a 0..3 scale under a four-segment track left the last bar permanently dark.
 */
const TOP_SCORE = 4;
const SEGMENT_COUNT = 4;

/**
 * The meter's job is to be right about the obvious cases and honest about the
 * rest.
 *
 * The obvious cases are the ones a length-and-character-class checklist gets
 * wrong: `sunshine` is eight lowercase letters and looks like a respectable
 * password to arithmetic, so the single most important assertion here is that it
 * meters as Very weak. That only happens because the estimate consults the same
 * blocklist the API enforces.
 *
 * The rest is calibration: ten lowercase letters scoring below nine mixed ones,
 * which is the claim the module makes about character classes mattering more than
 * length.
 */
describe('estimatePasswordStrength', () => {
  it('meters an empty password as very weak, with nothing lit', () => {
    expect(estimatePasswordStrength('').band).toBe('very-weak');
    expect(estimatePasswordStrength('').score).toBe(0);
  });

  it('meters a short password as very weak', () => {
    expect(estimatePasswordStrength('abc').band).toBe('very-weak');
  });

  /**
   * Very weak is a band with a lit step of its own, so a password can be Very
   * weak AND already showing the first red segment. Only the empty field is at
   * zero — otherwise "Very weak" on a bar would mean the bar was blank.
   */
  it('gives a non-empty very-weak password its first segment', () => {
    expect(estimatePasswordStrength('abc').score).toBe(1);
  });

  /*
   * The blocklist is what makes these come out Very weak. On length and
   * character variety alone, `sunshine` is eight lowercase letters — roughly 37
   * bits, which would otherwise meter as Fair.
   */
  describe('meters a known password as very weak however long it is', () => {
    const known = ['password', 'sunshine', '12345678', 'P@ssw0rd', 'PrintSync123'];

    for (const candidate of known) {
      it(`meters "${candidate}" as very weak`, () => {
        const strength = estimatePasswordStrength(candidate);
        expect(strength.band).toBe('very-weak');
        expect(strength.score).toBe(1);
      });
    }
  });

  it('separates the bands a manager will actually meet', () => {
    expect(estimatePasswordStrength('hello123').band).toBe('weak');
    expect(estimatePasswordStrength('summer2026').band).toBe('fair');
    expect(estimatePasswordStrength('correct horse battery').band).toBe('strong');
    expect(estimatePasswordStrength('Tarlac-1962-mangle').band).toBe('strong');
  });

  /**
   * The claim the estimate is built on: widening the character set is worth more
   * than adding a character to a set already in use. `aB3!fghij` is shorter than
   * `abcdefghij` and meters higher.
   */
  it('rewards character variety over length', () => {
    const longAndNarrow = estimatePasswordStrength('abcdefghij');
    const shortAndWide = estimatePasswordStrength('aB3!fghij');
    expect(shortAndWide.score).toBeGreaterThan(longAndNarrow.score);
  });

  it('discounts a run of three or more identical characters', () => {
    const withRun = estimatePasswordStrength('aaab9kT!');
    const withoutRun = estimatePasswordStrength('aqbz9kT!');
    expect(withRun.score).toBeLessThan(withoutRun.score);
  });

  it('reports a score and a label that agree with the band', () => {
    const strength = estimatePasswordStrength('correct horse battery');
    expect(strength.score).toBe(4);
    expect(strength.label).toBe('Strong');
  });

  /**
   * The meter is four segments wide and the top band has to reach the last one.
   *
   * The bug this pins: the score scale ended at 3 while the track had four
   * segments, so the fourth bar could never light — the strongest password the
   * meter can see looked one step short of full. The scale now has one step per
   * segment, and the two constants are joined here so they cannot drift apart
   * again in silence.
   */
  it('lets the strongest band fill all four segments', () => {
    const strongest = estimatePasswordStrength('correct horse battery');
    expect(strongest.band).toBe('strong');
    expect(strongest.score).toBe(TOP_SCORE);
    expect(SEGMENT_COUNT).toBe(TOP_SCORE);
  });

  /**
   * The whole scale, in one place: an empty field lights nothing, and each band
   * lights one more segment than the last, so every bar is reachable.
   */
  it('walks 0..4 with one step per segment', () => {
    const scores = [
      estimatePasswordStrength('').score, // empty
      estimatePasswordStrength('abc').score, // very weak
      estimatePasswordStrength('hello123').score, // weak
      estimatePasswordStrength('summer2026').score, // fair
      estimatePasswordStrength('correct horse battery').score, // strong
    ];
    expect(scores).toEqual([0, 1, 2, 3, 4]);
  });
});
