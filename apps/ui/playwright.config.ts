/// <reference types="node" />
import { defineConfig, devices } from '@playwright/test';

// Browser tests (#213) of the built dashboard. e2e/run.sh starts what they need and sets
// PAGE_E2E_URL, PAGE_E2E_API_TOKEN and PAGE_E2E_WEBHOOK_SECRET.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  // Each page load opens a /ui socket, which the orchestrator limits to 30 a minute.
  workers: 2,
  forbidOnly: !!process.env.CI,
  // A test that only passes on a second try is a bug to look at, not to hide.
  retries: 0,
  // Room for an issue to go through triage and a fake run first.
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.PAGE_E2E_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
