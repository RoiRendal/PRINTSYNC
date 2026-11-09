import dotenv from 'dotenv';
import { z } from 'zod';

/*
 * Which file supplies the environment, defaulting to `.env`.
 *
 * `DOTENV_CONFIG_PATH` is honoured so a second stack can be pointed at without
 * touching `.env`. That matters because of `override: true` below: the file wins
 * over the shell, so `SUPABASE_URL=... npm run dev` silently does nothing, and
 * running the API against a test database would otherwise mean editing the file
 * that holds the live credentials and remembering to put it back.
 *
 *     DOTENV_CONFIG_PATH=.env.test npm run dev
 */
dotenv.config({ path: process.env.DOTENV_CONFIG_PATH ?? '.env', override: true });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  FRONTEND_ORIGIN: z.string().url().default('http://localhost:3000'),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  /**
   * Absolute path to the built SPA, when the API is serving it.
   *
   * Optional on purpose: in development the frontend runs on its own Vite dev
   * server and this is unset, so the API stays a pure JSON service. In the
   * single-origin deployment the two are one process and this points at the
   * directory `vite build` produced. See `resolveFrontendDir()` in `app.ts` for
   * the default it falls back to.
   */
  FRONTEND_DIST: z.string().optional(),
  /**
   * The Gemini API key used by the AI insight reports.
   *
   * **Server-side only.** It is read in exactly one place —
   * `integrations/gemini/client.ts` — and never returned in a response, written
   * to a log, or exposed through a `VITE_*` variable (which would bake it into
   * the public browser bundle).
   *
   * Optional on purpose: without it the insights endpoint answers with a clear
   * "not configured" error instead of failing at boot, so development runs
   * without a key. When it is absent the rest of the system is
   * unaffected — analytics that does not need AI keeps working.
   */
  GEMINI_API_KEY: z.string().min(1).optional(),
  /**
   * The model failover chain, in order, comma-separated.
   *
   * ### Why this is configuration rather than an array in the source
   *
   * Google retires models on its own schedule — it shut down the entire 2.0
   * family while this feature was being built. Keeping the order in an
   * environment variable means a retired model is corrected by changing a value,
   * not by shipping a new image, so the failover chain cannot silently rot into
   * a list of models that no longer exist.
   *
   * Unset means `DEFAULT_GEMINI_MODELS` in `integrations/gemini/models.ts`
   * applies. Blank entries are dropped rather than treated as model names.
   */
  GEMINI_MODELS: z.string().optional(),
  /**
   * The commit this process was built from, injected by the hosting platform.
   *
   * ### Why the API needs to know its own build
   *
   * "Is the new code live?" was, until this existed, answerable only by looking at
   * the hosting dashboard or by finding a behaviour that had changed. The frontend
   * bundle's hash proves a deploy when the frontend changed — but a backend-only
   * change leaves that hash byte-identical, so it proves nothing. That gap cost a
   * verification twice on 2026-10-29.
   *
   * `/api/v1/health` reports it, so one `curl` answers the question for any
   * deploy. Vercel sets `VERCEL_GIT_COMMIT_SHA` automatically; the value is public
   * information anyway (the repository is public), and a commit
   * hash reveals nothing about the running system.
   *
   * Optional because local development has no platform to
   * inject it. Absent is reported as `null`, never as a placeholder — a made-up
   * build id would be worse than none.
   */
  VERCEL_GIT_COMMIT_SHA: z.string().min(1).optional(),
  /** Kept while the existing Render deployment remains available during cutover. */
  RENDER_GIT_COMMIT: z.string().min(1).optional(),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error('Invalid backend environment configuration', parsedEnv.error.flatten().fieldErrors);
  throw new Error('Invalid backend environment configuration');
}

export const env = parsedEnv.data;
