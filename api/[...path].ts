/**
 * Route the API through one Vercel Function. Static frontend and landing assets
 * are served separately from `public/` by Vercel's CDN.
 */
import { createApp } from '../backend/dist/app.js';

export default createApp();
