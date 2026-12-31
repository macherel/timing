import { beforeEach, describe, expect, it } from 'vitest';
import { buildManifest, isFolderName, syncedFilePath } from '../src/services/syncService.js';
import { resetWorkDir, workDir, writeFiles } from './helpers.js';

describe('names received from peers', () => {
    it('only allows competition files: <competition>/<event>/<file> with a synced extension', () => {
        expect(syncedFilePath('CFM26/100m/men.csv')).toBe(`${workDir()}/CFM26/100m/men.csv`);
        expect(syncedFilePath('CFM26/100m/config.yaml')).toBe(`${workDir()}/CFM26/100m/config.yaml`);
        expect(syncedFilePath('CFM26/100m/results-reset.yaml')).toBe(`${workDir()}/CFM26/100m/results-reset.yaml`);
        // The rules of an event
        expect(syncedFilePath('CFM26/100m/rules.md')).toBe(`${workDir()}/CFM26/100m/rules.md`);
        expect(syncedFilePath('CFM26/100m/rules.pdf')).toBe(`${workDir()}/CFM26/100m/rules.pdf`);
        expect(syncedFilePath('CFM26/100m/other.pdf')).toBeNull();
        expect(syncedFilePath('CFM26/100m/backup/2026-11-05_08-03-09/men.csv')).toBe(`${workDir()}/CFM26/100m/backup/2026-11-05_08-03-09/men.csv`);
        for (const path of [
            'config.yaml',
            'CFM26/men.csv',
            'CFM26/100m/CFM26-100m-results.csv',
            'CFM26/100m/notes.txt',
            'CFM26/100m/.hidden.csv',
            '../100m/men.csv',
            'CFM26/../men.csv',
            'CFM26/100m/sub/men.csv',
            'CFM26/100m/backup/men.csv',
            'CFM26/100m/backup/2026/notes.txt',
            'CFM26/100m/backup/2026/.hidden.csv',
            'CFM26/100m/backup/.2026/men.csv',
            'CFM26/100m/backup/2026/sub/men.csv',
            'CFM26/100m/other/2026/men.csv',
            'CFM26/100m\\x/men.csv',
            42,
        ]) {
            expect(syncedFilePath(path), String(path)).toBeNull();
        }
    });

    it('only allows plain folder names', () => {
        expect(isFolderName('CFM26')).toBe(true);
        for (const name of ['', '.', '..', '.git', 'a/b', 'a\\b', 'C:', null]) expect(isFolderName(name), String(name)).toBe(false);
    });
});

describe('buildManifest', () => {
    beforeEach(resetWorkDir);

    it('lists the competition files with their hash, and a digest of each results file', async () => {
        writeFiles({
            'config.yaml': 'devices: []',
            'CFM26/100m/men.csv': '1;Hugo',
            'CFM26/100m/notes.txt': 'not synced',
            'CFM26/100m/backup/2026-11-05_08-03-09/men.csv': 'bib;name\n',
            'CFM26/100m/backup/2026-11-05_08-03-09/notes.txt': 'not synced',
            'CFM26/100m/CFM26-100m-results.csv': 'bib;name;start;finish;status;updated\n',
        });
        const manifest = await buildManifest();
        expect(manifest.files.map((f) => f.path)).toEqual(['CFM26/100m/men.csv', 'CFM26/100m/backup/2026-11-05_08-03-09/men.csv']);
        expect(manifest.files[0].hash).toMatch(/^[0-9a-f]{64}$/);
        expect(manifest.results).toEqual([{ competition: 'CFM26', event: '100m', digest: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
    });

    it('gives the same results digest whatever the order of the lines', async () => {
        const lines = ['7;A;2026-11-05T10:00:00Z;2026-11-05T10:00:10Z;OK;x', '8;B;2026-11-05T10:01:00Z;2026-11-05T10:01:10Z;OK;y'];
        writeFiles({ 'E/D1/E-D1-results.csv': `bib;name;start;finish;status;updated\n${lines.join('\n')}\n` });
        writeFiles({ 'E/D2/E-D2-results.csv': `bib;name;start;finish;status;updated\n${[...lines].reverse().join('\n')}\n` });
        const [first, second] = (await buildManifest()).results;
        expect(first.digest).toBe(second.digest);
    });
});

describe('portraits', () => {
    beforeEach(resetWorkDir);

    it('allows the portraits.yaml and the portraits of an event, and lists them', async () => {
        expect(syncedFilePath('CFM26/Finals/portraits/12.jpg')).toBe(`${workDir()}/CFM26/Finals/portraits/12.jpg`);
        expect(syncedFilePath('CFM26/Finals/portraits/portraits.yaml')).toBe(`${workDir()}/CFM26/Finals/portraits/portraits.yaml`);
        for (const path of ['CFM26/Finals/portraits/notes.txt', 'CFM26/Finals/portraits/.12.jpg', 'CFM26/portraits/12.jpg', 'CFM26/Finals/portraits/x/12.jpg', 'CFM26/Finals/other/12.jpg']) {
            expect(syncedFilePath(path), path).toBeNull();
        }
        writeFiles({ 'CFM26/Finals/config.yaml': '', 'CFM26/Finals/portraits/12.jpg': 'x', 'CFM26/Finals/portraits/notes.txt': 'x' });
        const paths = (await buildManifest()).files.map((file) => file.path);
        expect(paths).toContain('CFM26/Finals/portraits/12.jpg');
        expect(paths).not.toContain('CFM26/Finals/portraits/notes.txt');
    });
});

describe('competition lock', () => {
    beforeEach(resetWorkDir);

    it('allows the competition.yaml of a competition, and lists it', async () => {
        expect(syncedFilePath('CFM26/competition.yaml')).toBe(`${workDir()}/CFM26/competition.yaml`);
        for (const path of ['competition.yaml', 'sponsors/competition.yaml', '../competition.yaml']) expect(syncedFilePath(path), path).toBeNull();
        writeFiles({ 'CFM26/100m/men.csv': '1;Hugo', 'CFM26/competition.yaml': 'locked: true\n' });
        expect((await buildManifest()).files.map((file) => file.path)).toContain('CFM26/competition.yaml');
    });
});

describe('themes', () => {
    beforeEach(resetWorkDir);

    it('allows the theme.yaml of the working directory and of a competition, and lists them', async () => {
        expect(syncedFilePath('theme.yaml')).toBe(`${workDir()}/theme.yaml`);
        expect(syncedFilePath('CFM26/theme.yaml')).toBe(`${workDir()}/CFM26/theme.yaml`);
        for (const path of ['sponsors/theme.yaml', 'CFM26/other.yaml', 'CFM26/.theme.yaml', '../theme.yaml']) {
            expect(syncedFilePath(path), path).toBeNull();
        }
        writeFiles({ 'theme.yaml': 'mode: light\n', 'CFM26/100m/men.csv': '1;Hugo', 'CFM26/theme.yaml': 'mode: dark\n', 'CFM26/other.yaml': 'not synced' });
        const paths = (await buildManifest()).files.map((file) => file.path);
        expect(paths).toContain('theme.yaml');
        expect(paths).toContain('CFM26/theme.yaml');
        expect(paths).not.toContain('CFM26/other.yaml');
    });
});

describe('sponsors folders', () => {
    beforeEach(resetWorkDir);

    it('allows the sponsors.yaml and images of the sponsors folders of the working directory, a competition and an event', () => {
        expect(syncedFilePath('sponsors/bank.png')).toBe(`${workDir()}/sponsors/bank.png`);
        expect(syncedFilePath('sponsors/sponsors.yaml')).toBe(`${workDir()}/sponsors/sponsors.yaml`);
        expect(syncedFilePath('CFM26/sponsors/club.svg')).toBe(`${workDir()}/CFM26/sponsors/club.svg`);
        expect(syncedFilePath('CFM26/100m/sponsors/town.webp')).toBe(`${workDir()}/CFM26/100m/sponsors/town.webp`);
        for (const path of [
            'sponsors/notes.txt',
            'sponsors/.hidden.png',
            'sponsors/sub/bank.png',
            'CFM26/sponsors/config.yaml',
            'sponsors/sponsors/bank.png',
            'CFM26/100m/x/sponsors/bank.png',
            '../sponsors/bank.png',
        ]) {
            expect(syncedFilePath(path), path).toBeNull();
        }
    });

    it('lists their sponsors.yaml and images, not those removed', async () => {
        writeFiles({
            'CFM26/100m/men.csv': '1;Hugo',
            'sponsors/bank.png': 'png',
            'sponsors/old.png': 'removed, but copied back by a peer',
            'sponsors/notes.txt': 'not synced',
            'sponsors/sponsors.yaml': 'images:\n  bank.png: right\nremoved:\n  - old.png\n',
            'CFM26/sponsors/club.svg': '<svg/>',
            'CFM26/100m/sponsors/town.webp': 'webp',
        });
        expect((await buildManifest()).files.map((f) => f.path)).toEqual([
            'CFM26/100m/men.csv',
            'sponsors/sponsors.yaml',
            'sponsors/bank.png',
            'CFM26/sponsors/club.svg',
            'CFM26/100m/sponsors/town.webp',
        ]);
    });
});
