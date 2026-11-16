/**
 * The roles an account may hold. Two, and deliberately two.
 *
 * ### Why `owner` is gone
 *
 * A third role was introduced by the two-branch rollout so head office could read
 * analytics across both shops. It was never given a capability `admin` lacked —
 * its permission set is the admin's — so the only thing separating the two was
 * `profiles.can_view_all_branches`. That flag now belongs to `admin`, and the role
 * was retired (`20261009000100_merge_owner_into_admin.sql`).
 *
 * It also removes a deviation from the requirement this system is graded against:
 * §3.1 of the capstone document names "admin and staff users" and nothing else.
 *
 * ⚠ The `public.app_role` enum still carries an `owner` label. PostgreSQL cannot
 * drop an enum value, so removing it would mean recreating the type and rewriting
 * `roles.name`. It is inert: no row may name it, and this union is what the API
 * and the client both enforce. **Do not re-add `'owner'` here to "match the
 * database"** — the database is the side that is out of date.
 */
export type UserRole = 'admin' | 'staff';

/**
 * Accounts explicitly protected from deletion, plus the one account allowed to
 * delete itself. These IDs refer to Cherie Mae Castillo, Irene Mae Saquian, and
 * Roi Rendal respectively.
 */
export const USER_DELETION_POLICY = {
  protectedUserIds: [
    '42dd9739-5df0-4382-8116-9308cbd682a4',
    '553c525c-c115-4a98-8662-70a3444710e3',
  ],
  allowSelfDeleteUserIds: ['f0c55a3f-52dd-495c-9006-d067e00ee17d'],
} as const;

/**
 * The password length bounds, published as *types* rather than values.
 *
 * ### Why a type carries a number
 *
 * The password rule has to be the same on both sides: the backend enforces it,
 * and the Users form states it and sets `minLength` from it. Two copies of the
 * number `8` would agree today and nothing would force them to agree tomorrow —
 * the failure is quiet and it bites the manager, who gets a rejection for a
 * password the form just told them was fine.
 *
 * It cannot be shared as a value, because this package is consumed as **types
 * only**: the frontend builds with no alias for it (`vite.config.ts`), so a
 * value import type-checks and then throws `MODULE_NOT_FOUND` at runtime, and
 * the backend's `tsconfig` points straight at `dist/index.d.ts`. There is no
 * runtime channel between the two, so there is nothing to export into.
 *
 * A literal type is the one channel that exists. Each side writes
 * `const PASSWORD_MIN_LENGTH: PasswordMinLength = 8`, and the annotation is what
 * binds them: raise the literal here and *both* assignments stop compiling,
 * naming the file that still holds the old number. The constant stays a real
 * value so `z.string().min(...)` and `minLength={...}` can take it.
 *
 * ### Why 8 and 72
 *
 * 8 is the floor the API already enforced — this publishes it rather than
 * raising it. 72 is bcrypt's input limit: Supabase hashes with bcrypt, which
 * silently ignores everything past the 72nd byte, so a longer password would be
 * accepted and then quietly truncated. Rejecting it is honest; accepting it
 * would tell a manager their 100-character passphrase is set when 28 characters
 * of it are protecting nothing.
 */
export type PasswordMinLength = 8;
export type PasswordMaxLength = 72;

/**
 * Passwords that must be rejected regardless of length.
 *
 * ### Why a union of strings, and not a list
 *
 * The blocklist has to exist on both sides. The backend enforces it. The
 * strength meter on the Users form has to *know* it, because a meter that rates
 * `sunshine` as "Good" and then lets the API reject it is telling the manager
 * something false.
 *
 * And it cannot be shared as a value, for the reason given above: this package is
 * consumed as types only. So the list is published the way `ORDER_STATUSES` is —
 * a literal union in the contract, a runtime array on each side, and a
 * compile-time assertion on each array that it covers the union and adds nothing
 * the union does not know. Three spellings of the same words, held together by
 * `tsc` rather than by whoever edits them next.
 *
 * ### What is on it
 *
 * Two groups. The first is the usual top-of-the-list set — passwords that account
 * for a large share of real-world breaches. The second is specific to this
 * business: `printsync`, `icprinting`, `printshop` and the rest are what an admin
 * invents when asked for a password at a print shop, and no public list contains
 * them.
 *
 * Entries are written already folded — lowercase, letters and digits only —
 * because that is the form both sides compare in, and comparing in that space is
 * what catches `P@ssw0rd` alongside `password`.
 *
 * ### Every entry is at least `PasswordMinLength`
 *
 * The length check runs first, so a six-character word on this list could never
 * be reached — it would be rejected as too short before the blocklist was
 * consulted. Listing those would be dead weight carried in three places, so they
 * are not listed. **Lower `PasswordMinLength` and this list has to be revisited**,
 * because the short words that were deliberately omitted become reachable.
 *
 * One related trap: entries must not collide with `scripts/check-visual-language.mjs`,
 * which greps source text for Tailwind shadow and gradient utilities. `shadow`
 * is a genuinely common password and also a bare shadow utility, so it fails that
 * gate — it is absent here for both reasons at once.
 */
export type BlockedPassword =
  // The ubiquitous ones.
  | '12345678'
  | '123456789'
  | '1234567890'
  | 'qwerty123'
  | 'qwertyuiop'
  | 'asdfghjkl'
  | '1q2w3e4r'
  | '1qaz2wsx'
  | 'abc12345'
  | 'password'
  | 'password1'
  | 'password12'
  | 'password123'
  | 'passw0rd'
  | 'iloveyou'
  | 'welcome1'
  | 'admin123'
  | 'adminadmin'
  | 'administrator'
  | 'sunshine'
  | 'princess'
  | 'football'
  | 'baseball'
  | 'superman'
  | 'trustno1'
  | 'jennifer'
  | 'changeme'
  | 'secret123'
  | 'default1'
  | 'test1234'
  | 'printer123'
  // Specific to this business.
  | 'printsync'
  | 'printsync123'
  | 'printshop'
  | 'printshop123'
  | 'icprinting'
  | 'balayan123'
  | 'nasugbu123';

/**
 * A physical shop.
 *
 * `code` is the short form used in document references (`BAL-0001`) and anywhere
 * a branch has to fit a fixed-width label, such as a receipt header. It is
 * uppercase and free of spaces for that reason.
 */
export interface Branch {
  id: string;
  code: string;
  name: string;
  address: string;
  timeZone: string;
  isActive: boolean;
}

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  /**
   * The branch this account belongs to, or `null` in the brief window between the
   * auth row existing and its profile row being written. Every provisioned user
   * has one.
   */
  branchId: string | null;
  /** Head office / owner only. Read-across for analytics; never a cross-branch write. */
  canViewAllBranches: boolean;
  /**
   * Public URL of this account's optional profile photo, or `null` when the
   * account has not set one.
   *
   * `null` is the "no photo" state, not "not loaded" — the avatar falls back to
   * the account's initials, which is what every account rendered before photos
   * existed. So a consumer must treat `null` as a normal, renderable value rather
   * than as an error or a reason to show a placeholder.
   *
   * Set and cleared through the photo endpoints (`POST`/`DELETE /users/:id/photo`),
   * deliberately not through `CreateUserInput`/`UpdateUserInput` — an upload needs
   * a size and format check that those schemas do not carry, and a photo needs a
   * profile row to attach to, which does not exist until the account does.
   */
  imageUrl: string | null;
  createdAt: string;
  access: string[];
}

export interface CreateUserInput {
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  branchId: string;
  createdAt?: string;
  password: string;
  access: string[];
}

export type UpdateUserInput = Partial<Omit<CreateUserInput, 'password'>> & {
  password?: string;
};

/**
 * The signed-in account, as `/auth/login`, `/auth/refresh` and `/auth/session`
 * return it.
 *
 * ### Why it is not `UserSummary`
 *
 * It used to extend `UserSummary`, which promised `createdAt` and `access` that
 * the session has never sent. Neither is meaningful here: `createdAt` describes a
 * *directory row* ("when was this person added"), not the act of signing in, and
 * `access` is **derived**, not stored — the client computes it from `permissions`
 * via `normalizeAccess`, which is also what clamps it to the pages the role may
 * reach. A session payload that shipped an `access` list would let the client
 * decide its own page access, which is the opposite of the intended direction.
 *
 * The `Omit` is therefore written out explicitly rather than inherited, so the
 * difference from a directory row is stated instead of implied. `role` is
 * required here because the client's `isAdminTier` compares against it — while it
 * was absent, `normalizeAccess(undefined, …)` clamped *every* account, admin
 * included, to the staff page list.
 */
export interface SessionUser extends Omit<UserSummary, 'createdAt' | 'access'> {
  roleId: string;
  permissions: string[];
}

export interface AuthResponse {
  user: SessionUser;
}
