import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { listCompetitions } from '../src/services/competitions/folders.js';
import { loadParticipants } from '../src/services/competitions/participants.js';
import { parseDevicesConfig } from '../src/services/hardware/deviceConfig.js';
import { listSponsors } from '../src/services/sponsors.js';
import { workDir } from './helpers.js';

/**
 * sample-data/ is copied into the data folder of the release packages: the app must read it without a problem.
 */
const SAMPLE_DATA = path.resolve(import.meta.dirname, '../../sample-data');

beforeAll(() => fs.cpSync(SAMPLE_DATA, workDir(), { recursive: true }));

describe('sample data of the release packages', () => {
    it('has a valid config.yaml, without a sync key', () => {
        const { config, problems } = parseDevicesConfig(fs.readFileSync(path.join(SAMPLE_DATA, 'config.yaml'), 'utf8'));
        expect(problems).toEqual([]);
        expect(config?.devices.length).toBeGreaterThan(0);
        // Several lines, to show how they are configured
        expect(config?.lines?.length).toBeGreaterThan(1);
        // A shared key would sync unrelated computers that installed the same release
        expect(config?.sync).toBeUndefined();
    });

    it('has competitions whose participant files and settings have no problem', async () => {
        const competitions = await listCompetitions();
        expect(competitions.length).toBeGreaterThan(0);
        for (const { name, events } of competitions) {
            expect(events.length, name).toBeGreaterThan(0);
            for (const event of events) {
                const list = await loadParticipants(name, event);
                expect(list?.problems, `${name} / ${event}`).toEqual([]);
                expect(list?.participants.length, `${name} / ${event}`).toBeGreaterThan(0);
            }
        }
    });

    it('has sponsor images shown on the pages of its events', async () => {
        const [{ name, events }] = await listCompetitions();
        const sponsors = await listSponsors(name, events[0]);
        expect(sponsors.map(({ file, placement }) => `${file}: ${placement}`)).toEqual([
            '01-CNM.png: left',
            '02-CFM.svg: left',
        ]);
    });
});
