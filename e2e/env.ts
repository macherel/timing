import os from 'node:os';
import path from 'node:path';

/**
 * Port and working directory of the server the end-to-end tests run against: one server for each worker of Playwright
 * (started by playwright.config.ts), so that the test files run side by side. TEST_PARALLEL_INDEX is the number of the
 * worker, from 0, in the processes that run the tests; the config starts one server for each of them.
 */
export const WORKERS = Math.max(1, Number(process.env.E2E_WORKERS) || Math.min(6, Math.max(1, Math.floor(os.availableParallelism() / 2))));
export const BASE_PORT = 3990;
// Each server has its HTTP port, and its HTTPS port beside it (+ 1)
export const serverOf = (index: number) => ({
  port: BASE_PORT + 2 * index,
  workDir: path.join(os.tmpdir(), `timing-e2e-${index}`),
  // Where the server saves the working directory chosen from the config page, never in the settings of the user
  settingsFile: path.join(os.tmpdir(), `timing-e2e-${index}-settings.json`),
});
const own = serverOf(Number(process.env.TEST_PARALLEL_INDEX ?? 0));
export const PORT = own.port;
export const WORK_DIR = own.workDir;
export const SETTINGS_FILE = own.settingsFile;
