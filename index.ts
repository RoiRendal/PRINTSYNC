/**
 * Vercel's Express entry point. The local development server remains
 * `backend/src/server.ts`; the hosted runtime imports the same app without
 * opening a listener so Fluid Compute can manage requests.
 */
import { createApp } from './backend/dist/app.js';

const app = createApp();

export default app;
