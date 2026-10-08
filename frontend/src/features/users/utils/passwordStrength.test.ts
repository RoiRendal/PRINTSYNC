import { describe, expect, it } from 'vitest';
import { estimatePasswordStrength } from './passwordStrength';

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
  it('meters an empty password as very weak', () => {
    expect(estimatePasswordStrength('').band).toBe('very-weak');
    expect(estimatePasswordStrength('').score).toBe(0);
  });

  it('meters a short password as very weak', () => {
    expect(estimatePasswordStrength('abc').band).toBe('very-weak');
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
        expect(strength.score).toBe(0);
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
    expect(strength.score).toBe(3);
    expect(strength.label).toBe('Strong');
  });
});
