/**
 * The shop's real brand logo, as shipped with the repository.
 *
 * This file used to live in the frontend's `public/` folder and be served at the
 * URL `/brand-logo.png`, with the backend generating a *second*, synthetic logo
 * (`businessLogo()` in `artwork.ts`) to seed `business_settings.logo_url`. Two
 * logos existed in two places and the database one won, so the owner's real
 * artwork never appeared in the app.
 *
 * This PNG is the canonical business mark. The demo seed uploads it to Storage,
 * while the login page bundles it for an immediate cold-load logo before the
 * public branding request resolves. The bundled copy is not a second source of
 * truth; a configured Storage URL replaces it when available.
 *
 * It lives under `backend/assets/` as the canonical source. Vite imports this
 * file directly for the login's cold-load fallback, so no second checked-in
 * copy is needed under the frontend's public directory.
 */

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Repo root, resolved from this file.
 *
 * `src/scripts/seed/` -> up four levels is the repository root, which is the
 * same base `seedDemoData.ts` computes for its own dump folder.
 */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/**
 * The shipped logo file.
 *
 * The file extension and bytes both identify this as PNG. Keeping the extension
 * and upload content type aligned ensures Storage serves the seeded logo as an
 * image/png object.
 */
export const BRAND_LOGO_ASSET_PATH = join(REPO_ROOT, 'backend', 'assets', 'brand-logo.png');

/**
 * Content type of the shipped logo.
 *
 * `image/png`, matching the real bytes.
 * Both this and `image/png` are on the frontend picker's allowlist and the
 * `business-assets` bucket's `allowed_mime_types`, so nothing had to be widened.
 */
export const BRAND_LOGO_CONTENT_TYPE = 'image/png';
export const BRAND_LOGO_OBJECT_PATH = 'seed/brand-logo.png';
