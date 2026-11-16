/**
 * User ids the directory cannot select for deletion.
 *
 * Keep these ids in sync with `USER_DELETION_POLICY` in
 * `packages/shared-types/src/user.ts`; the API is authoritative and rejects
 * protected ids itself, while this copy prevents the UI from offering them.
 */
export const PROTECTED_USER_IDS = new Set([
  '42dd9739-5df0-4382-8116-9308cbd682a4',
  '553c525c-c115-4a98-8662-70a3444710e3',
]);

export const SELF_DELETE_ALLOWED_USER_IDS = [
  'f0c55a3f-52dd-495c-9006-d067e00ee17d',
] as const;
