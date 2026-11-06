import { defineConfig } from '@playwright/test';

export const appOrigin = 'http://127.0.0.1:4174';
export const welcomeOrigin = 'http://127.0.0.1:4175';

export default defineConfig({
  testDir: './responsive',
  fullyParallel: true,
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: appOrigin,
    browserName: 'chromium',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'vite build && vite preview --host 127.0.0.1 --port 4174 --strictPort',
      url: appOrigin,
      env: { VITE_API_BASE_URL: '/api/v1' },
    },
    {
      command: 'vite ../landing --host 127.0.0.1 --port 4175 --strictPort --base /welcome/',
      url: welcomeOrigin + '/welcome/',
    },
  ],
});
