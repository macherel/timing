import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import { createServer, type IncomingMessage, type Server } from 'http';
import path from 'path';
import { gunzipSync } from 'zlib';
import type { Duplex } from 'stream';
import { WebSocket, WebSocketServer } from 'ws';
import { setupFrontendMiddleware } from '../middlewares/frontend.js';
import { acceptRequest, NONCE_HEADER, SIGNATURE_HEADER, TIME_HEADER } from '../services/syncAuth.js';
import type { LiveInstance, ServerMessage } from '../shared/messages.js';
import { belowBasePath, requestedBasePath, stripBasePath } from '../utils/basePath.js';
import { createLogger, errorMessage } from '../utils/logger.js';
import { DEFAULT_PORT, requestedPort } from '../utils/port.js';
import { isPublicImage } from '../utils/publicReads.js';
import { onShutdown, shutdown } from '../utils/shutdown.js';
import { argValue, getWorkDir } from '../utils/workDir.js';
import {
    Channel,
    MAX_MESSAGE_BYTES,
    MIN_KEY_LENGTH,
    MIRROR_ID,
    MIRROR_PROTOCOL,
    type MirrorMessage,
    mirrorSecret,
    PUBLISH_PATH,
    type PublisherMessage,
} from './protocol.js';
import { changesSince, MirrorStore, UpdateError } from './store.js';

/**
 * The public mirror (--mirror): the live and results pages on the internet, for people who are not on the network of the
 * competition. One computer of the competition, the publisher, connects to it and sends what these pages read, each time
 * it changes, and the messages that tell them so (see protocol.ts). The mirror keeps it and gives it as it is: it knows
 * nothing about timing, and nothing a visitor sends changes anything, here or on the publisher.
 *
 * When the publisher is away, the pages show what it sent last.
 */

const log = createLogger('Mirror');

const PING_INTERVAL_MS = 5000;
// Without an answer for this long, the publisher is gone (e.g. its 4G connection dropped without a word)
const PUBLISHER_TIMEOUT_MS = 20_000;
// The pages are only told that the publisher is gone when it does not come back within this time
const AWAY_GRACE_MS = 10_000;
const CLOCK_SAMPLES = 8;
// A smaller change of the difference between the clocks is not worth telling the pages
const CLOCK_CHANGE_MS = 50;
const VISITOR_PING_INTERVAL_MS = 30_000;
const MAX_VISITORS = 5000;
// A page that does not read what it is sent (e.g. a phone out of reach) is disconnected: it reads everything again
const MAX_VISITOR_BACKLOG_BYTES = 1024 * 1024;

// The messages the live and results pages use. The others are for the pages of the timing app, or would act on the
// pages of the visitors (SHUTDOWN, WORK_DIR_CHANGED)
const RELAYED: ReadonlySet<string> = new Set<ServerMessage['type']>([
    'LIVE_UPDATE',
    'RUN_RESULT',
    'RESULT_UPDATE',
    'SYNC_UPDATE',
    'SETTINGS_UPDATE',
    'SPONSORS_UPDATE',
    'THEME_UPDATE',
    'PORTRAITS_UPDATE',
    'COMPETITIONS_UPDATE',
]);

interface Publisher {
    id: string;
    name: string;
    socket: WebSocket;
}

export interface MirrorOptions {
    // Where the published data is kept
    dir: string;
    key: string;
    // The path it is served below (see utils/basePath.ts), '' at the root
    basePath?: string;
    pingIntervalMs?: number;
    awayGraceMs?: number;
}

export interface Mirror {
    server: Server;
    close: () => Promise<void>;
}

export async function createMirror({ dir, key, basePath = '', pingIntervalMs = PING_INTERVAL_MS, awayGraceMs = AWAY_GRACE_MS }: MirrorOptions): Promise<Mirror> {
    const secret = mirrorSecret(key);
    const store = new MirrorStore(dir);
    await store.load();

    let publisher: Publisher | null = null;
    // What the publisher and the computers synced with it are doing, on the clock of the publisher. Not kept after a
    // restart: the publisher sends it when it connects
    let instances: LiveInstance[] = [];
    // When the publisher was last heard: what the pages show was up to date then. After a restart, when the data last
    // changed
    let seenAt = store.updatedAt;
    // Whether the pages are told that the publisher is away. After a restart, it has the same time to come back
    let away = false;
    let awayTimer: ReturnType<typeof setTimeout> | undefined;
    // How far the clock of the publisher is ahead of this one
    let clockOffsetMs = 0;
    /** The same on the clock of the mirror, on which the pages count. */
    const liveInstances = () => instances.map((instance) => ({ ...instance, clockOffsetMs: instance.clockOffsetMs + clockOffsetMs }));

    // -----------------------------------------------------------------------
    // The pages
    // -----------------------------------------------------------------------

    const app = express();
    app.disable('x-powered-by');
    app.use((_req, res, next) => {
        res.set('X-Content-Type-Options', 'nosniff');
        next();
    });
    app.use('/api', (req, res, next) => {
        if (req.method === 'GET' || req.method === 'HEAD') next();
        else res.status(403).json({ problems: ['The mirror is read-only.'], code: 'localOnly' });
    });
    app.get('/api/status', (_req, res) => {
        res.set('Cache-Control', 'no-store');
        res.json({
            status: 'online',
            uptime: process.uptime(),
            timestamp: Date.now(),
            mirror: { protocol: MIRROR_PROTOCOL, connected: publisher !== null, updatedAt: store.updatedAt },
        });
    });
    // The pages are those of another computer: no menu, no administration
    app.get('/api/admin/lock', (_req, res) => {
        res.json({ protected: false, unlocked: false, remote: true });
    });
    app.get('/api/live', (_req, res) => {
        res.set('Cache-Control', 'no-store');
        res.json({ instances: liveInstances() });
    });
    app.use('/api', (req, res) => {
        const resource = store.get(req.path);
        if (!resource) {
            // Nothing published yet
            if (req.path === '/competitions') res.json({ workDir: '', competitions: [] });
            else res.status(404).json({ problems: ['Unknown competition or event.'] });
            return;
        }
        // A page that has a version of the data only gets what changed since
        const zipped = req.acceptsEncodings('gzip') === 'gzip';
        const changes = typeof req.query.since === 'string' ? changesSince(resource, req.query.since) : null;
        if (changes) {
            res.set('X-Timing-Delta', resource.hash);
            res.set('Cache-Control', 'no-store');
            if (zipped) res.set('Content-Encoding', 'gzip');
            res.type('json').end(zipped ? changes : gunzipSync(changes));
            return;
        }
        res.set('ETag', `"${resource.hash}"`);
        // The address of an image changes with it (?v=): it is asked for once
        const versioned = isPublicImage(req.path) && typeof req.query.v === 'string';
        res.set('Cache-Control', versioned ? 'public, max-age=31536000, immutable' : 'no-cache');
        res.set('Content-Type', resource.contentType === 'application/json' ? 'application/json; charset=utf-8' : resource.contentType);
        if (!resource.json) {
            // An SVG file is shown as an image only: it can run nothing, even opened on its own
            res.set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
            const { root, name } = store.fileOf(resource);
            res.sendFile(name, { root, cacheControl: false, lastModified: false, etag: false });
            return;
        }
        res.vary('Accept-Encoding');
        if (zipped) res.set('Content-Encoding', 'gzip');
        // Answers 304 by itself when the page has it already
        res.send(zipped ? resource.json.gzip : resource.json.plain);
    });
    setupFrontendMiddleware(app, basePath);

    // -----------------------------------------------------------------------
    // The visitors
    // -----------------------------------------------------------------------

    const visitors = new WebSocketServer({ noServer: true, maxPayload: 1024 });
    const alive = new WeakSet<WebSocket>();
    visitors.on('connection', (ws) => {
        alive.add(ws);
        ws.send(JSON.stringify(mirrorUpdate()));
        ws.on('pong', () => alive.add(ws));
        // What they send is not read
        ws.on('error', () => ws.terminate());
    });
    const visitorTimer = setInterval(() => {
        for (const ws of visitors.clients) {
            if (alive.delete(ws)) ws.ping();
            else ws.terminate();
        }
    }, VISITOR_PING_INTERVAL_MS);

    function relay(message: ServerMessage): void {
        const text = JSON.stringify(message);
        for (const ws of visitors.clients) {
            if (ws.readyState !== WebSocket.OPEN) continue;
            if (ws.bufferedAmount > MAX_VISITOR_BACKLOG_BYTES) ws.terminate();
            else ws.send(text);
        }
    }
    const mirrorUpdate = (): ServerMessage => ({ type: 'MIRROR_UPDATE', connected: !away, seenAt });
    function setAway(value: boolean): void {
        clearTimeout(awayTimer);
        if (away === value) return;
        away = value;
        relay(mirrorUpdate());
    }
    const awaitPublisher = () => {
        clearTimeout(awayTimer);
        awayTimer = setTimeout(() => setAway(true), awayGraceMs);
    };
    awaitPublisher();
    const relayLive = () => relay({ type: 'LIVE_UPDATE', instances: liveInstances() });

    // -----------------------------------------------------------------------
    // The publisher
    // -----------------------------------------------------------------------

    const publishers = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

    /** Why a request to publish is refused, as an HTTP status, or who publishes. */
    function checkPublisher(req: IncomingMessage): { status: string } | { id: string; name: string; signature: string } {
        const signature = req.headers[SIGNATURE_HEADER];
        const signed = {
            method: 'GET',
            url: req.url ?? '',
            to: MIRROR_ID,
            time: Number(req.headers[TIME_HEADER]),
            nonce: String(req.headers[NONCE_HEADER]),
            body: '',
        };
        const query = new URL(req.url ?? '', 'http://mirror').searchParams;
        // Told without the key: it says nothing that GET /api/status does not
        if (query.get('protocol') !== MIRROR_PROTOCOL) return { status: '426 Upgrade Required' };
        if (typeof signature !== 'string' || !acceptRequest(secret, signed, signature)) return { status: '401 Unauthorized' };
        const id = query.get('id') ?? '';
        if (publisher && publisher.id !== id) return { status: '409 Conflict' };
        return { id, name: query.get('name') ?? '', signature };
    }

    function onPublisher(socket: WebSocket, id: string, name: string, signature: string): void {
        // The same computer again: its connection dropped before the mirror could tell
        publisher?.socket.terminate();
        const own: Publisher = { id, name, socket };
        publisher = own;
        seenAt = new Date().toISOString();
        setAway(false);
        log.info(`"${name}" publishes.`);

        const nonce = crypto.randomUUID();
        const channel = new Channel<MirrorMessage, PublisherMessage>(secret, signature, nonce, 'mirror');
        const send = (message: MirrorMessage) => {
            if (socket.readyState === WebSocket.OPEN) socket.send(channel.seal(message));
        };
        socket.send(nonce);
        send({ type: 'welcome', hashes: store.hashes() });

        // The clock: the quickest of the last pings, the time of the publisher being that of halfway through it
        const pings = new Map<number, number>();
        let samples: { durationMs: number; offsetMs: number }[] = [];
        let pingId = 0;
        let lastSeen = Date.now();
        const ping = () => {
            if (Date.now() - lastSeen > PUBLISHER_TIMEOUT_MS) {
                socket.terminate();
                return;
            }
            pings.set(++pingId, Date.now());
            send({ type: 'ping', id: pingId });
        };
        const onPong = (pong: number, time: number) => {
            const sentAt = pings.get(pong);
            if (sentAt === undefined || !Number.isFinite(time)) return;
            for (const older of pings.keys()) if (older <= pong) pings.delete(older);
            const now = Date.now();
            samples = [...samples, { durationMs: now - sentAt, offsetMs: time - (sentAt + now) / 2 }].slice(-CLOCK_SAMPLES);
            const best = samples.reduce((a, b) => (b.durationMs < a.durationMs ? b : a));
            if (Math.abs(best.offsetMs - clockOffsetMs) < CLOCK_CHANGE_MS) return;
            clockOffsetMs = best.offsetMs;
            relayLive();
        };
        const pingTimer = setInterval(ping, pingIntervalMs);
        ping();

        async function onUpdate({ id: update, put = [], remove = [], messages = [] }: Extract<PublisherMessage, { type: 'update' }>): Promise<void> {
            try {
                if (put.length > 0 || remove.length > 0) await store.update(put, remove);
                // Replaced meanwhile by a new connection, which sends everything again
                if (publisher !== own) return;
                for (const message of messages) {
                    if (!RELAYED.has(message.type)) continue;
                    if (message.type === 'LIVE_UPDATE') {
                        instances = message.instances;
                        relayLive();
                    } else {
                        relay(message);
                    }
                }
                send({ type: 'applied', id: update });
            } catch (error) {
                // The publisher hears why; what is wrong with this computer (e.g. a full disk) stays in its log
                log.error(`Update ${update} refused: ${errorMessage(error)}`);
                send({ type: 'refused', id: update, problem: error instanceof UpdateError ? error.message : 'the mirror cannot save it' });
            }
        }

        // One after the other: the messages of an update without resources wait for the resources of those before it
        let queue = Promise.resolve();
        socket.on('message', (data) => {
            let message: PublisherMessage;
            try {
                message = channel.open(String(data));
            } catch (error) {
                log.warn(`Connection of "${name}" closed: ${errorMessage(error)}`);
                socket.terminate();
                return;
            }
            lastSeen = Date.now();
            if (publisher === own) seenAt = new Date(lastSeen).toISOString();
            if (message.type === 'pong') onPong(message.id, message.time);
            else if (message.type === 'update') {
                const update = message;
                queue = queue.then(() => onUpdate(update));
            }
        });
        socket.on('error', (error) => log.warn(`Connection of "${name}": ${errorMessage(error)}`));
        socket.on('close', () => {
            clearInterval(pingTimer);
            if (publisher !== own) return;
            publisher = null;
            awaitPublisher();
            log.info(`"${name}" no longer publishes: the pages show what it sent last.`);
        });
    }

    // -----------------------------------------------------------------------

    const server = createServer(belowBasePath(basePath, app));
    const refuse = (socket: Duplex, status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    server.on('upgrade', (req, socket, head) => {
        socket.on('error', () => socket.destroy());
        if (!stripBasePath(basePath, req)) {
            refuse(socket, '404 Not Found');
            return;
        }
        if (!(req.url ?? '').startsWith(`${PUBLISH_PATH}?`)) {
            if (visitors.clients.size >= MAX_VISITORS) refuse(socket, '503 Service Unavailable');
            else visitors.handleUpgrade(req, socket, head, (ws) => visitors.emit('connection', ws, req));
            return;
        }
        const checked = checkPublisher(req);
        if ('status' in checked) {
            log.warn(`A computer cannot publish: ${checked.status}.`);
            refuse(socket, checked.status);
            return;
        }
        publishers.handleUpgrade(req, socket, head, (ws) => onPublisher(ws, checked.id, checked.name, checked.signature));
    });

    return {
        server,
        close: async () => {
            clearInterval(visitorTimer);
            for (const ws of [...visitors.clients, ...publishers.clients]) ws.terminate();
            // What is being written is written
            await store.settled();
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
            clearTimeout(awayTimer);
        },
    };
}

/**
 * The mirror key: TIMING_MIRROR_KEY, else that of the file `key` of the folder of the mirror, written with a random one
 * at the first start.
 */
export function readMirrorKey(dir: string): string {
    const given = process.env.TIMING_MIRROR_KEY?.trim();
    const file = path.join(dir, 'key');
    if (!given && !fs.existsSync(file)) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, `${crypto.randomBytes(24).toString('base64url')}\n`, { mode: 0o600 });
        log.info('A mirror key was made.');
    }
    if (!given) log.info(`The mirror key, to type on the computer that publishes, is in ${file}`);
    const key = given || fs.readFileSync(file, 'utf8').trim();
    if (key.length < MIN_KEY_LENGTH) throw new Error(`the mirror key must have at least ${MIN_KEY_LENGTH} characters (${given ? 'TIMING_MIRROR_KEY' : file})`);
    return key;
}

/** Starts the app as a mirror (see ../server.ts). Its data is in the folder .mirror of the working directory. */
export async function startMirror(): Promise<void> {
    const dir = path.join(getWorkDir(), '.mirror');
    const port = requestedPort() ?? DEFAULT_PORT;
    const basePath = requestedBasePath();
    // Every address of the server, or only the one given, e.g. 127.0.0.1 behind a web server on the same computer
    const host = argValue('--host');
    let mirror: Mirror;
    try {
        mirror = await createMirror({ dir, key: readMirrorKey(dir), basePath });
    } catch (error) {
        log.error(`The mirror cannot start: ${errorMessage(error)}`);
        process.exit(1);
    }
    mirror.server.on('error', (error) => {
        log.error(`Cannot listen on ${host ?? ''}:${port}: ${error.message}`);
        process.exit(1);
    });
    mirror.server.listen({ port, host }, () => log.info(`🌍 Public mirror listening on http://localhost:${port}${basePath}, its data in ${dir}`));
    onShutdown(async () => {
        await mirror.close();
        process.exit(0);
    });
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => shutdown(`Received ${signal}`));
}
