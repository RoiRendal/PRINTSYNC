/**
 * The user directory contract lives in `@printsync/shared-types`. `UserSummary`,
 * `CreateUserInput`, `UpdateUserInput`, `SessionUser` and `AuthResponse` are
 * re-exported from there so the auth session and the user directory cannot drift
 * apart. The bits below are frontend-only: the role alias, the signed-in user
 * (a directory record minus its audit timestamp), and the login payload.
 */
import type {
  UserSummary,
  CreateUserInput,
  UpdateUserInput,
  SessionUser,
  AuthResponse,
  UserRole,
} from '@printsync/shared-types';

export type {
  UserSummary,
  CreateUserInput,
  UpdateUserInput,
  SessionUser,
  AuthResponse,
  UserRole,
};

/** Canonical RBAC role, shared with the backend contract. */
export type RbacRole = UserRole;

/** The signed-in user: a directory record without the audit timestamp. */
export type AuthUser = Omit<UserSummary, 'createdAt'>;

export interface LoginInput {
  email: string;
  password: string;
}

/**
 * A picked profile photo, read into a data URL by the shared
 * `readFileAsDataUrl` helper. Mirrors the business-logo payload
 * (`features/settings/api/settingsApi.ts`) so both image flows speak the same
 * shape to the API, and the server can decide the format from the bytes rather
 * than trusting `contentType`.
 */
export interface ProfilePhotoPayload {
  dataUrl: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

/**
 * What the photo endpoints answer with — the identity and the new URL, not a
 * whole `UserSummary`. The caller already holds the row; this is the one field
 * that changed.
 */
export interface ProfilePhotoResponse {
  id: string;
  imageUrl: string | null;
}
