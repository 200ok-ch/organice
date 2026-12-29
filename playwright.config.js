/* global process, __dirname */

import { createHash } from 'crypto';
import { defineConfig, devices } from '@playwright/test';

// Each checkout gets its own port, derived from its absolute path, so that
// worktrees running e2e tests side by side don't attach to each other's dev
// server. The value is deterministic because Playwright loads this config in
// the runner and again in every worker. E2E_PORT overrides it, e.g. for the
// rare case of two checkouts hashing to the same port.
const derivedPort = 3100 + (createHash('sha256').update(__dirname).digest().readUInt32BE(0) % 900);
const port = Number(process.env.E2E_PORT) || derivedPort;
const baseURL = `http://localhost:${port}`;

// Locally only Chromium runs; the full browser matrix runs in CI, or locally
// on request with E2E_ALL=1.
const allBrowsers = !!process.env.CI || process.env.E2E_ALL === '1';
const LOCAL_PROJECTS = ['chromium', 'chromium-authenticated'];

export default defineConfig({
  testDir: './e2e',

  // Run tests in parallel
  fullyParallel: true,

  // Fail the build on CI if you accidentally left test.only in the source code
  forbidOnly: !!process.env.CI,

  // Retry only on CI; locally a flaky test should fail visibly
  retries: process.env.CI ? 2 : 0,

  // Worker count configuration
  // CI: 4 matches the vCPUs of GitHub-hosted runners
  // Local: a fixed low cap keeps the machine usable while the tests run
  workers: process.env.CI ? 4 : 2,

  // Per-test timeout (60 seconds for WebDAV sync and file loading)
  timeout: 60 * 1000,

  // Locally, end the whole run after about three times its normal duration
  // (5 minutes for the default run, 30 minutes for all browsers) so that a
  // runaway run can't load the machine for hours. CI has its own job timeout.
  globalTimeout: process.env.CI ? 0 : (allBrowsers ? 30 : 5) * 60 * 1000,

  // Reporter to use (HTML for local, JUnit for CI)
  reporter: process.env.CI
    ? [['junit', { outputFile: 'test-results/junit.xml' }], ['html']]
    : 'html',

  // Shared settings for all tests
  use: {
    // Base URL to use in actions like `await page.goto('/')`
    baseURL,

    // Collect trace when retrying the failed test
    trace: 'on-first-retry',

    // Screenshot on failure
    screenshot: 'only-on-failure',

    // Video on failure
    video: 'retain-on-failure',

    // Action timeout (clicks, fills, etc.)
    actionTimeout: 10 * 1000,

    // Navigation timeout (page.goto, etc.)
    navigationTimeout: 30 * 1000,
  },

  // Configure projects for major browsers
  projects: [
    {
      name: 'chromium',
      testIgnore: '**/e2e/tests/authenticated/**/*.spec.js',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      testIgnore: '**/e2e/tests/authenticated/**/*.spec.js',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      testIgnore: '**/e2e/tests/authenticated/**/*.spec.js',
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'Mobile Chrome',
      testIgnore: '**/e2e/tests/authenticated/**/*.spec.js',
      use: { ...devices['Pixel 5'] },
    },
    {
      name: 'Mobile Safari',
      testIgnore: '**/e2e/tests/authenticated/**/*.spec.js',
      use: { ...devices['iPhone 12'] },
    },
    {
      name: 'chromium-authenticated',
      testMatch: '**/e2e/tests/authenticated/**/*.spec.js',
      use: { ...devices['Desktop Chrome'] },
    },
  ].filter((project) => allBrowsers || LOCAL_PROJECTS.includes(project.name)),

  // Run your local dev server before starting the tests.
  // Never reuse a running server: a run only talks to the server it started
  // from this checkout. A second run in the same checkout finds the port taken
  // and is refused.
  webServer: {
    command: 'yarn start',
    url: baseURL,
    env: { PORT: String(port) },
    reuseExistingServer: false,
    timeout: 120 * 1000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
