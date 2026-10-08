import type { BlockedPassword, PasswordMaxLength, PasswordMinLength } from '@printsync/shared-types';

/**
 * The one statement of what a staff password has to be.
 *
 * ### Why this file exists
 *
 * The rule used to be `z.string().min(8)` in `users.routes.ts` and nothing else.
 * That is a length check, not a password rule: `12345678` and `password` both
 * satisfy it. Worse, it was invisible — the form carried no `minLength`, so a
 * manager learned the rule by submitting and reading
 * `"The user details are invalid."`, which names neither the field nor the
 * problem.
 *
 * So the rule moved here, where it can be read in one place, and this module
 * answers one question — `passwordRuleViolation` — with either `null` or the
 * sentence to put on screen.
 *
 * ### What it deliberately does not require
 *
 * No composition rule. "One uppercase, one digit, one symbol" is the rule that
 * produces `Password1!`: it is easy to satisfy and hard to remember, so people
 * rotate the season and the digit and call it changed. NIST SP 800-63B
 * recommends *against* composition requirements for exactly this reason, and
 * favours length plus a blocklist of known-bad passwords. That is the shape
 * here.
 *
 * ### Who this actually constrains
 *
 * Not the staff member. An admin types this password into the Users form, and
 * there is no screen where a staff member changes their own — a forgotten or
 * weak password has exactly one remedy, an admin setting a new one. So the
 * person this module argues with is the admin, and the failure to avoid is a
 * rule so irritating that the admin's answer becomes one shared password for
 * every account. Four rules that can each be explained in a sentence.
 */

export const PASSWORD_MIN_LENGTH: PasswordMinLength = 8;
export const PASSWORD_MAX_LENGTH: PasswordMaxLength = 72;

/**
 * Passwords rejected regardless of length.
 *
 * The words are published by `@printsync/shared-types` as `BlockedPassword`; this
 * is the runtime list the API checks against, and `BlockedPasswordsMatchTheContract`
 * below proves the two are the same set. The same list exists a second time in
 * `frontend/src/features/users/utils/passwordRule.ts`, for the strength meter,
 * with the same assertion.
 *
 * That is three spellings of one list, which is not normally a thing to want.
 * It is the cost of the shared package being types-only — see the note on
 * `PasswordMinLength` — and it is the same shape `ORDER_STATUSES` already has.
 * What makes it safe is that the assertions fail the build in both directions:
 * add a word to the contract and forget it here, or put a word here that the
 * contract does not know, and `tsc` names the side that drifted.
 *
 * Entries are written already normalised — lowercase, letters and digits only —
 * because that is the form `normalise` produces, and comparing in that space is
 * what catches `P@ssw0rd` and `Password1!` rather than only their plain
 * spellings.
 *
 * Nothing here is shorter than `PASSWORD_MIN_LENGTH`: the length check runs
 * first, so a shorter word could never be reached. See the contract for the
 * consequence of lowering that floor.
 */
const BLOCKED_PASSWORDS = [
  // The ubiquitous ones.
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'qwertyuiop',
  'asdfghjkl',
  '1q2w3e4r',
  '1qaz2wsx',
  'abc12345',
  'password',
  'password1',
  'password12',
  'password123',
  'passw0rd',
  'iloveyou',
  'welcome1',
  'admin123',
  'adminadmin',
  'administrator',
  'sunshine',
  'princess',
  'football',
  'baseball',
  'superman',
  'trustno1',
  'jennifer',
  'changeme',
  'secret123',
  'default1',
  'test1234',
  'printer123',
  // Specific to this business.
  'printsync',
  'printsync123',
  'printshop',
  'printshop123',
  'icprinting',
  'balayan123',
  'nasugbu123',
] as const;

/** Compile error unless its argument is exactly `true`. */
type Expect<T extends true> = T;

/** Every word here is one the contract publishes. */
type EveryEntryIsInTheContract = (typeof BLOCKED_PASSWORDS)[number] extends BlockedPassword ? true : false;

/** And every word the contract publishes appears here. */
type NoWordInTheContractIsMissing = BlockedPassword extends (typeof BLOCKED_PASSWORDS)[number] ? true : false;

export type BlockedPasswordsMatchTheContract = [
  Expect<EveryEntryIsInTheContract>,
  Expect<NoWordInTheContractIsMissing>,
];

/**
 * The same words, as a set.
 *
 * `includes` on a `readonly BlockedPassword[]` takes a `BlockedPassword`, not a
 * `string`, so it cannot be called with the folded candidate — the set widens the
 * lookup to `string` and keeps the tuple as the thing the contract is checked
 * against.
 */
const BLOCKED_PASSWORD_SET: ReadonlySet<string> = new Set<string>(BLOCKED_PASSWORDS);

/**
 * Leetspeak, reversed.
 *
 * `@` for `a`, `0` for `o`, `1` for `i`, and so on. Deliberately conservative:
 * only substitutions that are near-universal are listed, because every extra
 * mapping is a chance to fold a genuine password into a blocked word. There is
 * no `6`/`9` → `g` and no `2` → `z`, which are common enough in leetspeak but
 * rare enough in real passwords that mapping them buys little and costs
 * false rejections.
 */
const LEET_SUBSTITUTIONS: Record<string, string> = {
  '@': 'a',
  '4': 'a',
  '8': 'b',
  '3': 'e',
  '1': 'i',
  '!': 'i',
  '|': 'i',
  '0': 'o',
  '5': 's',
  $: 's',
  '7': 't',
};

const LEET_CHARACTERS = /[@4831!|05$7]/g;

/**
 * Folds a password to the shape the blocklist is written in: lowercase, letters
 * and digits only, with leetspeak optionally translated back.
 *
 * This is what makes the list worth having. Checking the raw string would accept
 * `Password1!`, which is `password` with a capital, a digit and the symbol a
 * composition rule asks for. Stripping case and punctuation catches that one,
 * but not `P@ssw0rd`: removing the `@` leaves `pssw0rd`, which is not a word.
 * Translating the substitutions first does catch it — `p@ssw0rd` unfolds to
 * `password`.
 *
 * Both forms are checked, because unfolding alone would miss the opposite case:
 * `12345678` is on the list *as digits*, and unfolded it becomes `izeasgtb`.
 * A password is blocked if either reading of it is known.
 */
function normalise(password: string, translateLeet: boolean): string {
  const lowered = password.toLowerCase();
  const unfolded = translateLeet ? lowered.replace(LEET_CHARACTERS, (ch) => LEET_SUBSTITUTIONS[ch] ?? ch) : lowered;
  return unfolded.replace(/[^a-z0-9]/g, '');
}

/** `aaaaaaaa` is eight characters and has one character's worth of guessing in it. */
function isSingleRepeatedCharacter(password: string): boolean {
  if (password.length === 0) return false;
  return /^(.)\1*$/.test(password);
}

/**
 * Why `password` may not be assigned to an account, or `null` if it may.
 *
 * The returned string is written to be shown: it goes straight into the 400 the
 * Users form renders, so it names the problem rather than restating the rule.
 * The first failing check wins — a manager fixing a seven-character password
 * does not also need to hear that it is too common.
 */
export function passwordRuleViolation(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `The password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `The password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
  }
  if (BLOCKED_PASSWORD_SET.has(normalise(password, false)) || BLOCKED_PASSWORD_SET.has(normalise(password, true))) {
    return 'That password is too widely known to protect an account. Choose a less common one.';
  }
  if (isSingleRepeatedCharacter(password)) {
    return 'The password cannot be a single character repeated.';
  }
  return null;
}
