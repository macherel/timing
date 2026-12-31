import { defineConfig } from '@playwright/test';
import { PORT, serverOf, WORKERS } from './e2e/env';

/**
 * End-to-end tests: the built app (npm run build) in a browser, with simulated gates instead of USB devices.
 * Run with `npm run test:e2e`, which builds first.
 *
 * The browser is the installed Google Chrome. Set E2E_CHANNEL=chromium to use Playwright's own Chromium instead
 * (install it once with `npx playwright install chromium`).
 */
export default defineConfig({
  testDir: 'e2e',
  // A server has one run in progress at a time: each worker has its own server (see e2e/env.ts), and runs one test at a
  // time. E2E_WORKERS sets how many (by default half the processors, at most 6)
  workers: WORKERS,
  fullyParallel: true,
  // Tests run side by side, on a computer doing other things: more time than the defaults (30 s a test, 5 s an expect)
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'line' : 'list',
  use: {
    // The server of the worker: the config is read again in each worker, where TEST_PARALLEL_INDEX is set
    // By its address, here and in the tests: Playwright looks for an IPv6 address of localhost too, which takes 10 s on
    // a computer whose /etc/hosts has none, for each new connection
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: process.env.E2E_CHANNEL ?? 'chrome',
    // Texts and dates as in the assertions, whatever the language of the machine
    locale: 'en-US',
    // Without the confetti and the animations of the announcements: the same pages, much less work for the browser
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  webServer: Array.from({ length: WORKERS }, (_, index) => {
    const { port, workDir, settingsFile } = serverOf(index);
    return {
      // The HTTPS port is given: the config.yaml left by the tests of the last launch may turn HTTPS off
      command: `node backend/dist/server.js --work-dir "${workDir}" --port ${port} --https-port ${port + 1}`,
      url: `http://127.0.0.1:${port}/api/status`,
      env: { TIMING_SIMULATE_GATES: '1', TIMING_SETTINGS_FILE: settingsFile },
      reuseExistingServer: false,
      stdout: 'ignore' as const,
      stderr: 'pipe' as const,
    };
  }),
});
