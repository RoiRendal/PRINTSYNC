import type { BlockedPassword, PasswordMaxLength, PasswordMinLength } from '@printsync/shared-types';

/**
 * The password bounds the Users form asks for, and the sentence it shows.
 *
 * These are annotated with the literal types from `@printsync/shared-types`,
 * which is what keeps them honest: the backend enforces the same two numbers
 * (in `backend/src/modules/users/passwordPolicy.ts`) and annotates its own
 * constants the same way, so editing the published literal breaks *both* sides
 * at compile time rather than letting the form promise a password the API
 * rejects. See the note on `PasswordMinLength` in the shared package for why the
 * number travels as a type and not a value.
 *
 * The API is still the judge — this file exists so the form can say what the
 * rule is *before* the manager submits, and so `minLength` stops the obvious
 * short password at the browser instead of after a round trip.
 */
export const PASSWORD_MIN_LENGTH: PasswordMinLength = 8;
export const PASSWORD_MAX_LENGTH: PasswordMaxLength = 72;

/**
 * Shown under the password field while creating an account.
 *
 * The second sentence is the part that is easy to miss and worth stating: there
 * is no "change your password" screen and no reset flow, so the password typed
 * here is the one this person has until an admin replaces it. An admin who knows
 * that picks a better one than an admin who assumes the staff member can rotate
 * it on Monday.
 */
export const PASSWORD_HINT_CREATE = `At least ${PASSWORD_MIN_LENGTH} characters, and not a password that is widely known. Only an admin can change this later.`;

/**
 * Shown under the password field while editing an account.
 *
 * Leading with "leave this blank" matters: the field is optional on edit, and an
 * admin who opened the dialog to fix a phone number should not have to wonder
 * whether they are about to reset someone's password by leaving it empty.
 */
export const PASSWORD_HINT_EDIT = `Leave blank to keep the current password. A new one must be at least ${PASSWORD_MIN_LENGTH} characters.`;

/**
 * The blocklist, as the form sees it.
 *
 * A mirror of `BLOCKED_PASSWORDS` in `backend/src/modules/users/passwordPolicy.ts`,
 * and of `BlockedPassword` in the shared package. The words are held together by
 * `BlockedPasswordsMatchTheContract` below, which fails the build if this list
 * gains a word the contract does not publish or misses one it does — so the two
 * lists cannot quietly disagree about what is unacceptable.
 *
 * It has to exist here at all because the strength meter is measured in the
 * browser: a meter that rates `sunshine` as "Fair" and then watches the API
 * reject it has told the manager something false, and a meter that does that is
 * worse than no meter.
 */
const BLOCKED_PASSWORDS = [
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

/** `includes` on the tuple above would demand a `BlockedPassword`; lookups take a `string`. */
const BLOCKED_PASSWORD_SET: ReadonlySet<string> = new Set<string>(BLOCKED_PASSWORDS);

/**
 * Leetspeak, reversed. Mirrors the backend's map exactly — a difference here
 * would mean the form accepts a password the API rejects.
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
 * Whether `password` is one of the known-bad words, ignoring every other rule.
 *
 * Separate from `passwordRuleViolation` because the strength meter needs this
 * answer on its own: a known password is "Very weak" no matter how many
 * characters it has, whereas a short one is weak for a different reason and is
 * better measured than special-cased.
 */
export function isKnownPassword(password: string): boolean {
  return BLOCKED_PASSWORD_SET.has(normalise(password, false)) || BLOCKED_PASSWORD_SET.has(normalise(password, true));
}

/**
 * Why `password` may not be assigned to an account, or `null` if it may.
 *
 * The client-side twin of the backend's `passwordRuleViolation`, and the reason
 * the Create button can be disabled before a round trip. The *words* it checks
 * against cannot drift — the contract proves that — but the *reasoning* is
 * written out a second time, so `passwordRule.test.ts` pins the same cases the
 * backend's test does. Change one side's logic and a test fails even though the
 * type-check cannot see it.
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
