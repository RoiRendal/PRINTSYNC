import { Router } from 'express';
import { env } from '../config/env.js';
import { sendSuccess } from '../shared/apiResponse.js';

export const healthRouter = Router();

/**
 * The liveness body.
 *
 * ### `commit` is here so a deploy can be proved with one request
 *
 * "Is the new code live?" used to be answerable only from the hosting dashboard.
 * The frontend bundle's content hash proves a deploy **when the frontend changed**
 * — but a backend-only change leaves that hash byte-identical, so it proves
 * nothing at all. That is not hypothetical: it cost a verification twice on
 * 2026-10-29, and both times the honest answer was "I cannot tell".
 *
 * `VERCEL_GIT_COMMIT_SHA` is injected by Vercel, so `curl /api/v1/health` now returns
 * the commit this process was built from. Absent is `null`, never a placeholder —
 * a fabricated build id would be worse than none, because it would look like an
 * answer.
 *
 * ### Why this is safe on a public endpoint
 *
 * The repository is public, so the hash is already public information, and it
 * says nothing about the running system. `startedAt` is deliberately NOT included:
 * on a free instance the process sleeps, so an uptime figure would be read as
 * "the service keeps restarting" when it means "nobody used it for ten minutes".
 *
 * Extracted from the handler so both branches — a commit present and a commit
 * absent — are testable without setting an environment variable before a module
 * import.
 */
export function healthPayload(commit: string | undefined = env.VERCEL_GIT_COMMIT_SHA ?? env.RENDER_GIT_COMMIT) {
  return {
    status: 'ok',
    service: 'printsync-api',
    commit: commit ?? null,
    timestamp: new Date().toISOString(),
  };
}

healthRouter.get('/', (_request, response) => {
  sendSuccess(response, healthPayload());
});
