import { WebSocket } from 'ws';
import { requestHeaders, SIGNATURE_HEADER } from '../services/syncAuth.js';
import type { ServerMessage } from '../shared/messages.js';
import {
    Channel,
    MAX_MESSAGE_BYTES,
    MIRROR_ID,
    type MirrorMessage,
    type PublishedResource,
    type PublisherMessage,
    publishUrl,
} from './protocol.js';
import { objectOf } from '../utils/unknown.js';
import { errorMessage } from '../utils/logger.js';

/**
 * The connection of the publisher to the public mirror (see protocol.ts).
 */

const STATUS_PATH = '/api/status';
const CONNECT_TIMEOUT_MS = 10_000;
// An update is answered once received whole: long enough for an image over a poor mobile connection
const UPDATE_TIMEOUT_MS = 60_000;
// The mirror sends a ping every 5 s
const SILENCE_TIMEOUT_MS = 20_000;

/**
 * Why the computer cannot publish: the mirror does not answer, what answers is not a mirror, it has another key, another
 * computer is publishing, or it has another version of the app.
 */
export type ConnectProblem = 'unreachable' | 'notMirror' | 'key' | 'busy' | 'version';

export class ConnectError extends Error {
    constructor(
        readonly problem: ConnectProblem,
        detail = '',
    ) {
        super(detail || problem);
    }
}

/** The mirror did not take an update: none of it was applied. */
export class RefusedError extends Error {}

/** The connection is lost: whether the update was applied is not known. */
export class LostError extends Error {
    constructor() {
        super('the connection to the mirror is lost');
    }
}

export interface MirrorConnection {
    // The hash of each resource the mirror has, when it was connected
    hashes: Record<string, string>;
    /** Sends an update: done once the mirror applied it. Fails with a RefusedError or a LostError. */
    update(content: { put?: PublishedResource[]; remove?: string[]; messages?: ServerMessage[] }): Promise<void>;
    // Once the connection is closed, whoever closed it
    closed: Promise<void>;
    close(): void;
}

const PROBLEMS: Record<number, ConnectProblem> = { 401: 'key', 409: 'busy', 426: 'version' };

/** Connects to the mirror at an address (http or https). Fails with a ConnectError. */
export async function connectMirror(address: string, secret: Buffer, publisher: { id: string; name: string }): Promise<MirrorConnection> {
    // Its clock, which dates the request; and where it really is, when it leads elsewhere (http to https)
    let origin: URL;
    // The path it is served below, which is not part of what is signed: the mirror takes it off
    let basePath: string;
    const statusPath = `${new URL(address).pathname.replace(/\/+$/, '')}${STATUS_PATH}`;
    const sentAt = Date.now();
    let status: Record<string, unknown>;
    try {
        const response = await fetch(new URL(statusPath, address), { signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS), cache: 'no-store' });
        origin = new URL(response.url);
        basePath = origin.pathname.endsWith(STATUS_PATH) ? origin.pathname.slice(0, -STATUS_PATH.length) : '';
        if (response.status >= 500) throw new ConnectError('unreachable', `HTTP ${response.status}`);
        status = objectOf(await response.json().catch(() => null));
    } catch (error) {
        if (error instanceof ConnectError) throw error;
        throw new ConnectError('unreachable', errorMessage(error instanceof Error && error.cause ? error.cause : error));
    }
    if (typeof status.timestamp !== 'number' || !status.mirror) throw new ConnectError('notMirror');
    const clockOffsetMs = status.timestamp - (sentAt + Date.now()) / 2;

    const url = publishUrl(publisher);
    const headers = requestHeaders(secret, { method: 'GET', url, to: MIRROR_ID, time: Math.round(Date.now() + clockOffsetMs), body: '' });
    const socket = new WebSocket(`${origin.protocol === 'https:' ? 'wss' : 'ws'}://${origin.host}${basePath}${url}`, {
        headers,
        handshakeTimeout: CONNECT_TIMEOUT_MS,
        maxPayload: MAX_MESSAGE_BYTES,
    });

    let channel: Channel<PublisherMessage, MirrorMessage> | null = null;
    const waiting = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
    let updates = 0;
    let silence: NodeJS.Timeout | undefined;
    const heard = () => {
        clearTimeout(silence);
        silence = setTimeout(() => socket.terminate(), SILENCE_TIMEOUT_MS);
    };
    const send = (message: PublisherMessage) => {
        if (channel && socket.readyState === WebSocket.OPEN) socket.send(channel.seal(message));
    };
    const closed = new Promise<void>((resolve) => {
        socket.on('close', () => {
            clearTimeout(silence);
            for (const { reject } of waiting.values()) reject(new LostError());
            waiting.clear();
            resolve();
        });
    });

    const hashes = await new Promise<Record<string, string>>((resolve, reject) => {
        const failed = (error: Error) => reject(error instanceof ConnectError ? error : new ConnectError('unreachable', error.message));
        socket.on('error', failed);
        socket.on('unexpected-response', (_request, response) => {
            failed(new ConnectError(PROBLEMS[response.statusCode ?? 0] ?? 'unreachable', `HTTP ${response.statusCode}`));
            response.resume();
            socket.terminate();
        });
        socket.on('close', () => failed(new Error('the connection is closed')));
        socket.on('open', heard);
        socket.on('message', (data) => {
            heard();
            const text = String(data);
            if (!channel) {
                channel = new Channel(secret, headers[SIGNATURE_HEADER], text, 'publisher');
                return;
            }
            let message: MirrorMessage;
            try {
                message = channel.open(text);
            } catch {
                // Not from the mirror: something in between changed it
                failed(new ConnectError('key'));
                socket.terminate();
                return;
            }
            if (message.type === 'welcome') resolve(message.hashes);
            else if (message.type === 'ping') send({ type: 'pong', id: message.id, time: Date.now() });
            else {
                const update = waiting.get(message.id);
                waiting.delete(message.id);
                if (message.type === 'applied') update?.resolve();
                else update?.reject(new RefusedError(message.problem));
            }
        });
    });

    return {
        hashes,
        update(content) {
            const id = ++updates;
            return new Promise<void>((resolve, reject) => {
                if (socket.readyState !== WebSocket.OPEN) {
                    reject(new LostError());
                    return;
                }
                // Lost, though the socket does not know yet: a new connection starts again
                const timer = setTimeout(() => socket.terminate(), UPDATE_TIMEOUT_MS);
                const done = <T extends unknown[]>(then: (...args: T) => void) => (...args: T) => {
                    clearTimeout(timer);
                    then(...args);
                };
                waiting.set(id, { resolve: done(resolve), reject: done(reject) });
                send({ type: 'update', id, ...content });
            });
        },
        closed,
        close: () => socket.close(),
    };
}
