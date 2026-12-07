import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  use: {
    ...devices['iPhone 15'],
    browserName: 'chromium',
    headless: true,
    serviceWorkers: 'allow',
  },
});
