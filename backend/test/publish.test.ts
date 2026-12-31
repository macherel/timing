import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectMirror } from '../src/mirror/connection.js';
import { mirrorSecret } from '../src/mirror/protocol.js';
import { createMirror, type Mirror } from '../src/mirror/server.js';
import { getPublishStatus, initPublishService, stopPublishService } from '../src/services/publishService.js';
import { resetWorkDir, workDir, writeFiles } from './helpers.js';

// Read when the app is imported, below
vi.hoisted(() => (process.env.TIMING_SIMULATE_GATES = '1'));

/**
 * The publication on the public mirror: the API and the publishing service of the app, and a mirror beside them.
 */
const KEY = 'a mirror key long enough';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const HEADER = 'bib;name;start;finish;status;updated';
const run = (bib: string, second: number, status = 'OK') =>
    `${bib};x;2026-11-05T10:00:${String(second).padStart(2, '0')}Z;2026-11-05T10:01:${String(second + 1).padStart(2, '0')}Z;${status};`;

let app: Server;
let api: string;
let mirror: Mirror;
let mirrorDir: string;
let mirrorPort = 0;

const listen = (server: Server, port = 0) => new Promise<number>((resolve) => server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));

beforeAll(async () => {
    const { default: apiRouter } = await import('../src/routes/api.js');
    const { jsonBody, restrictNetworkAccess } = await import('../src/utils/networkAccess.js');
    const routes = express();
    routes.use('/api', restrictNetworkAccess);
    routes.use(jsonBody());
    routes.use('/api', apiRouter);
    app = (await import('node:http')).createServer(routes);
    api = `http://127.0.0.1:${await listen(app)}/api`;
});
afterAll(() => {
    app.close();
    delete process.env.TIMING_SIMULATE_GATES;
});

async function startMirror(): Promise<void> {
    mirror = await createMirror({ dir: mirrorDir, key: KEY, pingIntervalMs: 50 });
    // The same port after a restart
    mirrorPort = await listen(mirror.server, mirrorPort);
}

const config = (key = KEY, port = mirrorPort) => ({ 'config.yaml': `mirror:\n  url: http://127.0.0.1:${port}\n  key: ${key}\ndevices: []\n` });

beforeEach(async () => {
    resetWorkDir();
    // Reads config.yaml again: none yet, so the simulated lines
    await call('POST', '/simulate/reset');
    mirrorDir = fs.mkdtempSync(path.join(os.tmpdir(), 'timing-mirror-'));
    mirrorPort = 0;
    await startMirror();
    writeFiles({
        ...config(),
        'CFM26/competition.yaml': 'published: true\n',
        'CFM26/100m/men.csv': 'bib;name;Club;Birth Date\n7;Hugo Guérin;CNM;2001-02-03\n12;Léa Martin;USC;2002-03-04\n',
        'CFM26/100m/config.yaml': "resultsColumns:\n  - { title: Club, value: '{col(\"Club\")}' }\n",
        'CFM26/100m/CFM26-100m-results.csv': `${HEADER}\n${run('7', 10)}\n`,
        // Published all the same: its pages stay until it is withdrawn
        'CFM26/200m/config.yaml': 'access: locked\n',
        'Hidden/100m/men.csv': 'bib;name\n1;Secret Person\n',
        'sponsors/bank.svg': SVG,
        'Hidden/sponsors/shop.svg': SVG,
    });
});
afterEach(async () => {
    stopPublishService();
    await mirror.close();
    fs.rmSync(mirrorDir, { recursive: true, force: true });
});

const call = async (method: string, url: string, body?: unknown) => {
    const response = await fetch(`${api}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    expect(response.ok, url).toBe(true);
    return response.json() as Promise<any>;
};
const shown = async (url: string): Promise<any> => {
    const response = await fetch(`http://127.0.0.1:${mirrorPort}/api${url}`);
    return response.ok ? response.json() : response.status;
};
const upToDate = () => vi.waitFor(() => expect(getPublishStatus()).toMatchObject({ connected: true, upToDate: true, problem: null }), { timeout: 8000 });
/** Everything the mirror keeps, as one text. */
const kept = () =>
    fs
        .readdirSync(mirrorDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8'))
        .join('\n');

describe('publication on the public mirror', () => {
    it('gives the mirror what another computer would read, for the published competitions only', async () => {
        initPublishService();
        await upToDate();
        expect(await shown('/competitions')).toEqual({ workDir: '', competitions: [{ name: 'CFM26', events: ['100m', '200m'], openEvent: '100m' }] });
        for (const kind of ['settings', 'participants', 'results', 'standings', 'finals', 'sponsors', 'portraits']) {
            const url = `/competitions/CFM26/100m/${kind}`;
            const other = await fetch(`${api}${url}`, { headers: { 'X-Forwarded-For': '192.0.2.10' } });
            expect(await shown(url), kind).toEqual(await other.json());
        }
        const { sponsors } = await shown('/competitions/CFM26/100m/sponsors');
        expect(await (await fetch(`http://127.0.0.1:${mirrorPort}${sponsors[0].url}`)).text()).toBe(SVG);

        expect(kept()).toContain('CNM');
        for (const secret of ['Hidden', 'Secret Person', 'shop.svg', '2001-02-03', 'Birth Date', workDir(), KEY]) expect(kept(), secret).not.toContain(secret);
    });

    it('follows the results, the sponsors and the competitions published', async () => {
        initPublishService();
        await upToDate();
        const { broadcastToUI } = await import('../src/websocket/wsServer.js');

        writeFiles({ 'CFM26/100m/CFM26-100m-results.csv': `${HEADER}\n${run('7', 10)}\n${run('12', 20)}\n` });
        const at = Date.now();
        broadcastToUI({ type: 'SYNC_UPDATE', competition: 'CFM26', event: '100m' });
        await vi.waitFor(async () => expect((await shown('/competitions/CFM26/100m/results')).results).toHaveLength(2));
        // At once, not with the next comparison
        expect(Date.now() - at).toBeLessThan(900);

        // An image replaced under the same name has another address
        const { url } = (await shown('/competitions/CFM26/100m/sponsors')).sponsors[0];
        const bigger = SVG.replace('/>', '><rect/></svg>');
        expect((await fetch(`${api}/sponsors/all/bank.svg`, { method: 'PUT', body: bigger })).status).toBe(200);
        await vi.waitFor(async () => {
            const [sponsor] = (await shown('/competitions/CFM26/100m/sponsors')).sponsors;
            expect(sponsor.url).not.toBe(url);
            expect(await (await fetch(`http://127.0.0.1:${mirrorPort}${sponsor.url}`)).text()).toBe(bigger);
        });
        expect((await fetch(`${api}/sponsors/all/bank.svg`, { method: 'DELETE' })).status).toBe(204);
        await vi.waitFor(async () => expect(await shown('/sponsors/all/bank.svg')).toBe(404));

        await call('PUT', '/competitions/Hidden/published', { published: true });
        await vi.waitFor(async () => expect((await shown('/competitions')).competitions).toHaveLength(2));
        await call('PUT', '/competitions/CFM26/published', { published: false });
        await vi.waitFor(async () => expect((await shown('/competitions')).competitions).toEqual([{ name: 'Hidden', events: ['100m'], openEvent: '100m' }]));
        expect(await shown('/competitions/CFM26/100m/results')).toBe(404);
        expect(kept()).not.toContain('Guérin');
    });

    it('shows the live activity of the published competitions only', async () => {
        initPublishService();
        await upToDate();
        const { broadcastToUI } = await import('../src/websocket/wsServer.js');
        const { getLive } = await import('../src/services/syncService.js');
        const statuses = async () => (await shown('/live')).instances.flatMap((instance: any) => instance.lines.map((line: any) => line.run.status));
        await call('POST', '/lines/Line%201/ready', { competition: 'CFM26', event: '100m', bib: '7' });
        broadcastToUI({ type: 'LIVE_UPDATE', instances: getLive() });
        await vi.waitFor(async () => expect(await statuses()).toContain('ready'));
        await call('POST', '/lines/Line%201/cancel');
        await call('POST', '/lines/Line%201/ready', { competition: 'Hidden', event: '100m', bib: '1' });
        broadcastToUI({ type: 'LIVE_UPDATE', instances: getLive() });
        await vi.waitFor(async () => expect(await statuses()).not.toContain('ready'));
        expect(JSON.stringify(await shown('/live'))).not.toContain('Secret');
        await call('POST', '/lines/Line%201/cancel');
    });

    it('catches up after a lost connection, and withdraws what was withdrawn meanwhile', async () => {
        initPublishService();
        await upToDate();
        await mirror.close();
        await vi.waitFor(() => expect(getPublishStatus()).toMatchObject({ connected: false, upToDate: false, problem: 'unreachable' }));
        await call('PUT', '/competitions/CFM26/published', { published: false });
        await call('PUT', '/competitions/Hidden/published', { published: true });

        await startMirror();
        // As it was, until the computer is back
        expect((await shown('/competitions')).competitions[0].name).toBe('CFM26');
        await upToDate();
        expect((await shown('/competitions')).competitions.map(({ name }: any) => name)).toEqual(['Hidden']);
        expect(kept()).not.toContain('Guérin');
    }, 15_000);

    it('leaves the mirror as it is when the competitions cannot be read', async () => {
        initPublishService();
        await upToDate();
        const { broadcastToUI } = await import('../src/websocket/wsServer.js');
        const away = `${workDir()}-away`;
        fs.renameSync(workDir(), away);
        try {
            broadcastToUI({ type: 'COMPETITIONS_UPDATE' });
            await vi.waitFor(() => expect(getPublishStatus().problem).toBe('files'));
            expect((await shown('/competitions')).competitions).toHaveLength(1);
        } finally {
            fs.renameSync(away, workDir());
        }
        // A file that cannot be understood is not a competition withdrawn
        writeFiles({ 'CFM26/competition.yaml': 'published: [\n' });
        broadcastToUI({ type: 'COMPETITIONS_UPDATE' });
        await vi.waitFor(() => expect(getPublishStatus()).toMatchObject({ problem: 'files', connected: true }));
        expect((await shown('/competitions')).competitions).toHaveLength(1);
        writeFiles({ 'CFM26/competition.yaml': 'published: true\n' });
        broadcastToUI({ type: 'COMPETITIONS_UPDATE' });
        await upToDate();
    });

    it('says why it cannot publish', async () => {
        const problem = async (expected: string) => {
            initPublishService();
            await vi.waitFor(() => expect(getPublishStatus()).toMatchObject({ enabled: true, connected: false, problem: expected }));
            stopPublishService();
        };
        writeFiles(config('another key, long enough'));
        await problem('key');
        writeFiles(config(KEY, (app.address() as AddressInfo).port));
        await problem('notMirror');
        writeFiles(config(KEY, 9));
        await problem('unreachable');

        writeFiles(config());
        const other = await connectMirror(`http://127.0.0.1:${mirrorPort}`, mirrorSecret(KEY), { id: 'other', name: 'Other' });
        await problem('busy');
        other.close();

        writeFiles({ 'config.yaml': 'devices: []\n' });
        initPublishService();
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(getPublishStatus()).toMatchObject({ enabled: false, problem: null });
    });
});
