import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const publicDir = resolve(root, 'public');

// Vercel serves project assets from the root `public/` directory. Keep the Vite
// output and the existing welcome page together there so both remain on the
// same origin as the Express API and its session cookie.
rmSync(publicDir, { recursive: true, force: true });
mkdirSync(publicDir, { recursive: true });
cpSync(resolve(root, 'frontend/dist'), publicDir, { recursive: true });
cpSync(resolve(root, 'landing'), resolve(publicDir, 'welcome'), { recursive: true });

const supabaseOrigin = process.env.SUPABASE_URL ? new URL(process.env.SUPABASE_URL).origin : null;
const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  `connect-src 'self'${supabaseOrigin ? ` ${supabaseOrigin}` : ''}`,
  "font-src 'self' https: data:",
  "form-action 'self'",
  "img-src 'self' data: blob:" + (supabaseOrigin ? ` ${supabaseOrigin}` : ''),
  "object-src 'none'",
  "script-src 'self'",
  "script-src-attr 'none'",
  "style-src 'self' https: 'unsafe-inline'",
].join('; ');

for (const htmlPath of [resolve(publicDir, 'index.html'), resolve(publicDir, 'welcome/index.html')]) {
  const html = readFileSync(htmlPath, 'utf8');
  const meta = `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}">`;
  if (html.includes('http-equiv="Content-Security-Policy"')) {
    throw new Error(`Refusing to overwrite an existing Content Security Policy in ${htmlPath}`);
  }
  const headStart = html.match(/<head\b[^>]*>/i);
  if (!headStart || headStart.index === undefined) throw new Error(`No opening head tag in ${htmlPath}`);
  const insertionPoint = headStart.index + headStart[0].length;
  const updated = `${html.slice(0, insertionPoint)}\n    ${meta}${html.slice(insertionPoint)}`;
  writeFileSync(htmlPath, updated);
}
