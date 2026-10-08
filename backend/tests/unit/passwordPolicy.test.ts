import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  passwordRuleViolation,
} from '../../src/modules/users/passwordPolicy.js';

/*
 * The rule under test is the one that replaced `min(8)`: length, a blocklist,
 * and nothing else.
 *
 * The cases worth pinning down are the ones the old rule let through —
 * `12345678` and `password` are both at least eight characters, and both were
 * accepted before — and the ones the blocklist exists for, which are not the
 * plain spellings but the substitutions a composition rule would have produced
 * anyway. `P@ssw0rd` passing is the failure this file is really guarding
 * against, because it is what an admin types when told a password needs a
 * capital and a digit.
 */

describe('passwordRuleViolation', () => {
  it('accepts a password with nothing wrong with it', () => {
    assert.equal(passwordRuleViolation('correct horse battery'), null);
    assert.equal(passwordRuleViolation('Tarlac-1962-mangle'), null);
  });

  it('rejects a password below the floor, naming the floor', () => {
    assert.match(passwordRuleViolation('short7c') ?? '', /at least/i);
    assert.match(passwordRuleViolation('') ?? '', /at least/i);
  });

  it('accepts exactly the floor and rejects one character below it', () => {
    const atFloor = 'aaaa9kT!';
    assert.equal(atFloor.length, PASSWORD_MIN_LENGTH);
    assert.equal(passwordRuleViolation(atFloor), null);
    assert.match(passwordRuleViolation(atFloor.slice(0, PASSWORD_MIN_LENGTH - 1)) ?? '', /at least/i);
  });

  it('rejects a password past bcrypt’s limit, which would otherwise be silently truncated', () => {
    const atCeiling = 'x7Kp!'.repeat(Math.ceil(PASSWORD_MAX_LENGTH / 5)).slice(0, PASSWORD_MAX_LENGTH);
    assert.equal(atCeiling.length, PASSWORD_MAX_LENGTH);
    assert.equal(passwordRuleViolation(atCeiling), null);
    assert.match(passwordRuleViolation(atCeiling + 'zz') ?? '', /at most/i);
  });

  /*
   * The reason length alone was never enough: every one of these clears the
   * eight-character floor, and every one of them was accepted before this
   * module existed.
   */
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
        assert.match(passwordRuleViolation(candidate) ?? '', /widely known/i);
      });
    }
  });

  /*
   * Normalisation. Each of these is `password` with substitutions, and each is
   * the first thing a "needs a capital, a digit and a symbol" rule produces;
   * comparing the raw string would have missed all four.
   */
  describe('rejects a known password written with substitutions', () => {
    const substitutions = ['P@ssw0rd', 'Password1!', 'PASSW0RD', 'p-a-s-s-w-o-r-d'];

    for (const candidate of substitutions) {
      it(`rejects "${candidate}"`, () => {
        assert.match(passwordRuleViolation(candidate) ?? '', /widely known/i);
      });
    }
  });

  it('rejects passwords built from this business, which no public list contains', () => {
    assert.match(passwordRuleViolation('printsync') ?? '', /widely known/i);
    assert.match(passwordRuleViolation('PrintSync123') ?? '', /widely known/i);
    assert.match(passwordRuleViolation('PrintShop') ?? '', /widely known/i);
  });

  it('rejects a single character repeated, which has one character of guessing in it', () => {
    assert.match(passwordRuleViolation('aaaaaaaa') ?? '', /single character repeated/i);
    assert.match(passwordRuleViolation('99999999') ?? '', /single character repeated/i);
  });

  it('reports the first failing rule rather than every rule it could', () => {
    // Both too short and far too common; the manager only needs the length.
    assert.match(passwordRuleViolation('1234') ?? '', /at least/i);
  });
});
