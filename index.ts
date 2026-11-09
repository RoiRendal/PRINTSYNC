/**
 * Vercel's Express entry point. The local development server remains
 * `backend/src/server.ts`; the hosted runtime imports the same app without
 * opening a listener so Fluid Compute can manage requests.
 */
import express from 'express';
import { createApp } from './backend/dist/app.js';

// Import Express directly so Vercel recognizes this as the Function entry point.
const app = express();
app.use(createApp());

export default app;
