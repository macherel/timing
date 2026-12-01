import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The working directory chosen at startup: --work-dir, TIMING_WORK_DIR, the one saved from the config page, then
 * TIMING_DEFAULT_WORK_DIR. The module reads them when it is imported: each test imports it again.
 */
const env = { ...process.env };
let dir: string;
let settings: string;

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timing-workdir-'));
    settings = path.join(dir, 'settings', 'settings.json');
    process.env.TIMING_SETTINGS_FILE = settings;
    delete process.env.TIMING_WORK_DIR;
    process.env.TIMING_DEFAULT_WORK_DIR = path.join(dir, 'data');
    vi.resetModules();
});

afterEach(() => {
    process.env = { ...env };
    fs.rmSync(dir, { recursive: true, force: true });
});

const load = () => import('../src/utils/workDir.js');
const save = (workDir: string) => {
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, JSON.stringify({ workDir }));
};

describe('working directory at startup', () => {
    it('is the default one without a saved one', async () => {
        const { workDirInfo } = await load();
        expect(workDirInfo()).toEqual({ workDir: path.join(dir, 'data'), source: 'default', savedNotFound: null, settingsPath: settings });
    });

    it('is the saved one, which wins over the default one', async () => {
        save(dir);
        expect((await load()).workDirInfo()).toMatchObject({ workDir: dir, source: 'saved' });
    });

    it('skips a saved one that is not found', async () => {
        save(path.join(dir, 'unplugged'));
        expect((await load()).workDirInfo()).toMatchObject({ workDir: path.join(dir, 'data'), source: 'default', savedNotFound: path.join(dir, 'unplugged') });
    });

    it('is TIMING_WORK_DIR, which wins over the saved one', async () => {
        save(dir);
        process.env.TIMING_WORK_DIR = path.join(dir, 'env');
        expect((await load()).workDirInfo()).toMatchObject({ workDir: path.join(dir, 'env'), source: 'environment' });
    });

    it('is saved when changed, keeping the other settings, and read back at the next start', async () => {
        fs.mkdirSync(path.dirname(settings), { recursive: true });
        fs.writeFileSync(settings, JSON.stringify({ other: 1 }));
        const chosen = path.join(dir, 'chosen');
        fs.mkdirSync(chosen);
        const { setWorkDir, getWorkDir, workDirPath } = await load();
        setWorkDir(chosen);
        expect(getWorkDir()).toBe(chosen);
        expect(workDirPath('config.yaml')).toBe(path.join(chosen, 'config.yaml'));
        expect(JSON.parse(fs.readFileSync(settings, 'utf8'))).toEqual({ other: 1, workDir: chosen });

        vi.resetModules();
        expect((await load()).workDirInfo()).toMatchObject({ workDir: chosen, source: 'saved' });
    });
});
