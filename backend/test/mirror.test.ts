import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import {
    Channel,
    MIRROR_ID,
    type MirrorMessage,
    mirrorSecret,
    type PublishedResource,
    type PublisherMessage,
    publishUrl,
} from '../src/mirror/protocol.js';
import { createMirror, type Mirror, readMirrorKey } from '../src/mirror/server.js';
import { requestHeaders, SIGNATURE_HEADER } from '../src/services/syncAuth.js';
import { applyDelta, diffJson, type Json, textDelta } from '../src/shared/jsonDelta.js';
import { resetWorkDir, workDir } from './helpers.js';

/**
 * The public mirror, over HTTP and WebSocket on a random port, with a publisher written here.
 */
const KEY = 'a mirror key long enough';
const SECRET = mirrorSecret(KEY);
const RESULTS = '/competitions/CFM26/100m/results';
const LOGO = '/sponsors/all/logo.svg';

let mirror: Mirror;
let origin: string;
const sockets: WebSocket[] = [];
const dir = () => path.join(workDir(), '.mirror');

async function start(): Promise<void> {
    mirror = await createMirror({ dir: dir(), key: KEY, pingIntervalMs: 20, awayGraceMs: 150 });
    await new Promise<void>((resolve) => void mirror.server.listen(0, '127.0.0.1', resolve));
    origin = `127.0.0.1:${(mirror.server.address() as AddressInfo).port}`;
}

beforeEach(async () => {
    resetWorkDir();
    await start();
});
afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.terminate();
    await mirror.close();
});

const get = (url: string, headers: Record<string, string> = {}) => fetch(`http://${origin}/api${url}`, { headers });
const json = async (url: string): Promise<any> => (await get(url)).json();
const resource = (url: string, body: unknown, contentType = 'application/json'): PublishedResource => ({
    path: url,
    contentType,
    body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)).toString('base64'),
});

interface ConnectOptions {
    id?: string;
    secret?: Buffer;
    protocol?: string;
    // How far the clock of the publisher is ahead
    clockMs?: number;
    headers?: Record<string, string>;
}

/** Connects as a publisher: gives the HTTP status when it is refused. */
async function publish({ id = 'one', secret = SECRET, protocol, clockMs = 0, headers }: ConnectOptions = {}) {
    let url = publishUrl({ id, name: `Computer ${id}` });
    if (protocol) url = url.replace(/protocol=[^&]*/, `protocol=${protocol}`);
    const signed = headers ?? requestHeaders(secret, { method: 'GET', url, to: MIRROR_ID, time: Date.now(), body: '' });
    const socket = new WebSocket(`ws://${origin}${url}`, { headers: signed });
    sockets.push(socket);
    const received: MirrorMessage[] = [];
    let channel: Channel<PublisherMessage, MirrorMessage> | null = null;
    const status = await new Promise<number>((resolve, reject) => {
        socket.on('error', reject);
        socket.on('unexpected-response', (_req, res) => resolve(res.statusCode!));
        socket.on('message', (data) => {
            if (!channel) {
                channel = new Channel(secret, signed[SIGNATURE_HEADER], String(data), 'publisher');
                return;
            }
            const message = channel.open(String(data));
            received.push(message);
            if (message.type === 'ping') socket.send(channel.seal({ type: 'pong', id: message.id, time: Date.now() + clockMs }));
            if (message.type === 'welcome') resolve(101);
        });
    });
    let updates = 0;
    return {
        status,
        socket,
        signed,
        welcome: received.find((message) => message.type === 'welcome'),
        seal: (message: PublisherMessage) => channel!.seal(message),
        /** Sends an update and gives its answer. */
        async update(content: Omit<Extract<PublisherMessage, { type: 'update' }>, 'type' | 'id'>): Promise<MirrorMessage> {
            const update = ++updates;
            socket.send(channel!.seal({ type: 'update', id: update, ...content }));
            return vi.waitFor(() => {
                const answer = received.find((message) => (message.type === 'applied' || message.type === 'refused') && message.id === update);
                expect(answer).toBeDefined();
                return answer!;
            });
        },
    };
}

/** A page: the messages it gets. */
async function visit() {
    const socket = new WebSocket(`ws://${origin}/`);
    sockets.push(socket);
    const messages: any[] = [];
    socket.on('message', (data) => messages.push(JSON.parse(String(data))));
    await new Promise((resolve) => socket.once('open', resolve));
    return { socket, messages };
}

describe('public mirror', () => {
    it('gives the pages what is published, until it is removed', async () => {
        expect(await json('/competitions')).toEqual({ workDir: '', competitions: [] });
        expect((await get(RESULTS)).status).toBe(404);
        const publisher = await publish();
        expect(publisher.welcome).toEqual({ type: 'welcome', hashes: {} });

        const results = { results: [{ bib: '7', name: 'Hugo Guérin' }] };
        expect(await publisher.update({ put: [resource(RESULTS, results), resource(LOGO, '<svg/>', 'image/svg+xml')] })).toMatchObject({ type: 'applied' });
        const response = await get(RESULTS);
        expect(response.headers.get('content-encoding')).toBe('gzip');
        expect(await response.json()).toEqual(results);
        // Not sent again to a page that has it
        const etag = response.headers.get('etag')!;
        // (not with fetch, which asks for no cache with this header)
        const again = await new Promise((resolve) => http.get(`http://${origin}/api${RESULTS}`, { headers: { 'If-None-Match': etag } }, (res) => resolve(res.resume().statusCode)));
        expect(again).toBe(304);

        const logo = await get(`${LOGO}?v=12`);
        expect(logo.headers.get('content-type')).toContain('image/svg+xml');
        expect(logo.headers.get('content-security-policy')).toContain("default-src 'none'");
        expect(logo.headers.get('cache-control')).toContain('immutable');
        expect(await logo.text()).toBe('<svg/>');

        await publisher.update({ remove: [RESULTS, LOGO] });
        expect((await get(RESULTS)).status).toBe(404);
        // Nothing of it is left on the disk
        expect(fs.readdirSync(path.join(dir(), 'content'))).toEqual([]);
    });

    it('finds the names of competitions with spaces and accents, however they are encoded', async () => {
        const publisher = await publish();
        await publisher.update({ put: [resource(`/competitions/${encodeURIComponent("Fête (l'été)")}/100%20m/results`, { results: [] })] });
        expect((await get("/competitions/F%C3%AAte%20(l'%C3%A9t%C3%A9)/100%20m/results")).status).toBe(200);
        expect((await get('/competitions/%zz/100m/results')).status).toBe(404);
    });

    it('is read-only, and has nothing of the timing app', async () => {
        for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
            expect((await fetch(`http://${origin}/api/shutdown`, { method })).status, method).toBe(403);
        }
        for (const route of ['/config', '/sync', '/sync/manifest', '/lines', '/work-dir', '/hardware/status']) expect((await get(route)).status, route).toBe(404);
        expect(await json('/admin/lock')).toEqual({ protected: false, unlocked: false, remote: true });
    });

    it('refuses as a whole an update that is not data of the public pages', async () => {
        const publisher = await publish();
        const good = resource(RESULTS, { results: [] });
        for (const bad of [
            resource('/config', {}),
            resource('/competitions/CFM26/100m/files/men.csv', {}),
            resource('/competitions/CFM26/100m/standings', 'not JSON'),
            resource('/theme', '<script>', 'text/html'),
            resource(LOGO, '<script>', 'text/html'),
            resource(LOGO, {}),
        ]) {
            expect(await publisher.update({ put: [good, bad] }), bad.path).toMatchObject({ type: 'refused' });
        }
        expect((await get(RESULTS)).status).toBe(404);
        // The connection goes on
        expect(await publisher.update({ put: [good] })).toMatchObject({ type: 'applied' });
    });

    it('only lets one computer with the key publish', async () => {
        expect((await publish({ secret: mirrorSecret('another key, long enough') })).status).toBe(401);
        expect((await publish({ headers: {} })).status).toBe(401);
        expect((await publish({ protocol: 'timing-mirror/0' })).status).toBe(426);

        const first = await publish();
        expect(first.status).toBe(101);
        // A copy of its request
        expect((await publish({ headers: first.signed })).status).toBe(401);
        expect((await publish({ id: 'two' })).status).toBe(409);
        // Its own new connection takes the place of the old one
        const closed = new Promise((resolve) => first.socket.once('close', resolve));
        const again = await publish();
        expect(again.status).toBe(101);
        await closed;
        expect(await again.update({ put: [resource(RESULTS, {})] })).toMatchObject({ type: 'applied' });

        again.socket.close();
        await vi.waitFor(async () => expect((await json('/status')).mirror.connected).toBe(false));
        expect((await publish({ id: 'two' })).status).toBe(101);
    });

    it('closes the connection at a message changed or repeated', async () => {
        for (const spoil of [(text: string) => [text.replace('CFM26', 'CFM27')], (text: string) => [text, text]]) {
            const publisher = await publish();
            const closed = new Promise((resolve) => publisher.socket.once('close', resolve));
            for (const text of spoil(publisher.seal({ type: 'update', id: 1, put: [resource(RESULTS, {})], messages: [{ type: 'SYNC_UPDATE', competition: 'CFM26', event: '100m' }] }))) publisher.socket.send(text);
            await closed;
        }
    });

    it('sends the pages the messages they use, once the data they are about is there', async () => {
        const publisher = await publish();
        const page = await visit();
        const seen: number[] = [];
        page.socket.on('message', () => void get(RESULTS).then((response) => seen.push(response.status)));
        const sync = { type: 'SYNC_UPDATE', competition: 'CFM26', event: '100m' } as const;
        await publisher.update({
            put: [resource(RESULTS, { results: [] })],
            messages: [{ type: 'SHUTDOWN' }, { type: 'WORK_DIR_CHANGED', workDir: '/home/me' }, sync],
        });
        await vi.waitFor(() => expect(seen).toEqual([200]));
        expect(page.messages.filter(({ type }) => type !== 'LIVE_UPDATE' && type !== 'MIRROR_UPDATE')).toEqual([sync]);

        // What a page sends goes nowhere, and does not stop the mirror
        page.socket.send(JSON.stringify({ type: 'VIEWING', competition: 'CFM26', event: '100m' }));
        page.socket.send('x'.repeat(5000));
        await publisher.update({ messages: [sync] });
        expect((await get(RESULTS)).status).toBe(200);
    });

    it('gives the live activity on its own clock', async () => {
        const publisher = await publish({ clockMs: 3_600_000 });
        const page = await visit();
        const instance = { id: 'a', name: 'Timing', self: true, clockOffsetMs: 500, viewing: [], lines: [] };
        await publisher.update({ messages: [{ type: 'LIVE_UPDATE', instances: [instance] }] });
        await vi.waitFor(async () => {
            const [shown] = (await json('/live')).instances;
            expect(Math.abs(shown.clockOffsetMs - 3_600_500)).toBeLessThan(200);
        });
        await vi.waitFor(() => expect(Math.abs(page.messages.at(-1).instances[0].clockOffsetMs - 3_600_500)).toBeLessThan(200));
    });

    it('tells the pages once the publisher is gone for good, and until when they are up to date', async () => {
        const states = (page: { messages: any[] }) => page.messages.filter(({ type }) => type === 'MIRROR_UPDATE');
        const publisher = await publish();
        await publisher.update({ put: [resource(RESULTS, { results: [] })] });
        const page = await visit();
        await vi.waitFor(() => expect(states(page)).toEqual([{ type: 'MIRROR_UPDATE', connected: true, seenAt: expect.any(String) }]));

        // Back at once: nothing to tell
        publisher.socket.terminate();
        const again = await publish();
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(states(page)).toHaveLength(1);

        const goneAt = Date.now();
        again.socket.terminate();
        await vi.waitFor(() => expect(states(page)).toHaveLength(2));
        const { connected, seenAt } = states(page)[1];
        expect(connected).toBe(false);
        // When it was last heard (a ping every 20 ms), not when the pages are told, nor when the data last changed
        expect(Math.abs(Date.parse(seenAt) - goneAt)).toBeLessThan(120);
        // The same for a page opened now
        const late = await visit();
        await vi.waitFor(() => expect(states(late)).toEqual([{ type: 'MIRROR_UPDATE', connected: false, seenAt }]));

        await publish();
        await vi.waitFor(() => expect(states(page).at(-1)).toMatchObject({ connected: true }));

        // After a restart, when the data last changed
        await mirror.close();
        await start();
        const { updatedAt } = (await json('/status')).mirror;
        const restarted = await visit();
        await vi.waitFor(() => expect(states(restarted).at(-1)).toEqual({ type: 'MIRROR_UPDATE', connected: false, seenAt: updatedAt }));
    });

    it('keeps the data after a restart, and tells the publisher what it has', async () => {
        const publisher = await publish();
        await publisher.update({ put: [resource(RESULTS, { results: [] }), resource(LOGO, '<svg/>', 'image/svg+xml')] });
        const { updatedAt } = (await json('/status')).mirror;
        await mirror.close();
        // A damaged file is asked for again
        const { resources } = JSON.parse(fs.readFileSync(path.join(dir(), 'index.json'), 'utf8'));
        fs.writeFileSync(path.join(dir(), 'content', resources[LOGO].hash), 'damaged');

        await start();
        expect(await json(RESULTS)).toEqual({ results: [] });
        expect((await json('/status')).mirror).toMatchObject({ connected: false, updatedAt });
        expect((await publish()).welcome).toEqual({ type: 'welcome', hashes: { [RESULTS]: resources[RESULTS].hash } });
    });

    it('only sends a page what changed since the version it has', async () => {
        const publisher = await publish();
        const lines = (count: number) => ({ results: Array.from({ length: count }, (_, i) => ({ bib: String(i), start: `s${i}`, timeMs: (i * 104729) % 9973 })) });
        const hashOf = async () => (await get(RESULTS)).headers.get('etag')!.slice(1, -1);
        await publisher.update({ put: [resource(RESULTS, lines(200))] });
        const first = await hashOf();
        for (let count = 201; count <= 220; count++) await publisher.update({ put: [resource(RESULTS, lines(count))] });
        const last = await hashOf();

        const response = await get(`${RESULTS}?since=${first}`);
        expect(response.headers.get('x-timing-delta')).toBe(last);
        expect(response.headers.get('etag')).toBeNull();
        expect(Number(response.headers.get('content-length'))).toBeLessThan(600);
        expect(applyDelta(lines(200), (await response.json()) as any)).toEqual(lines(220));
        // Nothing changed
        expect(await json(`${RESULTS}?since=${last}`)).toBeNull();

        // Too old, or unknown: everything
        await publisher.update({ put: [resource(RESULTS, lines(221))] });
        for (const since of [first, 'nope']) {
            const whole = await get(`${RESULTS}?since=${since}`);
            expect(whole.headers.get('x-timing-delta')).toBeNull();
            expect(await whole.json()).toEqual(lines(221));
        }
    });

    it('takes compressed data, and only what changed in the data it has', async () => {
        const publisher = await publish();
        const before = JSON.stringify({ results: [{ bib: '7', status: 'ok' }] });
        const after = JSON.stringify({ results: [{ bib: '7', status: 'dq' }, { bib: '12', status: 'ok' }] });
        const hash = (text: string) => crypto.createHash('sha256').update(text).digest('hex');
        const compressed = { path: RESULTS, contentType: 'application/json', body: gzipSync(before).toString('base64'), gzip: true } as const;
        expect(await publisher.update({ put: [compressed] })).toMatchObject({ type: 'applied' });
        const change = { path: RESULTS, from: hash(before), hash: hash(after), delta: textDelta(before, after)! };
        expect(await publisher.update({ put: [{ ...change, hash: hash('other') }] })).toMatchObject({ type: 'refused' });
        expect(await publisher.update({ put: [change] })).toMatchObject({ type: 'applied' });
        expect(await (await get(RESULTS)).text()).toBe(after);
        // Not for the version it has now
        expect(await publisher.update({ put: [change] })).toMatchObject({ type: 'refused' });
        expect(await publisher.update({ put: [{ ...compressed, body: 'bm90IGd6aXA=' }] })).toMatchObject({ type: 'refused' });
    });

    it('makes its key at the first start, and refuses a short one', () => {
        const key = readMirrorKey(dir());
        expect(key.length).toBeGreaterThanOrEqual(32);
        expect(readMirrorKey(dir())).toBe(key);
        expect(fs.statSync(path.join(dir(), 'key')).mode & 0o077).toBe(0);
        vi.stubEnv('TIMING_MIRROR_KEY', 'short');
        expect(() => readMirrorKey(dir())).toThrow('at least 16 characters');
        vi.unstubAllEnvs();
    });
});

describe('changes of JSON data', () => {
    const line = (bib: string, rank: number, more = {}) => ({ bib, vars: { rank, name: `N${bib}` }, columns: {}, ...more });

    it('holds the lines added and the values changed only', () => {
        const before = { common: { count: 3 }, lines: [line('1', 1), line('2', 2), line('3', 3)] };
        const after = { common: { count: 3 }, lines: [line('1', 1), line('9', 2), line('2', 3), line('3', 4)] };
        const delta = diffJson(before, after);
        expect(delta).toEqual({
            o: { lines: { a: [[0, 1], { v: line('9', 2) }, { i: 1, d: { o: { vars: { o: { rank: { v: 3 } } } } } }, { i: 2, d: { o: { vars: { o: { rank: { v: 4 } } } } } }] } },
        });
        expect(applyDelta(before, delta)).toEqual(after);
    });

    it('gives back any version from any other, without changing the first', () => {
        const versions: Json[] = [
            null,
            [],
            { a: 1 },
            { a: { b: [1, 2, 2, 3] }, c: null },
            { a: { b: [2, 3, 1, 2, 2] } },
            { lines: [line('1', 1), line('2', 2)] },
            { lines: [line('2', 1), line('1', 2, { extra: [null] }), line('2', 1)] },
            { lines: [] },
            { lines: 'none', a: false },
        ];
        for (const before of versions) {
            for (const after of versions) {
                const text = JSON.stringify(before);
                expect(applyDelta(before, diffJson(before, after))).toEqual(after);
                expect(JSON.stringify(before)).toBe(text);
            }
        }
    });

    it('refuses a delta for other data', () => {
        expect(() => applyDelta({}, { a: [] })).toThrow();
        expect(() => applyDelta([1], { o: {} })).toThrow();
        expect(() => applyDelta([1], { a: [[0, 2]] })).toThrow();
        expect(() => applyDelta([1], { a: [{ i: 4, d: { v: 1 } }] })).toThrow();
        // Same data, not the same text
        expect(textDelta('{"a":1,"b":2}', '{"b":2,"a":1}')).toBeNull();
    });
});
