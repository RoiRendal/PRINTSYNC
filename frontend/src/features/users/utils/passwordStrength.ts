import { isKnownPassword } from './passwordRule';

/**
 * How hard a password looks to guess, for the meter on the Users form.
 *
 * ### What it is and is not
 *
 * This is a *measurement*, not a verdict. It answers "roughly how many bits of
 * guessing does this look like", which is a different question from "is this
 * allowed" — that is `passwordRuleViolation`, and the two are deliberately kept
 * apart. A password can be legal and still meter as Weak; the button stays
 * enabled, because the rule is what the API enforces and the meter is advice.
 * Separating them is what stops the meter from promising an enforcement it does
 * not have.
 *
 * ### Why an entropy estimate rather than a checklist
 *
 * The obvious alternative is to count character classes — one uppercase, one
 * digit, one symbol — and award points. That is the rule that produces
 * `Password1!`: easy to satisfy, and the score says Strong for a password that
 * is on the blocklist. Measuring the space the password actually draws from
 * rewards length, which is the thing that genuinely costs an attacker time, and
 * it cannot be gamed by appending `1!`.
 *
 * ### The one thing it borrows
 *
 * `isKnownPassword`. No estimate here would spot `sunshine` on its own — eight
 * lowercase letters is a perfectly respectable ~37 bits — so a known password is
 * reported as Very weak regardless of what the arithmetic says.
 */

export type PasswordStrengthBand = 'very-weak' | 'weak' | 'fair' | 'strong';

export interface PasswordStrength {
  /** How many of the meter's four segments to fill. */
  score: 0 | 1 | 2 | 3 | 4;
  band: PasswordStrengthBand;
  /** The word shown beside the meter. */
  label: string;
}

/*
 * Four bands, five scores: the empty state plus one step into each band.
 *
 * This used to top out at 3, with one band per score 0..3 — and the meter drew
 * four segments, so the last one could never light. The scale was one short of
 * the track, not the painting wrong: `score` is "how many segments", an empty
 * password is not Very weak *and falling*, it is Very weak and empty, and Very
 * weak's own step is the red first segment. So the top band needs score 4 to
 * reach the fourth segment, and an empty password is 0.
 */
const BAND_BY_SCORE: Record<0 | 1 | 2 | 3 | 4, PasswordStrengthBand> = {
  0: 'very-weak',
  1: 'very-weak',
  2: 'weak',
  3: 'fair',
  4: 'strong',
};

const LABEL_BY_BAND: Record<PasswordStrengthBand, string> = {
  'very-weak': 'Very weak',
  weak: 'Weak',
  fair: 'Fair',
  strong: 'Strong',
};

/**
 * How many characters the password could have been drawn from.
 *
 * Deliberately coarse: the point is that adding a character class widens the
 * space far more than adding another character to a class already in use, which
 * is the whole reason `abcdefghij` is weaker than `aB3!fghij` at the same length.
 */
function charsetSize(password: string): number {
  let size = 0;
  if (/[a-z]/.test(password)) size += 26;
  if (/[A-Z]/.test(password)) size += 26;
  if (/[0-9]/.test(password)) size += 10;
  if (/[^a-zA-Z0-9]/.test(password)) size += 33;
  return size;
}

/** Three or more of the same character in a row, which is cheaper to guess than it looks. */
const HAS_RUN = /(.)\1\1/;

/**
 * Bits, roughly.
 *
 * Counted over *distinct* characters rather than length, so `aaaa9kT!` does not
 * get credit for eight characters it does not really have. A run of three or
 * more identical characters costs it 30%: `aaa` in a row is not three
 * independent choices.
 */
function estimateBits(password: string): number {
  const size = charsetSize(password);
  if (size === 0) return 0;
  const distinct = new Set(Array.from(password)).size;
  const bits = distinct * Math.log2(size);
  return HAS_RUN.test(password) ? bits * 0.7 : bits;
}

/**
 * The score for a password, on the 0..4 scale the meter's four segments need.
 *
 * The thresholds are unchanged from when the top of the scale was 3; what moved
 * is which band each step lands on. A password that used to come out at the top
 * of the range still does — it simply now fills all four segments instead of
 * three, which is what it always claimed to be.
 */
function scoreFor(password: string): 0 | 1 | 2 | 3 | 4 {
  if (password.length === 0) return 0;
  if (isKnownPassword(password)) return 1;

  const bits = estimateBits(password);
  if (bits < 28) return 1;
  if (bits < 40) return 2;
  if (bits < 56) return 3;
  return 4;
}

/** The strength of `password`, for display. An empty password is Very weak. */
export function estimatePasswordStrength(password: string): PasswordStrength {
  const score = scoreFor(password);
  const band = BAND_BY_SCORE[score];
  return { score, band, label: LABEL_BY_BAND[band] };
}
