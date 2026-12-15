import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests: a real browser against the real, running stack
 * (default: docker compose on http://localhost:8080). Start it first:
 *   docker compose up -d --build      (from the project root)
 *   npm run test:e2e                  (from web/)
 */
export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.js',
  timeout: 15_000,
  fullyParallel: true,
  // Capped at 2: headless Chromium renders without a GPU, so the UI's glass
  // effect (backdrop-filter) is CPU-heavy. More parallel browsers alongside Docker
  // starved page loads and caused timeouts - a test-environment limit, not an app bug.
  workers: 2,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
