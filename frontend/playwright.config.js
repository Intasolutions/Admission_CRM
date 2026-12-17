import { defineConfig } from '@playwright/test';

// Real-browser tests against a real Django server on a throw-away database (see e2e/start-backend.mjs).
// Run with: npm run e2e   (uses the Chrome that is already installed on the machine)
export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.js/,
  timeout: 60000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5183',
    channel: process.env.E2E_BROWSER || 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  outputDir: './e2e/.tmp/results',
  webServer: [
    { command: 'node e2e/start-backend.mjs', url: 'http://127.0.0.1:8010/api/rbac/catalog/', reuseExistingServer: false, timeout: 120000, stdout: 'ignore',
      ignoreHTTPSErrors: true },
    // --bypass-lock: Vite refuses a second dev server for the same project, so without it `npm run e2e` stops at once while
    // your own `npm run dev` is running. The ports and database differ, and VITE_CACHE_DIR gives this server its own
    // dependency cache, so it never rebuilds the one your dev server uses.
    { command: 'npx vite --port 5183 --strictPort --bypass-lock', url: 'http://localhost:5183', reuseExistingServer: false, timeout: 90000, stdout: 'ignore',
      env: { VITE_API_URL: 'http://localhost:8010/api/', VITE_CACHE_DIR: 'e2e/.tmp/vite-cache' } },
  ],
});
