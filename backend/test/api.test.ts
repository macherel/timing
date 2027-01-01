import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile, resetWorkDir, workDir, writeFiles } from './helpers.js';

/**
 * The HTTP API, called over HTTP on a random port, with simulated gates for the crossings.
 */
let server: Server;
let base: string;

beforeAll(async () => {
    // Read when the routes are imported
    process.env.TIMING_SIMULATE_GATES = '1';
    const { default: apiRouter } = await import('../src/routes/api.js');
    const app = express();
    const { jsonBody, restrictNetworkAccess } = await import('../src/utils/networkAccess.js');
    app.use('/api', restrictNetworkAccess);
    app.use(jsonBody());
    app.use('/api', apiRouter);
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

afterAll(() => {
    server.close();
    delete process.env.TIMING_SIMULATE_GATES;
});

beforeEach(async () => {
    resetWorkDir();
    writeFiles({ 'CFM26/100m/men.csv': 'bib;name\n7;Hugo Guérin\n12;Léa Martin\n' });
    // Reads config.yaml again: none, so the simulated lines
    await call('POST', '/simulate/reset');
});

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    const response = await fetch(`${base}${path}`, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
}

const cross = (gate: string, line?: string) => call('POST', '/simulate/crossing', { gate, line });

describe('https', () => {
    it('has no HTTPS server in the tests, so no authority to give', async () => {
        expect(await call('GET', '/https')).toEqual({ status: 200, body: { port: null, problem: null, urls: [], caFingerprint: null } });
        expect(await call('GET', '/https/ca.crt')).toEqual({ status: 404, body: { problems: ['This computer has no HTTPS.'] } });
    });
});

describe('competitions and participants', () => {
    it('lists the competitions with the working directory', async () => {
        expect(await call('GET', '/competitions')).toEqual({
            status: 200,
            body: { workDir: workDir(), competitions: [{ name: 'CFM26', events: ['100m'] }] },
        });
    });

    it('gives the participants with the settings, and 404 for an unknown event', async () => {
        const { status, body } = await call('GET', '/competitions/CFM26/100m/participants');
        expect(status).toBe(200);
        expect(body.participants.map((p: any) => p.bib)).toEqual(['7', '12']);
        expect(body.settings).toEqual({ measure: 'time', format: 'ranking', finalsSource: null, finalists: 8, finalsExcluded: [], finalsFilter: null, rankedFilter: null, smallFinal: false, waitForOpponent: true, livePortraits: true, bracketSeeds: 'first', portraitStyle: 'creature', announcements: true, duelSeconds: 6.5, winnerSeconds: 7.5, podiumSeconds: 9, attempts: null, attemptsPerDistance: null, minDistance: null, allowDistanceChange: false, start: null, end: null, access: 'auto', best: 'shortest', precision: 'hundredth', rounding: 'up', recentRuns: 3, resultRows: 5, rankingRows: 5, highlightSeconds: 15, highlightUntilNext: false, virtualRanking: false, liveColumns: null, resultsColumns: null, displayName: '', trigger: 'gates', triggerKey: 'Space', focusFlash: true, focusSound: true, udaHeader: false, udaColumns: null, udaSeparator: ',', udaSort: 'bib' });
        expect((await call('GET', '/competitions/CFM26/nope/participants')).status).toBe(404);
    });
});

describe('other computers of the network', () => {
    const remote = async (path: string) => {
        const response = await fetch(`${base}${path}`, { headers: { 'X-Forwarded-For': '192.0.2.10' } });
        return { status: response.status, body: (await response.json()) as any };
    };
    const names = async () => (await remote('/competitions')).body.competitions.map((competition: any) => competition.name);

    it('only show the competitions with an open event, with all their events', async () => {
        writeFiles({
            'CFM26/200m/config.yaml': 'access: locked\n',
            'Locked/100m/config.yaml': 'access: locked\n',
            'Over/100m/config.yaml': 'start: 2020-01-01T08:00Z\nend: 2020-01-02T08:00Z\n',
            'Later/100m/config.yaml': 'start: 2999-01-01T08:00Z\n',
            'Always/100m/config.yaml': 'end: 2020-01-02T08:00Z\naccess: open\n',
            'Locked/theme.yaml': 'mode: dark\n',
        });
        fs.mkdirSync(path.join(workDir(), 'Empty'));
        expect((await remote('/competitions')).body).toEqual({
            workDir: '',
            competitions: [
                { name: 'Always', events: ['100m'], openEvent: '100m' },
                { name: 'CFM26', events: ['100m', '200m'], openEvent: '100m' },
            ],
        });
        // On this computer, all of them
        expect((await call('GET', '/competitions')).body.competitions).toHaveLength(6);

        for (const route of ['settings', 'participants', 'results', 'standings', 'finals', 'sponsors', 'portraits']) {
            expect((await remote(`/competitions/CFM26/200m/${route}`)).status, route).toBe(200);
            expect((await remote(`/competitions/Locked/100m/${route}`)).status, route).toBe(404);
        }
        expect((await remote('/competitions/Locked/theme')).status).toBe(404);
        expect((await remote('/sponsors/event/Locked/100m/bank.png')).body.problems).toEqual(['Unknown competition or event.']);
        expect((await call('GET', '/competitions/Locked/100m/results')).status).toBe(200);
    });

    it('follow the settings, and leave out of the live page what is timed in a closed competition', async () => {
        const { messagesForOthers } = await import('../src/services/openCompetitions.js');
        await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: '100m', bib: '7' });
        const runs = async () => (await remote('/live')).body.instances[0].lines.map((line: any) => line.run.status);
        const { instances } = (await call('GET', '/live')).body;
        expect(await names()).toEqual(['CFM26']);
        expect(await runs()).toContain('ready');
        const sync = { type: 'SYNC_UPDATE', competition: 'CFM26', event: '100m' } as const;
        expect(await messagesForOthers(sync)).toEqual([sync, { type: 'COMPETITIONS_UPDATE' }]);

        writeFiles({ 'CFM26/100m/config.yaml': 'access: locked\n' });
        expect(await names()).toEqual([]);
        expect(await runs()).not.toContain('ready');
        expect(JSON.stringify(await messagesForOthers({ type: 'LIVE_UPDATE', instances }))).not.toContain('CFM26');
        expect(await messagesForOthers(sync)).toEqual([{ type: 'COMPETITIONS_UPDATE' }]);
        expect(await messagesForOthers({ type: 'RULES_UPDATE', competition: 'CFM26', event: '100m' })).toEqual([]);
        expect(await messagesForOthers({ type: 'THEME_UPDATE', competition: null })).toHaveLength(1);
    });
});

describe('competition lock', () => {
    it('locks every event whatever its settings, then gives them back their own', async () => {
        writeFiles({ 'CFM26/100m/config.yaml': 'access: open\n' });
        const ready = () => call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: '100m', bib: '7' });
        const remoteList = async () =>
            ((await (await fetch(`${base}/competitions`, { headers: { 'X-Forwarded-For': '192.0.2.10' } })).json()) as any).competitions;
        expect(await remoteList()).toHaveLength(1);

        expect(await call('PUT', '/competitions/CFM26/lock', { locked: true })).toEqual({ status: 200, body: { locked: true } });
        expect((await call('GET', '/competitions')).body.competitions).toEqual([{ name: 'CFM26', events: ['100m'], locked: true }]);
        expect(await ready()).toMatchObject({ status: 409, body: { problems: ['CFM26 / 100m is closed: its competition is locked.'] } });
        expect(await remoteList()).toEqual([]);
        expect((await call('GET', '/competitions/CFM26/100m/settings')).body.settings.access).toBe('open');

        await call('PUT', '/competitions/CFM26/lock', { locked: false });
        // Written, not deleted: the other computers unlock it too
        expect(readFile('CFM26/competition.yaml')).toContain('locked: false');
        expect((await call('GET', '/competitions')).body.competitions).toEqual([{ name: 'CFM26', events: ['100m'] }]);
        expect(await remoteList()).toHaveLength(1);
        expect((await ready()).status).toBe(200);
    });

    it('publishes a competition or withdraws it, without changing its lock', async () => {
        await call('PUT', '/competitions/CFM26/lock', { locked: true });
        expect(await call('PUT', '/competitions/CFM26/published', { published: true })).toEqual({ status: 200, body: { published: true } });
        expect((await call('GET', '/competitions')).body.competitions).toEqual([{ name: 'CFM26', events: ['100m'], locked: true, published: true }]);
        await call('PUT', '/competitions/CFM26/lock', { locked: false });
        expect((await call('GET', '/competitions')).body.competitions).toEqual([{ name: 'CFM26', events: ['100m'], published: true }]);
        await call('PUT', '/competitions/CFM26/published', { published: false });
        expect((await call('GET', '/competitions')).body.competitions).toEqual([{ name: 'CFM26', events: ['100m'] }]);

        expect((await call('PUT', '/competitions/CFM26/published', { published: 1 })).status).toBe(400);
        expect((await call('PUT', '/competitions/Nope/published', { published: true })).status).toBe(404);
        expect((await call('GET', '/mirror')).body).toMatchObject({ enabled: false, connected: false });
    });

    it('refuses changes of the results of a locked competition', async () => {
        await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: '100m', bib: '7' });
        await cross('start');
        await cross('finish');
        const [run] = await waitForResults(1);
        await call('PUT', '/competitions/CFM26/lock', { locked: true });
        const change = { bib: '7', start: run.start, status: 'invalid' };
        expect((await call('PATCH', '/competitions/CFM26/100m/results', change)).status).toBe(409);
    });

    it('refuses an unknown competition or a wrong value', async () => {
        expect((await call('PUT', '/competitions/Nope/lock', { locked: true })).status).toBe(404);
        expect((await call('PUT', '/competitions/CFM26/lock', {})).status).toBe(400);
    });
});

describe('creating competitions and events', () => {
    it('creates a competition, then an event in it with its settings file', async () => {
        expect(await call('POST', '/competitions', { name: ' UNICON22 ' })).toEqual({ status: 201, body: { competition: 'UNICON22' } });
        expect((await call('GET', '/competitions')).body.competitions).toContainEqual({ name: 'UNICON22', events: [] });

        expect(await call('POST', '/competitions/UNICON22/events', { name: 'Slalom' })).toEqual({
            status: 201,
            body: { competition: 'UNICON22', event: 'Slalom' },
        });
        expect((await call('GET', '/competitions')).body.competitions).toContainEqual({ name: 'UNICON22', events: ['Slalom'] });
        expect(readFile('UNICON22/Slalom/config.yaml')).toContain('access: auto');
        expect((await call('GET', '/competitions/UNICON22/Slalom/participants')).body.participants).toEqual([]);
    });

    it('refuses a name that exists already, case ignored', async () => {
        expect(await call('POST', '/competitions', { name: 'cfm26' })).toEqual({ status: 409, body: { problems: ['The competition CFM26 already exists.'] } });
        expect(await call('POST', '/competitions/CFM26/events', { name: '100M' })).toEqual({
            status: 409,
            body: { problems: ['The event 100m already exists.'] },
        });
    });

    it('refuses names that are not valid folder names everywhere', async () => {
        for (const name of ['', '  ', 'a/b', '..', '.hidden', 'end.', 'what?', 'CON', 'nul.txt', 'x'.repeat(65)]) {
            expect((await call('POST', '/competitions', { name })).status, name).toBe(422);
        }
        // /api/<event>/race would be an API URL
        expect((await call('POST', '/competitions', { name: 'API' })).status).toBe(422);
        expect((await call('POST', '/competitions/CFM26/events', { name: 'api' })).status).toBe(201);
        expect((await call('POST', '/competitions', {})).status).toBe(400);
    });

    it('gives a new event the UDA export format of the last event saved that measures a time', async () => {
        const columns = (value: string) => `udaColumns:\n  - title: T\n    value: "${value}"\n`;
        writeFiles({
            'CFM26/old/config.yaml': `udaHeader: true\n${columns('{bib}')}`,
            'CFM26/jump/config.yaml': `measure: distance\n${columns('{distance}')}`,
            'CFM26/last/config.yaml': `udaSeparator: ";"\nudaSort: "-rank"\n${columns('{rank}')}`,
        });
        const at = (relative: string, minutes: number) => {
            const time = new Date(Date.UTC(2026, 10, 5, 10, minutes));
            fs.utimesSync(path.join(workDir(), relative), time, time);
        };
        at('CFM26/old/config.yaml', 1);
        at('CFM26/last/config.yaml', 2);
        at('CFM26/jump/config.yaml', 3);

        const { formats } = (await call('GET', '/uda-formats')).body;
        expect(formats.map((format: any) => `${format.competition}/${format.event}`).slice(0, 3)).toEqual(['CFM26/jump', 'CFM26/last', 'CFM26/old']);
        expect(formats[1]).toEqual({
            competition: 'CFM26',
            event: 'last',
            measure: 'time',
            udaHeader: false,
            udaColumns: [{ title: 'T', value: '{rank}' }],
            udaSeparator: ';',
            udaSort: '-rank',
            updated: '2026-11-05T10:02:00.000Z',
        });

        expect((await call('POST', '/competitions/CFM26/events', { name: 'new' })).status).toBe(201);
        expect((await call('GET', '/competitions/CFM26/new/settings')).body.settings).toMatchObject({
            measure: 'time',
            udaHeader: false,
            udaColumns: [{ title: 'T', value: '{rank}' }],
            udaSeparator: ';',
            udaSort: '-rank',
        });
    });

    it('needs an existing competition for an event', async () => {
        expect(await call('POST', '/competitions/NOPE/events', { name: 'Slalom' })).toEqual({ status: 404, body: { problems: ['Unknown competition.'] } });
        expect(await call('POST', '/competitions/..%2F..%2Ftmp/events', { name: 'x' })).toMatchObject({ status: 404 });
    });
});

describe('event types', () => {
    const jump = { measure: 'distance', attempts: 12, attemptsPerDistance: 3, minDistance: 100, udaColumns: [{ title: '', value: '{distance}', extra: 'dropped' }] };

    it('lists the types in alphabetical order, whatever their case, accents and place in the file', async () => {
        writeFiles({ 'event-types.yaml': 'types:\n  - name: Slalom\n  - name: 100m\n  - name: épreuve lente\n  - name: Finale\n  - name: 50m\n' });
        expect((await call('GET', '/event-types')).body.types.map((type: any) => type.name)).toEqual(['50m', '100m', 'épreuve lente', 'Finale', 'Slalom']);
    });

    it('adds, lists, changes, renames and removes a type, kept in event-types.yaml', async () => {
        expect(await call('GET', '/event-types')).toEqual({ status: 200, body: { types: [], problems: [] } });

        // The period and access belong to each competition: left out
        const created = await call('POST', '/event-types', { name: ' Long jump ', settings: { ...jump, start: '2026-11-05T07:00Z', access: 'locked' } });
        expect(created.status).toBe(201);
        expect(created.body.type).toEqual({
            name: 'Long jump',
            settings: {
                measure: 'distance',
                format: 'ranking', finalsSource: null,
                finalists: 8,
                finalsFilter: null,
                rankedFilter: null,
                smallFinal: false,
                waitForOpponent: true,
                livePortraits: true,
                bracketSeeds: 'first',
                portraitStyle: 'creature',
                announcements: true,
                duelSeconds: 6.5,
                winnerSeconds: 7.5,
                podiumSeconds: 9,
                attempts: 12,
                attemptsPerDistance: 3,
                minDistance: 100,
                allowDistanceChange: false,
                best: 'shortest',
                precision: 'hundredth',
                rounding: 'up',
                recentRuns: 3,
                resultRows: 5,
                rankingRows: 5,
                highlightSeconds: 15,
                highlightUntilNext: false,
                virtualRanking: false,
                liveColumns: null,
                resultsColumns: null,
                trigger: 'gates',
                triggerKey: 'Space',
                focusFlash: true,
                focusSound: true,
                udaHeader: false,
                udaColumns: [{ title: '', value: '{distance}' }],
                udaSeparator: ',',
                udaSort: 'bib',
            },
        });
        expect(readFile('event-types.yaml')).toContain('- name: Long jump');
        expect(readFile('event-types.yaml')).not.toMatch(/(start|end|access|extra):/);
        expect((await call('POST', '/event-types', { name: 'Slow race', settings: { best: 'longest' } })).status).toBe(201);
        expect((await call('GET', '/event-types')).body.types.map((type: any) => type.name)).toEqual(['Long jump', 'Slow race']);

        const changed = await call('PUT', '/event-types/long%20JUMP', { name: 'Jump', settings: { ...jump, attempts: 6 } });
        expect(changed).toMatchObject({ status: 200, body: { type: { name: 'Jump', settings: { attempts: 6 } } } });
        expect((await call('GET', '/event-types')).body.types.map((type: any) => type.name)).toEqual(['Jump', 'Slow race']);

        expect(await call('DELETE', '/event-types/Jump')).toEqual({ status: 200, body: {} });
        expect((await call('GET', '/event-types')).body.types.map((type: any) => type.name)).toEqual(['Slow race']);
    });

    it('refuses a name taken or missing, invalid settings, and unknown types', async () => {
        await call('POST', '/event-types', { name: 'Jump', settings: jump });
        await call('POST', '/event-types', { name: 'Race', settings: {} });
        expect(await call('POST', '/event-types', { name: 'jump', settings: {} })).toEqual({
            status: 409,
            body: { problems: ['The event type Jump already exists.'] },
        });
        expect((await call('PUT', '/event-types/Race', { name: 'JUMP', settings: {} })).status).toBe(409);
        // Its own name, in another case
        expect((await call('PUT', '/event-types/Race', { name: 'RACE', settings: {} })).status).toBe(200);
        for (const name of [undefined, '', '  ', 'a\nb', 'x'.repeat(65)]) {
            expect((await call('POST', '/event-types', { name, settings: {} })).status, String(name)).toBe(422);
        }
        expect((await call('POST', '/event-types', { name: 'Other' })).status).toBe(422);
        expect((await call('POST', '/event-types', { name: 'Other', settings: { attempts: 0 } })).status).toBe(422);
        expect((await call('PUT', '/event-types/nope', { name: 'nope', settings: {} })).status).toBe(404);
        expect((await call('DELETE', '/event-types/nope')).status).toBe(404);
    });

    it('lists the problems of the file, and does not write over a file it cannot read', async () => {
        writeFiles({ 'event-types.yaml': 'types:\n  - name: A\n    attempts: 0\n    start: 2026-11-05T07:00Z\n  - measure: time\n  - name: a\n' });
        expect((await call('GET', '/event-types')).body).toEqual({
            types: [{ name: 'A', settings: expect.objectContaining({ attempts: null }) }],
            problems: [
                'event-types.yaml, A: attempts must be a whole number from 1 (attempts are unlimited)',
                'event-types.yaml: type 2 has no name and is ignored',
                'event-types.yaml: type "a" is written twice, the second one is ignored',
            ],
        });

        writeFiles({ 'event-types.yaml': 'types: [' });
        const { body } = await call('GET', '/event-types');
        expect(body.types).toEqual([]);
        expect(body.problems).toHaveLength(1);
        expect((await call('POST', '/event-types', { name: 'B', settings: {} })).status).toBe(409);
        expect(readFile('event-types.yaml')).toBe('types: [');
    });

    it('gives a new event the settings of a type, without a period', async () => {
        await call('POST', '/event-types', { name: 'Jump', settings: jump });
        expect(await call('POST', '/competitions/CFM26/events', { name: 'Long jump', type: 'jump' })).toEqual({
            status: 201,
            body: { competition: 'CFM26', event: 'Long jump' },
        });
        expect((await call('GET', '/competitions/CFM26/Long%20jump/settings')).body.settings).toMatchObject({
            measure: 'distance',
            attempts: 12,
            attemptsPerDistance: 3,
            minDistance: 100,
            udaColumns: [{ title: '', value: '{distance}' }],
            start: null,
            end: null,
            access: 'auto',
        });

        expect(await call('POST', '/competitions/CFM26/events', { name: 'Other', type: 'nope' })).toEqual({
            status: 422,
            body: { problems: ['Unknown event type.'] },
        });
        expect((await call('POST', '/competitions/CFM26/events', { name: 'Other', type: 3 })).status).toBe(400);
        expect((await call('GET', '/competitions')).body.competitions).toContainEqual({ name: 'CFM26', events: ['100m', 'Long jump'] });
    });

    it('gives a new event the finals settings of a type, with the event that gives the finalists', async () => {
        const finals = { format: 'finals', finalsSource: '100m', finalists: 4, rankedFilter: { column: 'Nation', match: 'equals', value: 'FRA' }, finalsExcluded: ['7'] };
        const { body } = await call('POST', '/event-types', { name: 'Final', settings: finals });
        expect(body.type.settings).toMatchObject({ finalsSource: '100m', rankedFilter: finals.rankedFilter });
        expect(body.type.settings).not.toHaveProperty('finalsExcluded');
        await call('POST', '/competitions/CFM26/events', { name: 'Final 100m', type: 'Final' });
        const settings = async (event: string) => (await call('GET', `/competitions/CFM26/${event}/settings`)).body.settings;
        expect(await settings('Final%20100m')).toMatchObject({ ...finals, finalsExcluded: [] });
        // Not itself
        await call('POST', '/event-types', { name: 'Own', settings: { ...finals, finalsSource: 'Own' } });
        await call('POST', '/competitions/CFM26/events', { name: 'Own', type: 'Own' });
        expect((await settings('Own')).finalsSource).toBeNull();
    });

    describe('rules', () => {
        const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
        const put = (url: string, body: string | Buffer) => fetch(`${base}${url}`, { method: 'PUT', body, headers: { 'Content-Type': 'application/octet-stream' } });
        const rules = async (url: string) => (await call('GET', `${url}/rules`)).body.rules;
        const text = (value: string) => ({ kind: 'markdown', text: value });

        it('keeps the rules of a type, which follow it when it is renamed and go with it', async () => {
            await call('POST', '/event-types', { name: 'Saut/été ..', settings: jump });
            const url = `/event-types/${encodeURIComponent('Saut/été ..')}`;
            expect(await rules(url)).toBeNull();
            expect((await put(`${url}/rules/markdown`, '# Jump')).status).toBe(204);
            expect(await rules(url)).toEqual(text('# Jump'));
            await call('PUT', url, { name: 'Jump', settings: jump });
            expect(await rules('/event-types/JUMP')).toEqual(text('# Jump'));
            expect((await call('GET', `${url}/rules`)).status).toBe(404);

            expect((await put('/event-types/Jump/rules/pdf', PDF)).status).toBe(204);
            expect(await rules('/event-types/Jump')).toMatchObject({ kind: 'pdf', size: PDF.length });
            const pdf = await fetch(`${base}/event-types/Jump/rules.pdf`);
            expect(Buffer.from(await pdf.arrayBuffer())).toEqual(PDF);
            // Not taken for a competition
            expect((await call('GET', '/competitions')).body.competitions.map((competition: any) => competition.name)).toEqual(['CFM26']);

            await call('DELETE', '/event-types/Jump');
            await call('POST', '/event-types', { name: 'Jump', settings: jump });
            expect(await rules('/event-types/Jump')).toBeNull();
        });

        it('gives a copy of them to a new event, or to an event that asks, and back', async () => {
            await call('POST', '/event-types', { name: 'Jump', settings: jump });
            await put('/event-types/Jump/rules/markdown', '# Jump');
            await call('POST', '/competitions/CFM26/events', { name: 'Long jump', type: 'jump' });
            expect(await rules('/competitions/CFM26/Long%20jump')).toEqual(text('# Jump'));
            // A copy
            await put('/event-types/Jump/rules/markdown', '# Changed');
            expect(await rules('/competitions/CFM26/Long%20jump')).toEqual(text('# Jump'));

            const copy = (url: string, body: unknown) => fetch(`${base}${url}/rules/copy`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
            expect((await copy('/competitions/CFM26/100m', { type: 'Jump' })).status).toBe(204);
            expect(await rules('/competitions/CFM26/100m')).toEqual(text('# Changed'));
            await put('/competitions/CFM26/100m/rules/pdf', PDF);
            expect((await copy('/event-types/Jump', { competition: 'CFM26', event: '100m' })).status).toBe(204);
            expect(await rules('/event-types/Jump')).toMatchObject({ kind: 'pdf' });
            // Without rules, nothing changes
            await call('POST', '/event-types', { name: 'Race', settings: {} });
            expect((await copy('/competitions/CFM26/100m', { type: 'Race' })).status).toBe(204);
            expect(await rules('/competitions/CFM26/100m')).toMatchObject({ kind: 'pdf' });
            expect((await copy('/competitions/CFM26/100m', { type: 'nope' })).status).toBe(404);
            expect((await copy('/event-types/Jump', { competition: 'CFM26', event: 'nope' })).status).toBe(404);
        });
    });
});

describe('files of an event', () => {
    async function upload(file: string, content: string): Promise<{ status: number; body: any }> {
        const response = await fetch(`${base}/competitions/CFM26/100m/files/${encodeURIComponent(file)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'text/csv' },
            body: content,
        });
        return { status: response.status, body: await response.json() };
    }

    it('lists the participant files and the files the app writes', async () => {
        writeFiles({ 'CFM26/100m/CFM26-100m-results.csv': 'bib;name;start;finish;status;updated\n', 'CFM26/100m/notes.txt': 'x' });
        const { status, body } = await call('GET', '/competitions/CFM26/100m/files');
        expect(status).toBe(200);
        expect(body.files.map((file: any) => [file.name, file.kind])).toEqual([
            ['CFM26-100m-results.csv', 'results'],
            ['men.csv', 'participants'],
        ]);
        expect(body.files[1]).toMatchObject({ size: Buffer.byteLength('bib;name\n7;Hugo Guérin\n12;Léa Martin\n'), modified: expect.stringMatching(/^\d{4}-/) });
        expect((await call('GET', '/competitions/CFM26/nope/files')).status).toBe(404);
    });

    it('saves the first participant file as <competition>-<event>-competitors.csv, then only replaces it', async () => {
        writeFiles({ 'CFM26/200m/config.yaml': 'access: auto\n' });
        const upload200 = (file: string, content: string) =>
            fetch(`${base}/competitions/CFM26/200m/files/${file}`, { method: 'PUT', headers: { 'Content-Type': 'text/csv' }, body: content }).then(
                async (response) => ({ status: response.status, body: await response.json() }),
            );
        expect(await upload200('export.csv', 'bib;name\n21;Ann Martin\n')).toEqual({ status: 201, body: { name: 'CFM26-200m-competitors.csv', created: true } });
        expect(readFile('CFM26/200m/CFM26-200m-competitors.csv')).toBe('bib;name\n21;Ann Martin\n');

        // Another file is refused, the file itself replaced
        expect(await upload200('other.csv', 'bib;name\n22;Bea Martin\n')).toEqual({
            status: 409,
            body: { problems: ['The event has its participant files already: replace one of them.'] },
        });
        expect(await upload200('CFM26-200m-competitors.csv', 'bib;name\n22;Bea Martin\n')).toEqual({
            status: 200,
            body: { name: 'CFM26-200m-competitors.csv', created: false },
        });
        expect((await call('GET', '/competitions/CFM26/200m/participants')).body.participants.map((p: any) => p.bib)).toEqual(['22']);
    });

    it('replaces one of several participant files, but adds none', async () => {
        writeFiles({ 'CFM26/100m/women.csv': 'bib;name\n21;Ann Martin\n' });
        expect((await upload('kids.csv', 'bib;name\n30;Zoé Petit\n')).status).toBe(409);

        // Another case: the file keeps its name
        expect(await upload('WOMEN.csv', 'bib;name\n22;Bea Martin\n')).toEqual({ status: 200, body: { name: 'women.csv', created: false } });
        expect(readFile('CFM26/100m/women.csv')).toBe('bib;name\n22;Bea Martin\n');
        expect((await call('GET', '/competitions/CFM26/100m/participants')).body.participants.map((p: any) => p.bib)).toEqual(['7', '12', '22']);
    });

    it('saves the results, then resets them, when the participants change', async () => {
        const run = '7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:00:10Z;OK;PC;Line 1;2026-11-05T10:00:10Z';
        writeFiles({ 'CFM26/100m/CFM26-100m-results.csv': `bib;name;start;finish;status;computer;line;updated\n${run}\n` });

        expect((await upload('men.csv', 'bib;name\n8;Max Petit\n')).status).toBe(200);
        expect((await call('GET', '/competitions/CFM26/100m/results')).body.results).toEqual([]);
        expect((await call('GET', '/competitions/CFM26/100m/participants')).body.participants.map((p: any) => p.bib)).toEqual(['8']);
        expect(readFile('CFM26/100m/CFM26-100m-results.csv')).toBeNull();
        expect(readFile('CFM26/100m/CFM26-100m-uda-results.csv')).toBeNull();

        // The backup, with the participants of before, is listed apart, the reset not at all
        const { files, backups } = (await call('GET', '/competitions/CFM26/100m/files')).body;
        expect(files.map((file: any) => file.name)).toEqual(['men.csv']);
        expect(backups).toEqual([
            {
                name: expect.stringMatching(/^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d$/),
                date: expect.stringMatching(/^\d{4}-/),
                files: expect.any(Array),
            },
        ]);
        // Each file suffixed by the date of the backup
        const date = backups[0].name;
        expect(backups[0].files.map((file: any) => [file.name, file.kind])).toEqual([
            [`CFM26-100m-results-${date}.csv`, 'results'],
            [`CFM26-100m-uda-results-${date}.csv`, 'uda'],
            [`CFM26-100m-men-${date}.csv`, 'participants'],
        ]);
        const backup = `${base}/competitions/CFM26/100m/backups/${date}`;
        expect(await (await fetch(`${backup}/CFM26-100m-results-${date}.csv`)).text()).toContain(run.replace(';OK;', ';;OK;'));
        expect(await (await fetch(`${backup}/CFM26-100m-men-${date}.csv`)).text()).toBe('bib;name\n7;Hugo Guérin\n12;Léa Martin\n');
        expect((await fetch(`${backup}/..%2F..%2Fconfig.yaml`)).status).toBe(404);
        expect((await fetch(`${base}/competitions/CFM26/100m/backups/nope/men.csv`)).status).toBe(404);
    });

    it('refuses what is not a participant file', async () => {
        expect(await upload('list.txt', 'x')).toEqual({ status: 422, body: { problems: ['A participant file must be a .csv file.'] } });
        expect((await upload('CFM26-100m-results.csv', 'x')).status).toBe(422);
        expect((await upload('config.yaml', 'x')).status).toBe(422);
        expect((await upload('a?.csv', 'x')).status).toBe(422);
        expect(await upload('empty.csv', '')).toEqual({ status: 400, body: { problems: ['The file is empty.'] } });
    });

    it('downloads a file of the event, and only those', async () => {
        const response = await fetch(`${base}/competitions/CFM26/100m/files/men.csv`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-disposition')).toContain('attachment; filename=men.csv');
        expect(await response.text()).toBe('bib;name\n7;Hugo Guérin\n12;Léa Martin\n');
        expect((await fetch(`${base}/competitions/CFM26/100m/files/..%2F..%2Fconfig.yaml`)).status).toBe(404);
        expect((await fetch(`${base}/competitions/CFM26/100m/files/nope.csv`)).status).toBe(404);
    });
});

describe('participants changed by hand', () => {
    const P = '/competitions/CFM26/100m/participants';
    const RESULTS = 'bib;name;start;finish;status;updated\n7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:00:12Z;OK;2026-11-05T10:00:12Z\n';

    it('lists the participants as written in their files, with the name columns of each file', async () => {
        writeFiles({
            'CFM26/100m/uda.csv': 'ID,LastName,FirstName,Age Group\r\n21,MARTIN,jean-luc,Sénior M\r\n',
            'CFM26/100m/CFM26-100m-results.csv': RESULTS,
        });
        const { status, body } = await call('GET', `${P}/editable`);
        expect(status).toBe(200);
        expect(body.files).toEqual([
            { name: 'men.csv', nameFields: ['name'] },
            { name: 'uda.csv', nameFields: ['firstName', 'lastName'] },
        ]);
        expect(body.participants).toEqual([
            { bib: '7', name: 'Hugo Guérin', category: '', file: 'men.csv', fields: { name: 'Hugo Guérin', firstName: '', lastName: '' }, timed: true },
            { bib: '12', name: 'Léa Martin', category: '', file: 'men.csv', fields: { name: 'Léa Martin', firstName: '', lastName: '' }, timed: false },
            { bib: '21', name: 'Jean-Luc Martin', category: 'Sénior M', file: 'uda.csv', fields: { name: '', firstName: 'jean-luc', lastName: 'MARTIN' }, timed: false },
        ]);
        expect((await call('GET', '/competitions/CFM26/nope/participants/editable')).status).toBe(404);
    });

    it('adds, changes and removes a participant in its file, keeping the results', async () => {
        writeFiles({ 'CFM26/100m/CFM26-100m-results.csv': RESULTS });
        const added = await call('POST', P, { bib: '3', fields: { name: 'Emma; "Mimi" Petit' }, category: '' });
        expect(added.status).toBe(201);
        expect(added.body.participants.map((p: any) => p.bib)).toEqual(['3', '7', '12']);
        expect(readFile('CFM26/100m/men.csv')).toBe('bib;name\n7;Hugo Guérin\n12;Léa Martin\n3;"Emma; ""Mimi"" Petit"\n');

        expect((await call('PUT', `${P}/12`, { bib: '13', fields: { name: 'Léa Martin-Dupont' } })).status).toBe(200);
        expect((await call('DELETE', `${P}/3`)).status).toBe(200);
        expect(readFile('CFM26/100m/men.csv')).toBe('bib;name\n7;Hugo Guérin\n13;Léa Martin-Dupont\n');
        expect(readFile('CFM26/100m/CFM26-100m-results.csv')).toBe(RESULTS);
        expect(readFile('CFM26/100m/CFM26-100m-uda-results.csv')).toContain('7,');
    });

    it('keeps the bib of a participant with runs, who cannot be removed, but changes their name', async () => {
        writeFiles({ 'CFM26/100m/CFM26-100m-results.csv': RESULTS });
        expect(await call('PUT', `${P}/7`, { bib: '8', fields: { name: 'Hugo' } })).toEqual({ status: 409, body: { problems: ['Bib 7 has runs: it cannot change.'] } });
        expect(await call('DELETE', `${P}/7`)).toEqual({ status: 409, body: { problems: ['Bib 7 has runs: it cannot be removed.'] } });
        expect((await call('PUT', `${P}/7`, { bib: '7', fields: { name: 'Hugo Guérin-Roy' }, category: '' })).status).toBe(200);
        expect(readFile('CFM26/100m/men.csv')).toBe('bib;name\n7;Hugo Guérin-Roy\n12;Léa Martin\n');
    });

    it('keeps the bib of a participant ready on a line', async () => {
        expect((await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: '100m', bib: '12' })).status).toBe(200);
        expect((await call('DELETE', `${P}/12`)).status).toBe(409);
    });

    it('refuses a bib already used or not a number, a participant without name, and unknown ones', async () => {
        expect(await call('POST', P, { bib: '12', fields: { name: 'X' } })).toEqual({ status: 409, body: { problems: ['Bib 12 is already used.'] } });
        expect((await call('PUT', `${P}/7`, { bib: '12', fields: { name: 'X' } })).status).toBe(409);
        expect((await call('POST', P, { bib: 'A1', fields: { name: 'X' } })).status).toBe(422);
        expect(await call('POST', P, { bib: '30', fields: { name: ' ' } })).toEqual({ status: 422, body: { problems: ['The participant has no name.'] } });
        expect((await call('POST', P, { bib: '30', fields: { name: 'X' }, file: 'nope.csv' })).status).toBe(404);
        expect((await call('PUT', `${P}/99`, { bib: '99', fields: { name: 'X' } })).status).toBe(404);
        expect((await call('DELETE', `${P}/99`)).status).toBe(404);
        expect((await call('POST', P, { bib: '30', fields: 'X' })).status).toBe(400);
        expect(readFile('CFM26/100m/men.csv')).toBe('bib;name\n7;Hugo Guérin\n12;Léa Martin\n');
    });

    it('writes the first and last names of a UDA export, with its separator and line endings', async () => {
        writeFiles({ 'CFM26/100m/uda.csv': 'ID,LastName,FirstName,Country,Age Group\r\n21,MARTIN,jean-luc,France,Sénior M\r\n' });
        await call('POST', P, { bib: '22', fields: { firstName: 'Ann', lastName: 'Roy' }, category: 'Junior F', file: 'uda.csv' });
        await call('PUT', `${P}/21`, { bib: '21', fields: { firstName: 'Jean-Luc', lastName: 'MARTIN' }, category: 'Expert M' });
        expect(readFile('CFM26/100m/uda.csv')).toBe('ID,LastName,FirstName,Country,Age Group\r\n21,MARTIN,Jean-Luc,France,Expert M\r\n22,Roy,Ann,,Junior F\r\n');
    });

    it('adds a category column, and a header to a file without one', async () => {
        writeFiles({ 'CFM26/100m/men.csv': '7;Hugo Guérin;x\n' });
        await call('POST', P, { bib: '12', fields: { name: 'Léa Martin' }, category: 'Sénior F' });
        expect(readFile('CFM26/100m/men.csv')).toBe('Bib;Name;;Category\n7;Hugo Guérin;x\n12;Léa Martin;;Sénior F\n');
        expect((await call('GET', '/competitions/CFM26/100m/participants')).body.participants).toEqual([
            { bib: '7', name: 'Hugo Guérin', category: '' },
            { bib: '12', name: 'Léa Martin', category: 'Sénior F' },
        ]);
    });

    it('keeps a Windows-1252 file so, and makes it UTF-8 with a BOM for a character it cannot hold', async () => {
        writeFiles({ 'CFM26/100m/men.csv': Buffer.from('bib;name\r\n7;Éloïse Vernier\r\n', 'latin1') });
        await call('POST', P, { bib: '8', fields: { name: 'Zoé Œuvray' } });
        expect(fs.readFileSync(path.join(workDir(), 'CFM26/100m/men.csv'))).toEqual(Buffer.from('bib;name\r\n7;Éloïse Vernier\r\n8;Zoé \x8Cuvray\r\n', 'latin1'));
        await call('POST', P, { bib: '9', fields: { name: 'Ōta' } });
        expect(readFile('CFM26/100m/men.csv')).toBe('\uFEFFbib;name\r\n7;Éloïse Vernier\r\n8;Zoé Œuvray\r\n9;Ōta\r\n');
    });

    it('creates the competitors file of an event without participants', async () => {
        writeFiles({ 'CFM26/200m/config.yaml': 'access: auto\n' });
        expect((await call('POST', '/competitions/CFM26/200m/participants', { bib: '1', fields: { name: 'Ann' }, category: 'Open' })).status).toBe(201);
        expect(readFile('CFM26/200m/CFM26-200m-competitors.csv')).toBe('Bib;Name;Category\r\n1;Ann;Open\r\n');
    });
});

describe('event settings', () => {
    it('saves valid settings and returns them as read back from config.yaml', async () => {
        const settings = { attempts: 3, start: '2026-11-05T08:00+01:00', end: null, access: 'open' };
        const { status, body } = await call('PUT', '/competitions/CFM26/100m/settings', { settings });
        expect(status).toBe(200);
        // Stored in UTC
        expect(body.settings).toEqual({
            measure: 'time',
            format: 'ranking',
            finalsSource: null,
            finalists: 8,
            finalsExcluded: [],
            finalsFilter: null,
            rankedFilter: null,
            smallFinal: false,
            waitForOpponent: true,
            livePortraits: true,
            bracketSeeds: 'first',
            portraitStyle: 'creature',
            announcements: true,
            duelSeconds: 6.5,
            winnerSeconds: 7.5,
            podiumSeconds: 9,
            attempts: 3,
            attemptsPerDistance: null,
            minDistance: null,
            allowDistanceChange: false,
            start: '2026-11-05T07:00Z',
            end: null,
            access: 'open',
            best: 'shortest',
            precision: 'hundredth',
            rounding: 'up',
            recentRuns: 3,
            resultRows: 5,
            rankingRows: 5,
            highlightSeconds: 15,
            highlightUntilNext: false,
            virtualRanking: false,
            liveColumns: null,
            resultsColumns: null,
            displayName: '',
            trigger: 'gates',
            triggerKey: 'Space',
            focusFlash: true,
            focusSound: true,
            udaHeader: false,
            udaColumns: null,
            udaSeparator: ',',
            udaSort: 'bib',
        });
        expect(readFile('CFM26/100m/config.yaml')).toContain('start: 2026-11-05T07:00Z');
        expect((await call('GET', '/competitions/CFM26/100m/settings')).body.settings).toEqual(body.settings);
    });

    it('rewrites the UDA export when the best time becomes the longest', async () => {
        writeFiles({
            'CFM26/100m/CFM26-100m-results.csv': [
                'bib;name;start;finish;status;updated',
                '7;Hugo;2026-11-05T10:00:00Z;2026-11-05T10:00:10Z;OK;',
                '7;Hugo;2026-11-05T10:01:00Z;2026-11-05T10:01:20Z;OK;',
            ].join('\n'),
        });
        const { status, body } = await call('PUT', '/competitions/CFM26/100m/settings', { settings: { best: 'longest' } });
        expect(status).toBe(200);
        expect(body.settings.best).toBe('longest');
        expect(readFile('CFM26/100m/CFM26-100m-uda-results.csv')).toBe('7,,0,20,0\r\n12,DNF,0,0,0\r\n');
    });

    it('rewrites the UDA export and gives the results with the new precision and rounding', async () => {
        writeFiles({
            'CFM26/100m/CFM26-100m-results.csv': ['bib;name;start;finish;status;updated', '7;Hugo;2026-11-05T10:00:00Z;2026-11-05T10:00:10.341Z;OK;'].join('\n'),
        });
        const { status, body } = await call('PUT', '/competitions/CFM26/100m/settings', { settings: { precision: 'tenth', rounding: 'truncate' } });
        expect(status).toBe(200);
        expect(body.settings).toMatchObject({ precision: 'tenth', rounding: 'truncate' });
        expect(readFile('CFM26/100m/CFM26-100m-uda-results.csv')).toBe('7,,0,10,3\r\n12,DNF,0,0,0\r\n');
        expect((await call('GET', '/competitions/CFM26/100m/results')).body.results[0].timeMs).toBe(10300);
    });

    it('rewrites the UDA export with its templates, and previews it with settings not saved', async () => {
        writeFiles({
            'CFM26/100m/CFM26-100m-results.csv': ['bib;name;start;finish;status;updated', '7;Hugo;2026-11-05T10:00:00Z;2026-11-05T10:01:10.25Z;OK;'].join('\n'),
        });
        const uda = {
            udaHeader: true,
            udaColumns: [
                { title: 'Bib', value: '{bib}', extra: 'dropped' },
                { title: 'Time', value: '{if status == "OK"}{minutes * 60 + seconds}.{pad(fraction, 2)}{else}{status}{end}' },
            ],
            udaSeparator: ';',
            udaSort: '-bib',
        };
        const preview = await call('POST', '/competitions/CFM26/100m/uda-preview', { settings: uda });
        expect(preview.status).toBe(200);
        expect(preview.body).toEqual({ text: 'Bib;Time\r\n12;DNS\r\n7;70.25\r\n', problems: [] });
        // Not saved by the preview
        expect(readFile('CFM26/100m/CFM26-100m-uda-results.csv')).toBeNull();

        expect((await call('POST', '/competitions/CFM26/100m/uda-preview', { settings: { udaColumns: [{ title: '', value: '{bib}' }, { title: '', value: '{bib / 0}' }] } })).body).toEqual({
            text: '7,#ERROR\r\n12,#ERROR\r\n',
            problems: ['column 2, bib 7: division by 0 (character 6)', 'column 2, bib 12: division by 0 (character 6)'],
        });
        expect((await call('POST', '/competitions/CFM26/100m/uda-preview', { settings: { udaColumns: [{ title: '', value: '{nope}' }] } })).body).toEqual({
            text: '',
            problems: ['udaColumns column 1 value: unknown variable "nope" (character 2)'],
        });

        expect((await call('PUT', '/competitions/CFM26/100m/settings', { settings: uda })).status).toBe(200);
        expect(readFile('CFM26/100m/CFM26-100m-uda-results.csv')).toBe('Bib;Time\r\n12;DNS\r\n7;70.25\r\n');
        expect(readFile('CFM26/100m/config.yaml')).not.toContain('extra');
        expect((await call('POST', '/competitions/CFM26/nope/uda-preview', { settings: {} })).status).toBe(404);
    });

    it('gives the variables of the columns of the rankings, by participant', async () => {
        writeFiles({
            'CFM26/100m/men.csv': 'Bib;Name;Club\n7;Hugo Guérin;CNM\n',
            'CFM26/100m/women.csv': 'bib;name\n12;Léa Martin\n',
            'CFM26/100m/CFM26-100m-results.csv': ['bib;name;start;finish;status;updated', '7;Hugo;2026-11-05T10:00:00Z;2026-11-05T10:01:10.25Z;OK;'].join('\n'),
        });
        const { status, body } = await call('GET', '/competitions/CFM26/100m/standings');
        expect(status).toBe(200);
        expect(body.common).toEqual({ competition: 'CFM26', event: '100m', measure: 'time', count: 2 });
        const hugo = body.lines.find((line: any) => line.bib === '7');
        expect(hugo.vars).toMatchObject({ bib: '7', name: 'Hugo Guérin', status: 'OK', rank: 1, runs: 1, minutes: 1, seconds: 10, fraction: 25 });
        expect(hugo.columns).toEqual({ Bib: '7', Name: 'Hugo Guérin', Club: 'CNM' });
        expect(body.lines.find((line: any) => line.bib === '12').vars).toMatchObject({ status: 'DNS', rank: '' });
        expect((await call('GET', '/competitions/CFM26/nope/standings')).status).toBe(404);
    });

    it('only gives the other computers the cells of the participant files that the rankings show', async () => {
        writeFiles({ 'CFM26/100m/men.csv': 'Bib;Name;Club;Nation FR;Nation EN;Birth Date;E-mail\n7;Hugo Guérin;CNM;Suisse;Switzerland;2001-02-03;hugo@example.org\n' });
        const columnsOf = async (headers: Record<string, string>) =>
            ((await (await fetch(`${base}/competitions/CFM26/100m/standings`, { headers })).json()) as any).lines[0].columns;
        const other = { 'X-Forwarded-For': '192.0.2.10' };
        expect(await columnsOf(other)).toEqual({});

        const settings = {
            liveColumns: [{ title: '', value: '{if rank == 1}{upper(col("CLUB"))}{end}' }],
            resultsColumns: [{ title: '', value: '{col("nation " + lang)}' }],
        };
        expect((await call('PUT', '/competitions/CFM26/100m/settings', { settings })).status).toBe(200);
        // Whatever the condition says now, and in every language
        expect(await columnsOf(other)).toEqual({ Club: 'CNM', 'Nation FR': 'Suisse', 'Nation EN': 'Switzerland' });
        // The settings page, on this computer, offers them all
        expect(Object.keys(await columnsOf({}))).toHaveLength(7);
    });

    it('saves the columns of the rankings of the live and results pages, and refuses wrong ones', async () => {
        const columns = { liveColumns: [{ title: '#', value: '{rank}' }, { title: 'Time', value: '{liveBest}' }], resultsColumns: [{ title: '{if lang == "fr"}Club{else}Team{end}', value: '{col("Club")}' }] };
        const { status, body } = await call('PUT', '/competitions/CFM26/100m/settings', { settings: columns });
        expect(status).toBe(200);
        expect(body.settings).toMatchObject(columns);
        expect((await call('GET', '/competitions/CFM26/100m/settings')).body.settings).toMatchObject(columns);
        const wrong = await call('PUT', '/competitions/CFM26/100m/settings', { settings: { resultsColumns: [{ title: '', value: '{liveBest}' }] } });
        expect(wrong.status).toBe(422);
        expect(wrong.body.problems).toEqual(['resultsColumns column 1 value: unknown variable "liveBest" (character 2)']);
        // lang is a variable of the titles of the rankings only
        const uda = await call('PUT', '/competitions/CFM26/100m/settings', { settings: { udaColumns: [{ title: '{lang}', value: '{bib}' }] } });
        expect(uda.body.problems).toEqual(['udaColumns column 1 title: unknown variable "lang" (character 2)']);
    });

    it('refuses invalid settings with 422', async () => {
        const { status, body } = await call('PUT', '/competitions/CFM26/100m/settings', { settings: { attempts: 0 } });
        expect(status).toBe(422);
        expect(body.problems).toHaveLength(1);
    });
});

describe('themes', () => {
    const DEFAULT = { primary: '#7a1fd1', secondary: '#e8590c', mode: 'auto', background: null, text: null, titleBar: null, titleBarText: null, highlight: 'secondary' };

    it('are the default one without theme.yaml', async () => {
        expect(await call('GET', '/theme')).toEqual({ status: 200, body: { theme: DEFAULT, problems: [] } });
        expect(await call('GET', '/competitions/CFM26/theme')).toEqual({ status: 200, body: { theme: DEFAULT, own: false, general: DEFAULT, problems: [] } });
        expect((await call('GET', '/competitions/Nope/theme')).status).toBe(404);
    });

    it('saves the general theme, the colours in lowercase: the theme of the competitions without their own', async () => {
        const saved = await call('PUT', '/theme', { primary: '#0B6BCB', secondary: '#fa3', mode: 'dark' });
        const theme = { primary: '#0b6bcb', secondary: '#ffaa33', mode: 'dark', background: null, text: null, titleBar: null, titleBarText: null, highlight: 'secondary' };
        expect(saved).toEqual({ status: 200, body: { theme, problems: [] } });
        expect(readFile('theme.yaml')).toContain("primary: '#0b6bcb'");
        expect((await call('GET', '/competitions/CFM26/theme')).body).toEqual({ theme, own: false, general: theme, problems: [] });
    });

    it('gives a competition its own theme, then takes it back to the general one', async () => {
        // One colour: for both modes
        await call('PUT', '/theme', { primary: '#111111', secondary: '#222222', mode: 'light', background: { light: '#FFF8E7', dark: '#1a1408' }, text: null, titleBar: '#111111', highlight: 'primary' });
        const own = {
            primary: '#0b6bcb',
            secondary: '#ffaa33',
            mode: 'dark',
            background: null,
            text: { light: '#222222', dark: '#eeeeee' },
            titleBar: null,
            titleBarText: { light: '#ffe066', dark: '#ffe066' },
            highlight: { light: '#22c55e', dark: '#4ade80' },
        };
        const general = {
            primary: '#111111',
            secondary: '#222222',
            mode: 'light',
            background: { light: '#fff8e7', dark: '#1a1408' },
            text: null,
            titleBar: { light: '#111111', dark: '#111111' },
            titleBarText: null,
            highlight: 'primary',
        };
        expect((await call('PUT', '/competitions/CFM26/theme', own)).body).toEqual({ theme: own, own: true, general, problems: [] });
        expect(readFile('CFM26/theme.yaml')).toContain("primary: '#0b6bcb'");
        // Its auto colours are those of the mode, not those of the general theme
        expect(readFile('CFM26/theme.yaml')).toContain('background: auto');
        expect(readFile('CFM26/theme.yaml')).toContain("text:\n  light: '#222222'\n  dark: '#eeeeee'");
        expect(readFile('CFM26/theme.yaml')).toContain("highlight:\n  light: '#22c55e'");
        expect((await call('DELETE', '/competitions/CFM26/theme')).body).toEqual({ theme: general, own: false, general, problems: [] });
        // Kept, without settings: removed, it would come back from a synced computer
        expect(readFile('CFM26/theme.yaml')).not.toContain('primary:');
    });

    it('refuses an invalid theme, and an unknown competition', async () => {
        const invalid = await call('PUT', '/competitions/CFM26/theme', { primary: 'blue', secondary: '#123', mode: 'night', font: 'x' });
        expect(invalid.status).toBe(400);
        expect(invalid.body.problems.join('\n')).toMatch(/primary.*mode.*font/s);
        expect(fs.existsSync(path.join(workDir(), 'CFM26/theme.yaml'))).toBe(false);
        expect((await call('PUT', '/theme', { primary: '#123456' })).status).toBe(400);
        expect((await call('PUT', '/theme', { primary: '#123456', secondary: '#123', mode: 'auto', background: 'white' })).status).toBe(400);
        expect((await call('PUT', '/theme', { primary: '#123456', secondary: '#123', mode: 'auto', background: { light: '#fff' } })).status).toBe(400);
        expect((await call('PUT', '/theme', { primary: '#123456', secondary: '#123', mode: 'auto', highlight: 'green' })).status).toBe(400);
        expect((await call('PUT', '/competitions/Nope/theme', { primary: '#123456', secondary: '#123', mode: 'auto' })).status).toBe(404);
        expect((await call('DELETE', '/competitions/Nope/theme')).status).toBe(404);
    });

    it('takes the general one for what a theme.yaml written by hand does not set, or sets wrong', async () => {
        writeFiles({ 'theme.yaml': 'mode: dark\ntitleBar: "#222"\n', 'CFM26/theme.yaml': 'primary: green\nsecondary: "#00ff00"\n' });
        const { body } = await call('GET', '/competitions/CFM26/theme');
        expect(body.theme).toEqual({
            primary: '#7a1fd1',
            secondary: '#00ff00',
            mode: 'dark',
            background: null,
            text: null,
            titleBar: { light: '#222222', dark: '#222222' },
            titleBarText: null,
            highlight: 'secondary',
        });
        expect(body.own).toBe(true);
        expect(body.problems).toEqual(['theme.yaml: primary must be a colour such as #7a1fd1.']);
    });
});

describe('a run with simulated gates', () => {
    const LINE = '/lines/Line%201';

    it('is timed from the start to the finish crossing and saved', async () => {
        expect((await call('POST', `${LINE}/ready`, { competition: 'CFM26', event: '100m', bib: '7' })).body.status).toBe('ready');
        expect((await cross('start')).body.status).toBe('running');
        expect((await cross('finish')).body).toEqual({ status: 'idle' });

        const results = await waitForResults(1);
        expect(results[0]).toMatchObject({ bib: '7', name: 'Hugo Guérin', status: 'ok' });
        expect(results[0].timeMs).toBeGreaterThanOrEqual(0);
    });

    it('lists the simulated lines when config.yaml has none, with their runs', async () => {
        await call('POST', '/lines/Line%202/ready', { competition: 'CFM26', event: '100m', bib: '12' });
        expect((await call('GET', '/lines')).body.lines).toEqual([
            { line: 'Line 1', enabled: true, ready: true, manual: false, run: { status: 'idle' }, lastResult: null },
            { line: 'Line 2', enabled: true, ready: true, manual: false, run: expect.objectContaining({ status: 'ready', participant: expect.objectContaining({ bib: '12' }) }), lastResult: null },
            // The line of the events timed by hand
            { line: 'Manuel', enabled: true, ready: true, manual: true, run: { status: 'idle' }, lastResult: null },
        ]);
        // The gates of another line do not start it
        expect((await cross('start', 'Line 1')).body).toEqual({ status: 'idle' });
        expect((await cross('start', 'Line 2')).body.status).toBe('running');
    });

    it('uses the lines of config.yaml once it has some (read again on reset)', async () => {
        writeFiles({
            'config.yaml': [
                'lines:',
                '  - { name: "North", enabled: true, start: { device: "G", byteIndex: 0, mask: 1, value: 1 }, finish: { device: "G", byteIndex: 0, mask: 2, value: 2 } }',
                '  - { name: "Off", enabled: false, start: { device: "G", byteIndex: 0, mask: 1, value: 1 }, finish: { device: "G", byteIndex: 0, mask: 2, value: 2 } }',
                'devices: [{ name: "G", vendorId: 1, productId: 1 }]',
            ].join('\n'),
        });
        // The disabled line is listed, but cannot be used
        expect((await call('POST', '/simulate/reset')).body.lines.map(({ line, enabled, ready }: any) => ({ line, enabled, ready }))).toEqual([
            { line: 'North', enabled: true, ready: true },
            { line: 'Off', enabled: false, ready: false },
            { line: 'Manuel', enabled: true, ready: true },
        ]);
        expect((await call('POST', `${LINE}/ready`, { competition: 'CFM26', event: '100m', bib: '7' })).status).toBe(404);
        expect((await call('POST', '/lines/Off/ready', { competition: 'CFM26', event: '100m', bib: '7' })).status).toBe(409);
        expect((await call('POST', '/lines/North/ready', { competition: 'CFM26', event: '100m', bib: '7' })).body.status).toBe('ready');
    });

    it('can be disqualified while running, then its status edited', async () => {
        await call('POST', `${LINE}/ready`, { competition: 'CFM26', event: '100m', bib: '12' });
        await cross('start');
        expect((await call('POST', `${LINE}/disqualify`)).body).toEqual({ status: 'idle' });
        const [result] = await waitForResults(1);
        expect(result).toMatchObject({ bib: '12', status: 'dq', timeMs: null });

        const edited = await call('PATCH', '/competitions/CFM26/100m/results', { bib: '12', start: result.start, status: 'invalid' });
        expect(edited).toMatchObject({ status: 200, body: { status: 'invalid' } });
        // A run ended before the finish has no time: it cannot become valid
        expect((await call('PATCH', '/competitions/CFM26/100m/results', { bib: '12', start: result.start, status: 'ok' })).status).toBe(409);
    });

    it('answers 409 to invalidate when no run is in progress, and 404 for an unknown participant or line', async () => {
        expect((await call('POST', `${LINE}/invalidate`)).status).toBe(409);
        expect((await call('POST', `${LINE}/ready`, { competition: 'CFM26', event: '100m', bib: '99' })).status).toBe(404);
        expect((await call('POST', '/lines/Nope/cancel')).status).toBe(404);
    });

    it('refuses a participant without attempts left with 409', async () => {
        writeFiles({ 'CFM26/100m/config.yaml': 'attempts: 1\n' });
        await call('POST', `${LINE}/ready`, { competition: 'CFM26', event: '100m', bib: '7' });
        await cross('start');
        await cross('finish');
        await waitForResults(1);
        const { status, body } = await call('POST', `${LINE}/ready`, { competition: 'CFM26', event: '100m', bib: '7' });
        expect(status).toBe(409);
        expect(body.problems[0]).toMatch(/used all 1 attempt/);
    });

    it('only accepts the start and finish gates of a line', async () => {
        expect((await cross('explode')).status).toBe(400);
        expect((await cross('start', 'Nope')).status).toBe(404);
    });

    it('starts over on reset: no run and no last result on the live page', async () => {
        await call('POST', `${LINE}/ready`, { competition: 'CFM26', event: '100m', bib: '7' });
        await cross('start');
        await cross('finish');
        expect((await call('GET', '/live')).body.instances[0].lines[0].lastResult).not.toBeNull();
        await call('POST', `${LINE}/ready`, { competition: 'CFM26', event: '100m', bib: '12' });

        expect((await call('POST', '/simulate/reset')).body.lines[0]).toEqual({ line: 'Line 1', enabled: true, ready: true, manual: false, run: { status: 'idle' }, lastResult: null });
        expect((await call('GET', '/live')).body.instances[0].lines[0]).toMatchObject({ run: { status: 'idle' }, lastResult: null });
    });
});

describe('a run timed by hand', () => {
    const press = (line = 'Manuel') => call('POST', `/lines/${encodeURIComponent(line)}/key`);
    const ready = (line: string) => call('POST', `/lines/${encodeURIComponent(line)}/ready`, { competition: 'CFM26', event: '100m', bib: '7' });

    beforeEach(() => writeFiles({ 'CFM26/100m/config.yaml': 'trigger: keyboard\n' }));

    it('is started by a key press on the manual line, and finished by the next one', async () => {
        // Nobody ready: nothing happens
        expect((await press()).body).toEqual({ status: 'idle' });
        expect((await ready('Manuel')).body.status).toBe('ready');
        expect((await press()).body.status).toBe('running');
        expect((await press()).body).toEqual({ status: 'idle' });

        const [result] = await waitForResults(1);
        expect(result).toMatchObject({ bib: '7', status: 'ok', line: 'Manuel' });
        expect(result.timeMs).toBeGreaterThanOrEqual(0);
    });

    it('only runs on the manual line, which only runs the events timed by hand', async () => {
        const onGates = await ready('Line 1');
        expect(onGates.status).toBe(409);
        expect(onGates.body.problems[0]).toMatch(/timed by hand: its runs are on a manual line \("Manuel"\)/);

        writeFiles({ 'CFM26/100m/config.yaml': 'trigger: gates\n' });
        expect((await ready('Manuel')).status).toBe(409);
    });

    it('refuses a key press on another line, or an unknown one', async () => {
        expect((await press('Line 1')).status).toBe(409);
        expect((await press('Nope')).status).toBe(404);
        expect((await press('Manuel 1')).status).toBe(404);
        expect((await press('Manuel 10')).status).toBe(404);
    });

    it('runs several participants at once on the manual lines of the tabs, listed once used', async () => {
        const lineNames = async () => ((await call('GET', '/lines')).body.lines as { line: string }[]).map((line) => line.line);
        expect(await lineNames()).not.toContain('Manuel 2');
        expect((await ready('Manuel')).body.status).toBe('ready');
        const other = await call('POST', `/lines/${encodeURIComponent('Manuel 2')}/ready`, { competition: 'CFM26', event: '100m', bib: '12' });
        expect(other.body.status).toBe('ready');
        expect((await lineNames()).slice(-2)).toEqual(['Manuel', 'Manuel 2']);
        // The same participant cannot be on two lines
        expect((await call('POST', `/lines/${encodeURIComponent('Manuel 3')}/ready`, { competition: 'CFM26', event: '100m', bib: '7' })).status).toBe(409);

        expect((await press('Manuel')).body.status).toBe('running');
        expect((await press('Manuel 2')).body.status).toBe('running');
        expect((await press('Manuel 2')).body).toEqual({ status: 'idle' });
        expect((await press('Manuel')).body).toEqual({ status: 'idle' });
        const results = await waitForResults(2);
        expect(results.map((result) => [result.bib, result.line])).toEqual(expect.arrayContaining([['12', 'Manuel 2'], ['7', 'Manuel']]));
        // Still listed with its last result
        expect(await lineNames()).toContain('Manuel 2');
    });
});

describe('a distance', () => {
    const ready = (body: object) => call('POST', '/lines/Manuel/ready', { competition: 'CFM26', event: '100m', bib: '7', ...body });

    beforeEach(() => writeFiles({ 'CFM26/100m/config.yaml': 'measure: distance\n' }));

    it('is typed when the participant gets ready on the manual line, then validated', async () => {
        expect((await ready({})).status).toBe(409);
        expect((await ready({ distance: '345' })).status).toBe(409);
        expect((await ready({ distance: 345 })).body).toMatchObject({ status: 'ready', distanceCm: 345 });
        // The key does not start it
        expect((await call('POST', '/lines/Manuel/key')).body).toMatchObject({ status: 'ready' });
        expect((await call('POST', '/lines/Manuel/validate')).body).toEqual({ status: 'idle' });
        expect((await call('POST', '/lines/Manuel/validate')).status).toBe(409);

        const [result] = await waitForResults(1);
        expect(result).toMatchObject({ bib: '7', status: 'ok', line: 'Manuel', distanceCm: 345, timeMs: null });
    });
});

describe('device configuration', () => {
    it('refuses a wrong config, and says what is wrong', async () => {
        const refused = await call('PUT', '/config', { config: { port: 0, devices: [] }, modifiedAt: null });
        expect(refused).toMatchObject({ status: 422, body: { problems: [expect.stringContaining('port')] } });
        expect(readFile('config.yaml')).toBeNull();
    });

    it('saves a new config.yaml, then refuses a save based on an outdated version', async () => {
        const created = await call('PUT', '/config', { config: { port: 8080, devices: [] }, modifiedAt: null });
        expect(created.status).toBe(200);
        expect(readFile('config.yaml')).toContain('port: 8080');
        expect((await call('GET', '/config')).body.config).toEqual({ port: 8080, lines: [], devices: [] });
        expect((await call('PUT', '/config', { config: { devices: [] }, modifiedAt: null })).status).toBe(409);
    });
});

describe('administration lock', () => {
    it('is unlocked without password', async () => {
        expect((await call('GET', '/admin/lock')).body).toEqual({ protected: false, unlocked: true, remote: false });
        expect((await call('POST', '/admin/unlock', { password: 'x' })).status).toBe(401);
    });

    it('unlocks with the token of the right password, until the password changes', async () => {
        writeFiles({ 'config.yaml': 'adminPassword: secret\ndevices: []\n' });
        expect((await call('GET', '/admin/lock')).body).toEqual({ protected: true, unlocked: false, remote: false });
        expect((await call('POST', '/admin/unlock', { password: 'wrong' })).status).toBe(401);

        const { status, body } = await call('POST', '/admin/unlock', { password: 'secret' });
        expect(status).toBe(200);
        expect((await call('GET', `/admin/lock?token=${body.token}`)).body).toEqual({ protected: true, unlocked: true, remote: false });
        expect((await call('GET', '/admin/lock?token=other')).body.unlocked).toBe(false);

        writeFiles({ 'config.yaml': 'adminPassword: changed\ndevices: []\n' });
        expect((await call('GET', `/admin/lock?token=${body.token}`)).body.unlocked).toBe(false);
    });

    it('only lets an unlocked page lock or publish a competition', async () => {
        writeFiles({ 'CFM26/100m/men.csv': 'bib;name\n7;Hugo Guérin\n', 'config.yaml': 'adminPassword: secret\ndevices: []\n' });
        const { token } = (await call('POST', '/admin/unlock', { password: 'secret' })).body;
        const put = async (route: string, body: unknown, headers: Record<string, string> = {}) =>
            (await fetch(`${base}/competitions/CFM26/${route}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })).status;
        for (const [route, body] of [['lock', { locked: true }], ['published', { published: true }]] as const) {
            expect(await put(route, body), route).toBe(403);
            expect(await put(route, body, { 'X-Admin-Token': 'other' }), route).toBe(403);
        }
        expect(readFile('CFM26/competition.yaml')).toBeNull();
        expect(await put('lock', { locked: true }, { 'X-Admin-Token': token })).toBe(200);
        expect(await put('published', { published: true }, { 'X-Admin-Token': token })).toBe(200);
        expect((await call('GET', '/competitions')).body.competitions).toEqual([{ name: 'CFM26', events: ['100m'], locked: true, published: true }]);
    });

    it('saves the password in config.yaml', async () => {
        await call('PUT', '/config', { config: { adminPassword: 'p@ss "x"', devices: [] }, modifiedAt: null });
        expect((await call('GET', '/config')).body.config.adminPassword).toBe('p@ss "x"');
        expect((await call('PUT', '/config', { config: { adminPassword: '', devices: [] }, modifiedAt: null })).body.problems).toHaveLength(1);
    });
});

describe('sync routes', () => {
    it('refuses requests without the sync key', async () => {
        expect((await call('GET', '/sync/manifest')).status).toBe(403);
    });
});

async function waitForResults(count: number): Promise<any[]> {
    for (let i = 0; i < 50; i++) {
        const { body } = await call('GET', '/competitions/CFM26/100m/results');
        if (body.results.length >= count) return body.results;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Expected ${count} result(s) in the results file`);
}

describe('working directory', () => {
    let other: string;

    beforeEach(() => {
        other = fs.mkdtempSync(path.join(path.dirname(workDir()), 'timing-other-'));
    });

    afterEach(async () => {
        // Back to the working directory of the other tests
        await call('POST', '/simulate/reset');
        expect((await call('PUT', '/work-dir', { path: workDir() })).status).toBe(200);
        fs.rmSync(other, { recursive: true, force: true });
    });

    it('tells where it comes from', async () => {
        expect(await call('GET', '/work-dir')).toEqual({
            status: 200,
            body: { workDir: workDir(), source: 'environment', savedNotFound: null, settingsPath: process.env.TIMING_SETTINGS_FILE, hasConfig: false },
        });
    });

    it('uses another directory at once, with its config.yaml and competitions, and saves it', async () => {
        fs.mkdirSync(path.join(other, 'UNICON22', 'Saut'), { recursive: true });
        fs.writeFileSync(
            path.join(other, 'config.yaml'),
            ['lines:', '  - name: Piste', '    enabled: true', '    start: { device: Souris, byteIndex: 0, mask: 1, value: 1 }', '    finish: { device: Souris, byteIndex: 0, mask: 2, value: 2 }', 'devices:', '  - name: Souris', '    vendorId: 0x046d', '    productId: 0xc548', ''].join('\n'),
        );

        const { status, body } = await call('PUT', '/work-dir', { path: other });
        expect(status).toBe(200);
        expect(body).toMatchObject({ workDir: other, source: 'environment', hasConfig: true });
        expect(JSON.parse(fs.readFileSync(process.env.TIMING_SETTINGS_FILE!, 'utf8'))).toEqual({ workDir: other });

        expect((await call('GET', '/competitions')).body).toEqual({ workDir: other, competitions: [{ name: 'UNICON22', events: ['Saut'] }] });
        expect((await call('GET', '/config')).body).toMatchObject({ path: path.join(other, 'config.yaml'), problems: [] });
        expect((await call('GET', '/lines')).body.lines.map((line: any) => line.line)).toEqual(['Piste', 'Manuel']);
    });

    it('creates a missing directory only when asked', async () => {
        const missing = path.join(other, 'new');
        expect(await call('PUT', '/work-dir', { path: missing })).toEqual({
            status: 404,
            body: { problems: [`${missing} does not exist.`], code: 'notFound' },
        });
        expect(fs.existsSync(missing)).toBe(false);
        expect((await call('PUT', '/work-dir', { path: missing, create: true })).body.workDir).toBe(missing);
        expect(fs.statSync(missing).isDirectory()).toBe(true);
    });

    it('refuses a relative path, a file, and a change while a participant is on a line', async () => {
        expect((await call('PUT', '/work-dir', { path: 'relative/dir' })).status).toBe(400);
        fs.writeFileSync(path.join(other, 'file.txt'), '');
        expect((await call('PUT', '/work-dir', { path: path.join(other, 'file.txt') })).status).toBe(400);

        await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: '100m', bib: '7' });
        expect(await call('PUT', '/work-dir', { path: other })).toEqual({
            status: 409,
            body: { problems: ['A participant is ready or running on a line.'], code: 'runActive' },
        });
        expect((await call('GET', '/work-dir')).body.workDir).toBe(workDir());
    });

    it('creates a folder in a directory, to choose it', async () => {
        expect(await call('POST', '/work-dir/directories', { parent: other, name: ' Saison 2027 ' })).toEqual({
            status: 201,
            body: { path: path.join(other, 'Saison 2027') },
        });
        expect(fs.statSync(path.join(other, 'Saison 2027')).isDirectory()).toBe(true);
        expect((await call('POST', '/work-dir/directories', { parent: other, name: 'Saison 2027' })).status).toBe(409);
        for (const name of ['', '..', 'a/b', 'a\\b', 'a:b']) {
            expect((await call('POST', '/work-dir/directories', { parent: other, name })).status, name).toBe(400);
        }
        expect((await call('POST', '/work-dir/directories', { parent: 'relative', name: 'x' })).status).toBe(400);
        expect((await call('POST', '/work-dir/directories', { parent: path.join(other, 'nope'), name: 'x' })).body.code).toBe('notFound');
    });

    it('lists the subdirectories of a directory, without the hidden ones', async () => {
        for (const name of ['b', 'a10', 'a2', '.hidden']) fs.mkdirSync(path.join(other, name));
        fs.writeFileSync(path.join(other, 'config.yaml'), '');
        expect(await call('GET', `/work-dir/browse?path=${encodeURIComponent(other)}`)).toEqual({
            status: 200,
            body: { path: other, parent: path.dirname(other), directories: ['a2', 'a10', 'b'], hasConfig: true, roots: ['/'] },
        });
        expect((await call('GET', '/work-dir/browse')).body.path).toBe(workDir());
        expect((await call('GET', `/work-dir/browse?path=${encodeURIComponent(path.join(other, 'nope'))}`)).body.code).toBe('notFound');
    });
});

describe('quitting the app', () => {
    it('stops the app, but not while a participant is on a line unless forced', async () => {
        const { onShutdown } = await import('../src/utils/shutdown.js');
        const stop = vi.fn();
        onShutdown(stop);

        await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: '100m', bib: '7' });
        expect(await call('POST', '/shutdown', {})).toEqual({
            status: 409,
            body: { problems: ['A participant is ready or running on a line.'], code: 'runActive' },
        });
        expect(await call('POST', '/shutdown', { force: true })).toEqual({ status: 202, body: { stopping: true } });
        await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    });
});

describe('sponsors', () => {
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>';
    const upload = (url: string, body: Buffer | string) => fetch(`${base}${url}`, { method: 'PUT', body });

    it('lists the sponsor images of the working directory, the competition and the event, sorted by name, with their placement', async () => {
        writeFiles({
            'sponsors/b-bank.png': 'png',
            'sponsors/a-shop.svg': SVG,
            'sponsors/notes.txt': 'not an image',
            'sponsors/.hidden.png': 'hidden',
            'sponsors/sponsors.yaml': 'images:\n  b-bank.png: right\n  a-shop.svg: nowhere\n',
            'CFM26/sponsors/b-club.jpg': 'jpg',
            'CFM26/100m/sponsors/a-town.webp': 'webp',
            'CFM26/100m/sponsors/sub/inner.png': 'in a subfolder',
        });
        // The sponsors folders are neither a competition nor an event
        expect((await call('GET', '/competitions')).body.competitions).toEqual([{ name: 'CFM26', events: ['100m'] }]);

        const { status, body } = await call('GET', '/competitions/CFM26/100m/sponsors');
        expect(status).toBe(200);
        expect(body.sponsors).toEqual([
            { name: 'a-shop', placement: 'bottom', url: expect.stringMatching(/^\/api\/sponsors\/all\/a-shop\.svg\?v=\d+$/) },
            { name: 'a-town', placement: 'bottom', url: expect.stringMatching(/^\/api\/sponsors\/event\/CFM26\/100m\/a-town\.webp\?v=\d+$/) },
            { name: 'b-bank', placement: 'right', url: expect.stringMatching(/^\/api\/sponsors\/all\/b-bank\.png\?v=\d+$/) },
            { name: 'b-club', placement: 'bottom', url: expect.stringMatching(/^\/api\/sponsors\/competition\/CFM26\/b-club\.jpg\?v=\d+$/) },
        ]);
        expect((await call('GET', '/competitions/CFM26/nope/sponsors')).status).toBe(404);

        const svg = await fetch(`${base}/sponsors/all/a-shop.svg`);
        expect(svg.status).toBe(200);
        expect(svg.headers.get('content-type')).toContain('image/svg+xml');
        expect(svg.headers.get('content-security-policy')).toContain("default-src 'none'");
        expect(await (await fetch(`${base}/sponsors/event/CFM26/100m/a-town.webp`)).text()).toBe('webp');
        // Only the images listed: no other file, folder nor path
        for (const url of [
            '/sponsors/all/notes.txt',
            '/sponsors/all/.hidden.png',
            '/sponsors/all/sponsors.yaml',
            '/sponsors/event/CFM26/100m/b-club.jpg',
            '/sponsors/event/CFM26/100m/..%2F..%2F100m%2Fmen.csv',
            '/sponsors/competition/nope/b-club.jpg',
            '/sponsors/event/CFM26/nope/a-town.webp',
        ]) {
            expect((await fetch(`${base}${url}`)).status, url).toBe(404);
        }
    });

    it('adds, replaces, places, renames and deletes images, a deleted one recorded for the sync', async () => {
        expect((await upload('/sponsors/competition/CFM26/Bank.png', PNG)).status).toBe(201);
        expect((await upload('/sponsors/competition/CFM26/Bank.png', PNG)).status).toBe(200);
        expect((await upload('/sponsors/event/CFM26/100m/logo.svg', SVG)).status).toBe(201);
        expect(readFile('CFM26/sponsors/Bank.png')).not.toBeNull();

        expect(await call('PATCH', '/sponsors/competition/CFM26/Bank.png', { placement: 'top-left' })).toEqual({
            status: 200,
            body: { file: 'Bank.png', url: '/api/sponsors/competition/CFM26/Bank.png' },
        });
        // The extension is kept
        expect((await call('PATCH', '/sponsors/competition/CFM26/Bank.png', { name: '1 bank' })).body.file).toBe('1 bank.png');
        expect((await call('GET', '/sponsors/competition/CFM26')).body.images).toEqual([
            { file: '1 bank.png', placement: 'top-left', url: '/api/sponsors/competition/CFM26/1%20bank.png' },
        ]);
        expect(readFile('CFM26/sponsors/Bank.png')).toBeNull();

        expect((await fetch(`${base}/sponsors/event/CFM26/100m/logo.svg`, { method: 'DELETE' })).status).toBe(204);
        expect(readFile('CFM26/100m/sponsors/logo.svg')).toBeNull();
        expect(readFile('CFM26/100m/sponsors/sponsors.yaml')).toContain('- logo.svg');
        expect((await call('GET', '/sponsors/event/CFM26/100m')).body.images).toEqual([]);
        // Added again: no longer removed
        expect((await upload('/sponsors/event/CFM26/100m/logo.svg', SVG)).status).toBe(201);
        expect(readFile('CFM26/100m/sponsors/sponsors.yaml')).not.toContain('- logo.svg');
    });

    it('gives with the images of a folder those of the wider folders', async () => {
        writeFiles({ 'sponsors/bank.svg': SVG, 'CFM26/sponsors/club.svg': SVG, 'CFM26/sponsors/sponsors.yaml': 'images:\n  club.svg: left\n', 'CFM26/100m/sponsors/town.svg': SVG });
        expect((await call('GET', '/sponsors/all')).body.inheritedImages).toEqual([]);
        expect((await call('GET', '/sponsors/competition/CFM26')).body.inheritedImages).toEqual([
            { scope: 'all', file: 'bank.svg', placement: 'bottom', url: '/api/sponsors/all/bank.svg' },
        ]);
        expect((await call('GET', '/sponsors/event/CFM26/100m')).body).toMatchObject({
            images: [{ file: 'town.svg', placement: 'bottom', url: '/api/sponsors/event/CFM26/100m/town.svg' }],
            inheritedImages: [
                { scope: 'all', file: 'bank.svg', placement: 'bottom', url: '/api/sponsors/all/bank.svg' },
                { scope: 'competition', file: 'club.svg', placement: 'left', url: '/api/sponsors/competition/CFM26/club.svg' },
            ],
        });
    });

    it('adds an image at the place given', async () => {
        expect((await fetch(`${base}/sponsors/all/a.png?placement=left`, { method: 'PUT', body: PNG })).status).toBe(201);
        expect((await fetch(`${base}/sponsors/all/b.png?placement=middle`, { method: 'PUT', body: PNG })).status).toBe(400);
        expect((await call('GET', '/sponsors/all')).body.images).toEqual([{ file: 'a.png', placement: 'left', url: '/api/sponsors/all/a.png' }]);
    });

    it('sets the zones (size, scrolling speed and direction), the folder of the event winning over the competition, then every competition', async () => {
        const zone = (size: number, direction = 'forward') => ({ size, speed: 40, direction });
        // A column scrolls from top to bottom by default
        const DEFAULT = { bottom: zone(64), left: zone(120, 'backward'), right: zone(120, 'backward'), 'top-left': zone(32), 'top-right': zone(32) };
        expect((await call('GET', '/sponsors/event/CFM26/100m')).body).toEqual({ images: [], inheritedImages: [], zones: {}, inheritedZones: DEFAULT });

        expect(await call('PATCH', '/sponsors/all', { zones: { bottom: { size: 80, speed: 0 }, left: { direction: 'forward' } } })).toEqual({
            status: 200,
            body: { zones: { bottom: { size: 80, speed: 0 }, left: { direction: 'forward' } } },
        });
        expect((await call('PATCH', '/sponsors/competition/CFM26', { zones: { bottom: { size: 100 } } })).status).toBe(200);
        expect((await call('PATCH', '/sponsors/event/CFM26/100m', { zones: { 'top-left': { size: 48, speed: 120 } } })).status).toBe(200);
        expect(readFile('sponsors/sponsors.yaml')).toContain('zones:\n  bottom:\n    size: 80\n    speed: 0\n  left:\n    direction: forward\n');

        expect((await call('GET', '/sponsors/all')).body.inheritedZones).toEqual(DEFAULT);
        expect((await call('GET', '/sponsors/competition/CFM26')).body).toMatchObject({
            zones: { bottom: { size: 100 } },
            inheritedZones: { ...DEFAULT, bottom: { size: 80, speed: 0, direction: 'forward' }, left: zone(120) },
        });
        // Setting by setting: the size of the competition, the speed of every competition
        expect((await call('GET', '/competitions/CFM26/100m/sponsors')).body.zones).toEqual({
            ...DEFAULT,
            bottom: { size: 100, speed: 0, direction: 'forward' },
            left: zone(120),
            'top-left': { size: 48, speed: 120, direction: 'forward' },
        });

        // null: the setting of the wider folder again
        expect((await call('PATCH', '/sponsors/competition/CFM26', { zones: { bottom: { size: null } } })).body).toEqual({ zones: {} });
        expect((await call('GET', '/competitions/CFM26/100m/sponsors')).body.zones.bottom.size).toBe(80);

        for (const zones of [
            { bottom: { size: 10 } },
            { bottom: { size: 1000 } },
            { left: { size: 12.5 } },
            { left: { size: '150' } },
            { left: { speed: -1 } },
            { left: { speed: 401 } },
            { left: { direction: 'up' } },
            { left: { colour: 'red' } },
            { left: { colour: null } },
            { left: {} },
            { middle: { size: 50 } },
            {},
            [],
        ]) {
            expect((await call('PATCH', '/sponsors/all', { zones })).status, JSON.stringify(zones)).toBe(400);
        }
        expect((await call('PATCH', '/sponsors/competition/nope', { zones: { bottom: { size: 80 } } })).status).toBe(404);
    });

    it('refuses what is not an image, unknown images and names, and bad changes', async () => {
        expect((await upload('/sponsors/all/notes.txt', 'text')).status).toBe(422);
        expect((await upload('/sponsors/all/fake.png', 'not a png')).status).toBe(422);
        expect((await upload('/sponsors/all/sponsors.yaml', 'images: {}')).status).toBe(422);
        expect((await upload('/sponsors/all/empty.png', '')).status).toBe(422);
        expect((await upload('/sponsors/competition/nope/a.png', PNG)).status).toBe(404);
        expect((await upload('/sponsors/all/a.png', PNG)).status).toBe(201);
        expect((await upload('/sponsors/all/b.png', PNG)).status).toBe(201);

        expect((await call('PATCH', '/sponsors/all/a.png', { placement: 'middle' })).status).toBe(400);
        expect((await call('PATCH', '/sponsors/all/a.png', {})).status).toBe(400);
        expect((await call('PATCH', '/sponsors/all/a.png', { name: 'B' })).status).toBe(409);
        expect((await call('PATCH', '/sponsors/all/a.png', { name: 'a/b' })).status).toBe(422);
        // Without an image extension, the name gets the one of the image
        expect((await call('PATCH', '/sponsors/all/a.png', { name: 'v1.2' })).body.file).toBe('v1.2.png');
        expect((await call('PATCH', '/sponsors/all/nope.png', { placement: 'left' })).status).toBe(404);
        expect((await call('DELETE', '/sponsors/all/nope.png')).status).toBe(404);
    });

    it('gives none without sponsors folders, and refuses a competition or event named like them', async () => {
        expect(await call('GET', '/competitions/CFM26/100m/sponsors')).toEqual({
            status: 200,
            body: {
                sponsors: [],
                zones: Object.fromEntries(
                    Object.entries({ bottom: 64, left: 120, right: 120, 'top-left': 32, 'top-right': 32 }).map(([zone, size]) => [
                        zone,
                        { size, speed: 40, direction: zone === 'left' || zone === 'right' ? 'backward' : 'forward' },
                    ])
                ),
            },
        });
        expect((await call('POST', '/competitions', { name: 'Sponsors' })).status).toBe(422);
        expect((await call('POST', '/competitions/CFM26/events', { name: 'sponsors' })).status).toBe(422);
    });
});

describe('portraits', () => {
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const put = (bib: string, content: Buffer) => fetch(`${base}/competitions/CFM26/Finals/portraits/${encodeURIComponent(bib)}`, { method: 'PUT', body: content });
    const list = async () => (await call('GET', '/competitions/CFM26/Finals/portraits')).body.portraits;

    beforeEach(() => writeFiles({ 'CFM26/Finals/config.yaml': '' }));

    it('saves, replaces, serves and removes the portrait of a bib, recorded as removed for the sync', async () => {
        expect((await put('12', JPEG)).status).toBe(201);
        const [first] = await list();
        expect(first).toMatchObject({ bib: '12', url: expect.stringMatching(/^\/api\/competitions\/CFM26\/Finals\/portraits\/12\?v=\d+$/) });
        const served = await fetch(`${base}${first.url.slice('/api'.length)}`);
        expect(Buffer.from(await served.arrayBuffer())).toEqual(JPEG);

        // Another kind of image replaces it
        expect((await put('12', PNG)).status).toBe(200);
        expect(fs.readdirSync(path.join(workDir(), 'CFM26/Finals/portraits')).sort()).toEqual(['12.png', 'portraits.yaml']);
        expect(readFile('CFM26/Finals/portraits/portraits.yaml')).toContain('- 12.jpg');

        expect((await fetch(`${base}/competitions/CFM26/Finals/portraits/12`, { method: 'DELETE' })).status).toBe(204);
        expect(await list()).toEqual([]);
        expect(readFile('CFM26/Finals/portraits/portraits.yaml')).toContain('- 12.png');
        expect((await call('DELETE', '/competitions/CFM26/Finals/portraits/12')).status).toBe(404);
        expect((await call('GET', '/competitions/CFM26/Finals/portraits/12')).status).toBe(404);
    });

    it('refuses what is not an image, a bib that cannot name a file, and an unknown event', async () => {
        expect((await put('12', Buffer.from('<svg></svg>'))).status).toBe(422);
        expect((await put('a:b', JPEG)).status).toBe(422);
        expect((await put('12', Buffer.alloc(0))).status).toBe(422);
        expect((await fetch(`${base}/competitions/CFM26/nope/portraits/12`, { method: 'PUT', body: JPEG })).status).toBe(404);
        expect((await call('GET', '/competitions/CFM26/nope/portraits')).status).toBe(404);
    });
});

describe('finals', () => {
    const start = '2026-11-05T10:00:00Z';
    const finish = (seconds: number) => `2026-11-05T10:00:${seconds}Z`;
    const settings = { format: 'finals', finalsSource: '100m', finalists: 4, smallFinal: true, waitForOpponent: false };
    const finals = async () => (await call('GET', '/competitions/CFM26/Finals/finals')).body.finals;
    const save = (changes: object) => call('PUT', '/competitions/CFM26/Finals/settings', { settings: { ...settings, ...changes } });
    const bibs = (state: any) => state.finalists.map((p: any) => p.bib);

    /** Runs a finalist from ready to their result. */
    async function time(bib: string, status?: 'dq') {
        expect((await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: 'Finals', bib })).status).toBe(200);
        const count = (await call('GET', '/competitions/CFM26/Finals/results')).body.results.length;
        await cross('start');
        if (status) await call('POST', '/lines/Line%201/disqualify');
        else await cross('finish');
        await vi.waitFor(async () => expect((await call('GET', '/competitions/CFM26/Finals/results')).body.results).toHaveLength(count + 1));
    }

    beforeEach(async () => {
        // Ranked 5, 4, 3, 2, 1; 6 did not run
        writeFiles({
            'CFM26/100m/men.csv': 'bib;name;Club\n1;P1;A\n2;P2;A\n3;P3;A\n4;P4;A\n5;P5;B\n6;P6;B\n',
            'CFM26/100m/CFM26-100m-results.csv': ['bib;name;start;finish;status', ...[1, 2, 3, 4, 5].map((bib) => `${bib};P${bib};${start};${finish(20 - bib)};OK`)].join('\n'),
            'CFM26/Finals/config.yaml': '',
        });
        expect((await save({})).status).toBe(200);
    });

    it('takes the first ones of the ranking, without those set aside', async () => {
        expect(bibs(await finals())).toEqual(['5', '4', '3', '2']);
        expect((await call('GET', '/competitions/CFM26/Finals/participants')).body.participants.map((p: any) => p.bib)).toEqual(['2', '3', '4', '5']);
        await save({ finalsExcluded: ['4'] });
        expect(bibs(await finals())).toEqual(['5', '3', '2', '1']);
        await save({ finalists: 10 });
        expect(bibs(await finals())).toEqual(['5', '4', '3', '2', '1']);
        // Only those of a club
        await save({ finalsFilter: { column: 'Club', match: 'equals', value: 'A' } });
        expect(bibs(await finals())).toEqual(['4', '3', '2', '1']);
        expect((await save({ finalsFilter: { column: 'Club', match: 'like', value: 'A' } })).status).toBe(422);
        expect((await call('GET', '/competitions/CFM26/100m/finals')).body).toEqual({ finals: null });
        expect((await call('GET', '/competitions/CFM26/nope/finals')).status).toBe(404);
    });

    it('refuses a source that is unknown, or finals', async () => {
        expect((await save({ finalsSource: 'nope' })).status).toBe(409);
        expect((await save({ finalsSource: 'Finals' })).status).toBe(409);
        await save({ finalsSource: null });
        expect((await finals()).problem).toBe('noSource');
    });

    it('only lets the finalists of the current round run, writes their duel, and gives the places', async () => {
        await time('5');
        expect(readFile('CFM26/Finals/CFM26-Finals-results.csv')).toMatch(/updated;duel\n5;.*;semifinal-1\n/);
        // Their only run of the duel is done; 6 is not a finalist
        expect((await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: 'Finals', bib: '5' })).status).toBe(409);
        expect((await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: 'Finals', bib: '6' })).status).toBe(404);
        await time('2', 'dq');
        await time('4');
        // The other semifinal is not decided: the winner of the first one waits
        expect((await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: 'Finals', bib: '5' })).status).toBe(409);
        await time('3', 'dq');
        // The small final, then the final
        expect((await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: 'Finals', bib: '5' })).status).toBe(409);
        await time('3');
        await time('2', 'dq');
        await time('5', 'dq');
        await time('4');
        const state = await finals();
        expect(state.current).toBeNull();
        expect(state.ranking.map((p: any) => [p.bib, p.rank])).toEqual([['4', 1], ['5', 2], ['3', 3], ['2', 4]]);
        const { lines } = (await call('GET', '/competitions/CFM26/Finals/standings')).body;
        expect(lines.find((line: any) => line.bib === '3')).toMatchObject({ vars: { rank: 3 }, columns: { Club: 'A' } });

        // A run corrected changes the duels that depend on it
        const { results } = (await call('GET', '/competitions/CFM26/Finals/results')).body;
        await call('PATCH', '/competitions/CFM26/Finals/results', { bib: '5', start: results[0].start, status: 'invalid' });
        expect((await finals()).current).toBe(0);
    });

    it('only lets a finalist start once their opponent is ready too', async () => {
        await save({ waitForOpponent: true });
        const ready = (line: number, bib: string) => call('POST', `/lines/Line%20${line}/ready`, { competition: 'CFM26', event: 'Finals', bib });
        const run = async (line: number) => (await call('GET', '/lines')).body.lines.find((l: any) => l.line === `Line ${line}`).run;
        const waiting = { status: 'ready', waitingFor: { bib: '2', name: 'P2' } };
        const count = async () => (await call('GET', '/competitions/CFM26/Finals/results')).body.results.length;
        await ready(1, '5');
        expect(await run(1)).toMatchObject(waiting);
        await cross('start', 'Line 1');
        expect(await run(1)).toMatchObject(waiting);
        // A finalist of another duel changes nothing
        await ready(2, '4');
        expect(await run(1)).toMatchObject(waiting);

        // Both ready, then one no longer
        await ready(2, '2');
        expect(await run(1)).not.toHaveProperty('waitingFor');
        expect(await run(2)).not.toHaveProperty('waitingFor');
        await call('POST', '/lines/Line%202/cancel');
        expect(await run(1)).toMatchObject(waiting);

        // One starts and finishes before the other starts: it can still start
        await ready(2, '2');
        await cross('start', 'Line 2');
        await cross('finish', 'Line 2');
        await vi.waitFor(async () => expect(await count()).toBe(1));
        expect(await run(1)).not.toHaveProperty('waitingFor');
        await cross('start', 'Line 1');
        expect(await run(1)).toMatchObject({ status: 'running' });
        // An invalid run is run again alone: the opponent had theirs
        await call('POST', '/lines/Line%201/invalidate');
        await vi.waitFor(async () => expect(await count()).toBe(2));
        await ready(1, '5');
        expect(await run(1)).not.toHaveProperty('waitingFor');
        await call('POST', '/lines/Line%201/cancel');
    });

    it('runs the duels of three finalists in any order, two who are ready meeting each other', async () => {
        await save({ finalists: 3, smallFinal: false, waitForOpponent: true });
        const ready = (line: number, bib: string, duel?: string) => call('POST', `/lines/Line%20${line}/ready`, { competition: 'CFM26', event: 'Finals', bib, duel });
        const run = async (line: number) => (await call('GET', '/lines')).body.lines.find((l: any) => l.line === `Line ${line}`).run;
        const count = async () => (await call('GET', '/competitions/CFM26/Finals/results')).body.results.length;
        const both = async (type: 'start' | 'finish') => {
            await cross(type, 'Line 1');
            // Not the same time, which would be run again
            if (type === 'finish') await new Promise((resolve) => setTimeout(resolve, 60));
            await cross(type, 'Line 2');
        };
        // Duels: 4-3, 5-3, 5-4. 5 waits for either of the others, whoever was chosen
        await ready(1, '5', 'round-robin-2');
        expect(await run(1)).toMatchObject({ duel: 'round-robin-2', waitingFor: { bib: '3', or: { bib: '4' } } });
        expect((await ready(2, '4', 'round-robin-2')).status).toBe(409);
        await ready(2, '4', 'round-robin-1');
        for (const line of [1, 2]) {
            expect(await run(line)).toMatchObject({ status: 'ready', duel: 'round-robin-3' });
            expect(await run(line)).not.toHaveProperty('waitingFor');
        }
        // One no longer ready: the other can meet the third one
        await call('POST', '/lines/Line%202/cancel');
        expect(await run(1)).toMatchObject({ waitingFor: { bib: '4', or: { bib: '3' } } });
        await ready(2, '3');
        expect(await run(1)).toMatchObject({ duel: 'round-robin-2' });
        expect(await run(1)).not.toHaveProperty('waitingFor');
        await both('start');
        await both('finish');
        await vi.waitFor(async () => expect(await count()).toBe(2));

        // 5 has one duel left, 4 has two
        await ready(1, '5');
        expect((await run(1)).waitingFor).toEqual({ bib: '4', name: 'P4' });
        await ready(2, '4', 'round-robin-1');
        expect(await run(2)).toMatchObject({ duel: 'round-robin-3' });
        expect(await run(1)).not.toHaveProperty('waitingFor');
        await both('start');
        await both('finish');
        await vi.waitFor(async () => expect(await count()).toBe(4));
        expect((await ready(1, '5')).status).toBe(409);
        expect((await finals()).rounds.map((round: any) => round.duels[0].decided)).toEqual([false, true, true]);
    });

    it('disqualifies a finalist absent at their start, so their opponent no longer waits for them', async () => {
        await save({ waitForOpponent: true });
        const absent = (line: number, bib: string) => call('POST', `/lines/Line%20${line}/disqualify-absent`, { competition: 'CFM26', event: 'Finals', bib });
        const run = async (line: number) => (await call('GET', '/lines')).body.lines.find((l: any) => l.line === `Line ${line}`).run;
        await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: 'Finals', bib: '5' });
        expect(await run(1)).toMatchObject({ waitingFor: { bib: '2' } });
        // Not on a line where somebody is ready, nor for a participant who is not a finalist
        expect((await absent(1, '2')).status).toBe(409);
        expect((await absent(2, '6')).status).toBe(404);
        expect((await absent(2, '5')).status).toBe(409);
        // Only in finals
        expect((await call('POST', '/lines/Line%202/disqualify-absent', { competition: 'CFM26', event: '100m', bib: '1' })).status).toBe(409);
        expect((await call('POST', '/competitions/CFM26/100m/finals/duels/final/qualified', { bib: '1' })).status).toBe(404);
        expect((await absent(2, '2')).status).toBe(200);
        const { results } = (await call('GET', '/competitions/CFM26/Finals/results')).body;
        expect(results).toMatchObject([{ bib: '2', status: 'dq', finish: null, duel: 'semifinal-1', line: 'Line 2' }]);
        expect(await run(1)).not.toHaveProperty('waitingFor');
        // Their only run of the duel is done
        expect((await absent(2, '2')).status).toBe(409);
        await cross('start', 'Line 1');
        await cross('finish', 'Line 1');
        await vi.waitFor(async () => expect((await finals()).rounds[0].duels[0]).toMatchObject({ decided: true, winner: '5' }));
    });

    it('qualifies a finalist in their duel without a run, until it is cancelled', async () => {
        const qualify = (duel: string, bib: string) => call('POST', `/competitions/CFM26/Finals/finals/duels/${duel}/qualified`, { bib, line: 'Line 1' });
        // Not a finalist of this duel
        expect((await qualify('semifinal-1', '4')).status).toBe(404);
        const { body } = await qualify('semifinal-1', '2');
        expect(body.finals.rounds[0].duels[0]).toMatchObject({ decided: true, winner: '2', sides: [{ bib: '5' }, { bib: '2', qualified: true }] });
        expect(body.finals.started).toBe(true);
        // Decided: not again; no run in the results nor in the rankings
        expect((await qualify('semifinal-1', '5')).status).toBe(409);
        expect((await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: 'Finals', bib: '2' })).status).toBe(409);
        expect((await call('GET', '/competitions/CFM26/Finals/results')).body.results).toEqual([]);
        expect(readFile('CFM26/Finals/CFM26-Finals-results.csv')).toMatch(/;duel;qualified\n2;P2;.*;semifinal-1;yes\n/);
        // Not while a finalist of the duel is ready
        await call('POST', '/lines/Line%202/ready', { competition: 'CFM26', event: 'Finals', bib: '4' });
        expect((await qualify('semifinal-2', '3')).status).toBe(409);
        await call('POST', '/lines/Line%202/cancel');

        expect((await call('DELETE', '/competitions/CFM26/Finals/finals/duels/semifinal-1/qualified')).body.finals.rounds[0].duels[0]).toMatchObject({ decided: false });
        expect((await call('DELETE', '/competitions/CFM26/Finals/finals/duels/semifinal-1/qualified')).status).toBe(404);
        await time('5');
        expect((await finals()).rounds[0].duels[0].sides[0].results).toHaveLength(1);
    });

    it('waits again for an opponent whose run is invalid, until the option is turned off', async () => {
        await save({ waitForOpponent: true });
        const ready = (line: number, bib: string) => call('POST', `/lines/Line%20${line}/ready`, { competition: 'CFM26', event: 'Finals', bib });
        const run = async () => (await call('GET', '/lines')).body.lines.find((l: any) => l.line === 'Line 1').run;
        await ready(1, '5');
        await ready(2, '2');
        await cross('start', 'Line 2');
        await call('POST', '/lines/Line%202/invalidate');
        expect(await run()).toMatchObject({ status: 'ready', waitingFor: { bib: '2' } });
        await save({ waitForOpponent: false });
        expect(await run()).not.toHaveProperty('waitingFor');
        await cross('start', 'Line 1');
        expect(await run()).toMatchObject({ status: 'running' });
        await call('POST', '/lines/Line%201/cancel');
    });

    it('keeps its finalists from the first run, then those set aside forfeit, until it starts over', async () => {
        await time('5');
        writeFiles({ 'CFM26/100m/CFM26-100m-results.csv': `bib;name;start;finish;status\n6;P6;${start};${finish(10)};OK\n` });
        expect(bibs(await finals())).toEqual(['5', '4', '3', '2']);
        expect((await save({ finalists: 2 })).status).toBe(409);
        await save({ finalsExcluded: ['2'] });
        const state = await finals();
        expect(bibs(state)).toEqual(['5', '4', '3', '2']);
        expect(state.rounds[0].duels[0]).toMatchObject({ decided: true, winner: '5' });

        writeFiles({ 'CFM26/100m/CFM26-100m-results.csv': `bib;name;start;finish;status\n6;P6;${start};${finish(10)};OK\n1;P1;${start};${finish(11)};OK\n` });
        await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: 'Finals', bib: '4' });
        expect((await call('POST', '/competitions/CFM26/Finals/finals/restart')).status).toBe(409);
        await call('POST', '/lines/Line%201/cancel');
        const { body } = await call('POST', '/competitions/CFM26/Finals/finals/restart');
        expect(body.finals).toMatchObject({ started: false });
        expect(bibs(body.finals)).toEqual(['6', '1']);
        expect((await call('GET', '/competitions/CFM26/Finals/results')).body.results).toEqual([]);
        expect((await call('POST', '/competitions/CFM26/100m/finals/restart')).status).toBe(404);
    });
});

describe('rules', () => {
    const url = `/competitions/CFM26/100m/rules`;
    const rules = async () => (await call('GET', url)).body.rules;
    const put = (kind: 'markdown' | 'pdf', body: string | Buffer, type: string) =>
        fetch(`${base}${url}/${kind}`, { method: 'PUT', body, headers: { 'Content-Type': type } });
    const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n');

    it('has none at first', async () => {
        expect(await rules()).toBeNull();
        expect((await call('GET', `${url}.pdf`)).status).toBe(404);
        expect((await call('GET', '/competitions/CFM26/Nope/rules')).status).toBe(404);
    });

    it('saves a text in Markdown, then a PDF in its place, then removes them, emptying the files', async () => {
        expect((await put('markdown', '# Rules\n\nOne run each.\n', 'text/markdown')).status).toBe(204);
        expect(await rules()).toEqual({ kind: 'markdown', text: '# Rules\n\nOne run each.\n' });
        expect(readFile('CFM26/100m/rules.md')).toBe('# Rules\n\nOne run each.\n');

        expect((await put('pdf', PDF, 'application/pdf')).status).toBe(204);
        const pdf = await rules();
        expect(pdf).toEqual({ kind: 'pdf', size: PDF.length, url: expect.stringMatching(/^\/api\/competitions\/CFM26\/100m\/rules\.pdf\?v=\d+/) });
        // The text is emptied, so the sync empties it elsewhere too
        expect(readFile('CFM26/100m/rules.md')).toBe('');
        const response = await fetch(`${base}${url}.pdf`);
        expect(response.headers.get('content-type')).toBe('application/pdf');
        expect(Buffer.from(await response.arrayBuffer())).toEqual(PDF);

        expect((await fetch(`${base}${url}`, { method: 'DELETE' })).status).toBe(204);
        expect(await rules()).toBeNull();
        expect(fs.statSync(path.join(workDir(), 'CFM26/100m/rules.pdf')).size).toBe(0);
    });

    it('takes an empty text as no rules, and refuses a file that is not a PDF', async () => {
        await put('markdown', '  \n', 'text/markdown');
        expect(await rules()).toBeNull();
        const response = await put('pdf', Buffer.from('not a pdf'), 'application/pdf');
        expect(response.status).toBe(422);
        expect(await rules()).toBeNull();
    });
});
