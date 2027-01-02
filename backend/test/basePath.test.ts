import http, { type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageAt } from '../src/middlewares/frontend.js';
import { connectMirror } from '../src/mirror/connection.js';
import { mirrorSecret } from '../src/mirror/protocol.js';
import { createMirror } from '../src/mirror/server.js';
import { belowBasePath, normalizeBasePath, requestedBasePath, withoutBasePath } from '../src/utils/basePath.js';
import { resetWorkDir, workDir } from './helpers.js';

describe('the base path asked for', () => {
    const argv = process.argv;
    afterEach(() => {
        process.argv = argv;
        vi.unstubAllEnvs();
    });

    it('is written with a slash before and none after', () => {
        for (const root of ['', '/', ' / ']) expect(normalizeBasePath(root)).toBe('');
        for (const typed of ['timing', '/timing', 'timing/', '/timing/']) expect(normalizeBasePath(typed)).toBe('/timing');
        expect(normalizeBasePath('/cfm/timing-2.0/')).toBe('/cfm/timing-2.0');
        for (const wrong of ['//timing', '/a//b', '/..', '/a/./b', '/a b', '/a"b', '/a?b', '/é', 'http://host/a', '--open']) {
            expect(normalizeBasePath(wrong), wrong).toBeNull();
        }
    });

    it('is that of the argument, then of the environment, then the root', () => {
        expect(requestedBasePath()).toBe('');
        vi.stubEnv('BASE_PATH', '/environment');
        expect(requestedBasePath()).toBe('/environment');
        process.argv = [...argv, '--base-path', '/argument/'];
        expect(requestedBasePath()).toBe('/argument');
        process.argv = [...argv, '--base-path=/equals', '--port', '3002'];
        expect(requestedBasePath()).toBe('/equals');
        process.argv = [...argv, '--base-path', '/'];
        expect(requestedBasePath()).toBe('');
    });
});

it('takes the base path off a URL', () => {
    expect(withoutBasePath('', '/api/status')).toBe('/api/status');
    expect(withoutBasePath('/timing', '/timing/api/status?a=/timing')).toBe('/api/status?a=/timing');
    expect(withoutBasePath('/timing', '/timing')).toBe('/');
    expect(withoutBasePath('/timing', '/timing?a')).toBe('/?a');
    for (const url of ['/', '/api/status', '/timings/api/status']) expect(withoutBasePath('/timing', url), url).toBeNull();
});

it('serves an app below its base path only', async () => {
    const server = http.createServer(belowBasePath('/timing', (req: IncomingMessage, res) => void res.end(req.url)));
    await new Promise<void>((resolve) => void server.listen(0, '127.0.0.1', resolve));
    const get = (url: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, { redirect: 'manual' });
    expect(await (await get('/timing/CFM26/100m/live?a=1')).text()).toBe('/CFM26/100m/live?a=1');
    for (const url of ['/?open=live', '/timing?open=live']) {
        const response = await get(url);
        expect([response.status, response.headers.get('location')]).toEqual([302, '/timing/?open=live']);
    }
    expect((await get('/api/status')).status).toBe(404);
    server.close();
});

it('gives index.html the path of its files', () => {
    const html = '<meta name="base-path" content="" /><script src="./assets/a.js"></script><link href="./assets/a.css">';
    expect(pageAt('', html)).toBe('<meta name="base-path" content="" /><script src="/assets/a.js"></script><link href="/assets/a.css">');
    expect(pageAt('/timing', html)).toBe('<meta name="base-path" content="/timing" /><script src="/timing/assets/a.js"></script><link href="/timing/assets/a.css">');
});

it('publishes on a mirror below a base path', async () => {
    resetWorkDir();
    const key = 'a mirror key long enough';
    const mirror = await createMirror({ dir: `${workDir()}/.mirror`, key, basePath: '/timing' });
    await new Promise<void>((resolve) => void mirror.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(mirror.server.address() as AddressInfo).port}`;
    for (const address of [`${origin}/timing`, `${origin}/timing/`]) {
        const connection = await connectMirror(address, mirrorSecret(key), { id: 'one', name: 'One' });
        connection.close();
        await connection.closed;
    }
    await expect(connectMirror(origin, mirrorSecret(key), { id: 'one', name: 'One' })).rejects.toMatchObject({ problem: 'notMirror' });
    await mirror.close();
});
