import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { isLocalRequest, restrictNetworkAccess } from '../src/utils/networkAccess.js';
import { getViewing, setupWebSocketServer } from '../src/websocket/wsServer.js';

/**
 * Who may use the API. The requests come from this computer: another one is an X-Forwarded-For address, as given by the
 * proxy of the dev mode.
 */
const OTHER_COMPUTER = { 'X-Forwarded-For': '192.0.2.10' };
let server: Server;
let port: number;

beforeAll(async () => {
    const app = express();
    app.use('/api', restrictNetworkAccess, (_req, res) => void res.json({}));
    server = http.createServer(app);
    setupWebSocketServer().attach(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
});
afterAll(() => {
    server.closeAllConnections();
    server.close();
});

/** With node:http, as fetch does not let the Host header be set. */
const status = (method: string, path: string, headers: Record<string, string> = {}) =>
    new Promise<number>((resolve, reject) => {
        const request = http.request({ host: '127.0.0.1', port, method, path: `/api${path}`, headers }, (response) => {
            response.resume();
            resolve(response.statusCode!);
        });
        request.on('error', reject).end();
    });

describe('network access', () => {
    it('opens everything on this computer', async () => {
        for (const [method, path] of [['GET', '/config'], ['PUT', '/config'], ['POST', '/shutdown'], ['GET', '/sync']]) {
            expect(await status(method, path), path).toBe(200);
        }
        for (const host of ['localhost:3001', '[::1]:3001', '192.168.1.20:3001']) {
            expect(await status('POST', '/shutdown', { Host: host, Origin: `http://${host}` }), host).toBe(200);
        }
    });

    it('only lets the other computers read what the live and results pages show', async () => {
        for (const path of [
            '/live',
            '/competitions',
            '/admin/lock?token=x',
            '/theme',
            '/competitions/CFM26/theme',
            '/competitions/CFM%2026/100m/results',
            '/competitions/CFM26/100m/standings',
            '/competitions/CFM26/100m/portraits/12',
            '/sponsors/event/CFM26/100m/bank.png',
        ]) {
            expect(await status('GET', path, OTHER_COMPUTER), path).toBe(200);
            expect(await status('POST', path, OTHER_COMPUTER), path).toBe(403);
        }
        for (const path of [
            '/config',
            '/CONFIG',
            '/config/',
            '/live/../config',
            '/lines',
            '/sync',
            '/work-dir/browse',
            '/hardware/status',
            '/event-types',
            '/competitions/CFM26/100m/files',
            '/competitions/CFM26/100m/files/men.csv',
            '/competitions/CFM26/100m/participants/editable',
        ]) {
            expect(await status('GET', path, OTHER_COMPUTER), path).toBe(403);
        }
        expect(await status('POST', '/shutdown', OTHER_COMPUTER)).toBe(403);
        expect(await status('PATCH', '/competitions/CFM26/100m/results', OTHER_COMPUTER)).toBe(403);
        // An address of this computer added in front does not hide the other one
        expect(await status('GET', '/config', { 'X-Forwarded-For': '127.0.0.1, 192.0.2.10' })).toBe(403);
    });

    it('knows this computer by the address of the connection, whatever the headers say', () => {
        const from = (remoteAddress: string, headers = {}) =>
            isLocalRequest({ socket: { remoteAddress }, headers: { host: 'localhost:3001', ...headers } } as unknown as http.IncomingMessage);
        for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(from(address), address).toBe(true);
        for (const address of ['192.0.2.10', '::ffff:192.0.2.10', '2001:db8::1']) {
            expect(from(address), address).toBe(false);
            expect(from(address, { 'x-forwarded-for': '127.0.0.1' }), address).toBe(false);
        }
    });

    it('refuses the pages of other websites, even on this computer', async () => {
        expect(await status('POST', '/shutdown', { Origin: 'https://example.com' })).toBe(403);
        expect(await status('POST', '/shutdown', { Origin: 'null' })).toBe(403);
        // A name of a website made to lead to this computer
        expect(await status('GET', '/config', { Host: 'example.com', Origin: 'http://example.com' })).toBe(403);
    });

    it('listens to the pages of this computer only over the WebSocket', async () => {
        const view = JSON.stringify({ type: 'VIEWING', competition: 'CFM26', event: '100m', line: null, participant: null });
        const connect = (headers: Record<string, string>) =>
            new Promise<WebSocket>((resolve, reject) => {
                const socket = new WebSocket(`ws://127.0.0.1:${port}`, { headers });
                socket.on('open', () => resolve(socket)).on('error', reject);
            });
        const other = await connect(OTHER_COMPUTER);
        other.send(view);
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(getViewing()).toEqual([]);

        const own = await connect({});
        own.send(view);
        await expect.poll(() => getViewing().length).toBe(1);
        await expect(connect({ Origin: 'https://example.com' })).rejects.toThrow('403');
        other.close();
        own.close();
    });
});
