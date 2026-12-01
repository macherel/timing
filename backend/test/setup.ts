import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// Runs before each test file, before it imports the app: the app reads TIMING_WORK_DIR once, when it is imported
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'timing-test-'));
process.env.TIMING_WORK_DIR = workDir;
// The directory chosen from the config page is saved here, never in the settings of the user
const settingsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'timing-settings-'));
process.env.TIMING_SETTINGS_FILE = path.join(settingsDir, 'settings.json');

afterAll(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(settingsDir, { recursive: true, force: true });
});
