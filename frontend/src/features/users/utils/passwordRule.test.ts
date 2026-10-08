import { describe, expect, it } from 'vitest';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, passwordRuleViolation } from './passwordRule';

/**
 * The client-side twin of `backend/tests/unit/passwordPolicy.test.ts`.
 *
 * The *words* both sides check against cannot drift — `BlockedPassword` in the
 * shared package and the `BlockedPasswordsMatchTheContract` assertion on each
 * array prove the two lists are the same set. What the type system cannot see is
 * the *reasoning*: the leetspeak map, the two normalisations, the order the rules
 * are applied in. That logic is written out twice, so these cases are written out
 * twice too. Change one side and not the other and a test fails where `tsc` is
 * silent.
 *
 * The cases are deliberately the same passwords as the backend's, so a
 * disagreement shows up as a difference between two files that should read alike.
 */
describe('passwordRuleViolation', () => {
  it('accepts a password with nothing wrong with it', () => {
    expect(passwordRuleViolation('correct horse battery')).toBeNull();
    expect(passwordRuleViolation('Tarlac-1962-mangle')).toBeNull();
  });

  it('rejects a password below the floor', () => {
    expect(passwordRuleViolation('short7c')).toMatch(/at least/i);
    expect(passwordRuleViolation('')).toMatch(/at least/i);
  });

  it('accepts exactly the floor and rejects one character below it', () => {
    const atFloor = 'aaaa9kT!';
    expect(atFloor).toHaveLength(PASSWORD_MIN_LENGTH);
    expect(passwordRuleViolation(atFloor)).toBeNull();
    expect(passwordRuleViolation(atFloor.slice(0, PASSWORD_MIN_LENGTH - 1))).toMatch(/at least/i);
  });

  it('rejects a password past bcrypt’s limit', () => {
    const atCeiling = 'x7Kp!'.repeat(Math.ceil(PASSWORD_MAX_LENGTH / 5)).slice(0, PASSWORD_MAX_LENGTH);
    expect(atCeiling).toHaveLength(PASSWORD_MAX_LENGTH);
    expect(passwordRuleViolation(atCeiling)).toBeNull();
    expect(passwordRuleViolation(`${atCeiling}zz`)).toMatch(/at most/i);
  });

  describe('rejects passwords that are merely long enough', () => {
    const longEnoughButKnown = [
      '12345678',
      'password',
      'password1',
      'iloveyou',
      'welcome1',
      'admin123',
      'sunshine',
      'football',
      'changeme',
      'trustno1',
    ];

    for (const candidate of longEnoughButKnown) {
      it(`rejects "${candidate}"`, () => {
        expect(passwordRuleViolation(candidate)).toMatch(/widely known/i);
      });
    }
  });

  describe('rejects a known password written with substitutions', () => {
    const substitutions = ['P@ssw0rd', 'Password1!', 'PASSW0RD', 'p-a-s-s-w-o-r-d'];

    for (const candidate of substitutions) {
      it(`rejects "${candidate}"`, () => {
        expect(passwordRuleViolation(candidate)).toMatch(/widely known/i);
      });
    }
  });

  it('rejects passwords built from this business', () => {
    expect(passwordRuleViolation('printsync')).toMatch(/widely known/i);
    expect(passwordRuleViolation('PrintSync123')).toMatch(/widely known/i);
    expect(passwordRuleViolation('PrintShop')).toMatch(/widely known/i);
  });

  it('rejects a single character repeated', () => {
    expect(passwordRuleViolation('aaaaaaaa')).toMatch(/single character repeated/i);
    expect(passwordRuleViolation('99999999')).toMatch(/single character repeated/i);
  });

  it('reports the first failing rule rather than every rule it could', () => {
    expect(passwordRuleViolation('1234')).toMatch(/at least/i);
  });
});
