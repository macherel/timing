import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { gzip } from 'zlib';
import { textDelta } from '../mirror/jsonDelta.js';
import { ConnectError, connectMirror, LostError, RefusedError, type ConnectProblem, type MirrorConnection } from '../mirror/connection.js';
import { mirrorSecret, type PublishedResource } from '../mirror/protocol.js';
import type { ServerMessage } from '../types/messages.js';
import { computerName } from '../utils/computerName.js';
import { createLogger, errorMessage } from '../utils/logger.js';
import { onBroadcast } from '../websocket/wsServer.js';
import { readMirrorSettings } from './hardware/deviceConfig.js';
import { shownInstances } from './openCompetitions.js';
import { eventResults, listPublishedCompetitions, publishedData, type PublicImage } from './publicData.js';
import { getLive } from './syncService.js';

/**
 * Publishes the competitions chosen for it on the public mirror (mirror in config.yaml, see mirror/server.ts), so that
 * their live and results pages can be read on the internet.
 *
 * The mirror has a copy of what these pages read. This service compares it with what they would read now, each time
 * something changes here and every 30 s, and sends the differences, with the messages that refresh the pages concerned.
 * So a lost connection needs nothing special: the next comparison sends what is missing, and withdraws what is no longer
 * published. Nothing here waits for the mirror: without the internet, the timing goes on as usual.
 */

const log = createLogger('Publish');
const compress = promisify(gzip);

const CONFIG_INTERVAL_MS = 3000;
// Everything is compared again: files changed by hand, events that open or close with time
const COMPARE_INTERVAL_MS = 30_000;
// After a run, the rest of its competition (e.g. the finals it gives the finalists of) is compared a little later
const COMPARE_DELAY_MS = 1000;
const FIRST_RETRY_MS = 2000;
const MAX_RETRY_MS = 30_000;
// Images added by hand to a folder can be larger than those added from the pages
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
// The JSON data is sent in several updates beyond that
const MAX_UPDATE_BYTES = 4 * 1024 * 1024;

const PUBLISHER_ID = crypto.randomUUID();

export interface PublishStatus {
    // Whether config.yaml has a mirror
    enabled: boolean;
    url: string | null;
    connected: boolean;
    // Why it is not connected (see ConnectProblem); or connected, that the mirror did not take something ("refused"), or
    // that files of the competitions cannot be read ("files"): what the mirror has is left as it is
    problem: ConnectProblem | 'refused' | 'files' | null;
    detail: string | null;
    // The mirror has everything as it is here
    upToDate: boolean;
    // When it last was so
    publishedAt: string | null;
}

const OFF: PublishStatus = { enabled: false, url: null, connected: false, problem: null, detail: null, upToDate: false, publishedAt: null };
let status: PublishStatus = OFF;
export const getPublishStatus = (): PublishStatus => status;

const sha256 = (data: Buffer | string) => crypto.createHash('sha256').update(data).digest('hex');

const IMAGE_TYPES: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
};

// The hash of each image by file, reused while its size and modification time do not change
const imageHashes = new Map<string, { mtimeMs: number; size: number; hash: string }>();

/** The hash of an image, or null when it cannot be published. */
async function imageHash(file: string): Promise<string | null> {
    const stats = await fs.promises.stat(file).catch(() => null);
    if (!stats) return null;
    const known = imageHashes.get(file);
    if (known && known.mtimeMs === stats.mtimeMs && known.size === stats.size) return known.hash;
    if (stats.size > MAX_IMAGE_BYTES) {
        log.warn(`${file} is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB: it is not published.`);
        imageHashes.set(file, { mtimeMs: stats.mtimeMs, size: stats.size, hash: '' });
        return null;
    }
    const hash = sha256(await fs.promises.readFile(file));
    imageHashes.set(file, { mtimeMs: stats.mtimeMs, size: stats.size, hash });
    return hash;
}

/** The message that makes the pages read data again, given its address and what it is now. */
function messageFor(address: string, data: unknown): ServerMessage | null {
    if (address === '/competitions') return { type: 'COMPETITIONS_UPDATE' };
    if (address === '/theme') return { type: 'THEME_UPDATE', competition: null };
    const [, , competition, event, kind] = address.split('/').map(decodeURIComponent);
    if (kind === undefined) return event === 'theme' ? { type: 'THEME_UPDATE', competition } : null;
    if (kind === 'sponsors') return { type: 'SPONSORS_UPDATE' };
    if (kind === 'portraits') return { type: 'PORTRAITS_UPDATE', competition, event };
    if (kind === 'settings') return { type: 'SETTINGS_UPDATE', competition, event, settings: (data as { settings: Extract<ServerMessage, { type: 'SETTINGS_UPDATE' }>['settings'] }).settings };
    return { type: 'SYNC_UPDATE', competition, event };
}

/** What is published during a connection. */
class Publication {
    // What the mirror has
    private readonly hashes: Map<string, string>;
    // The texts of the data it has, to send only what changes in them
    private static readonly texts = new Map<string, string>();
    // The events with a new run or a change of their own, by address
    private readonly events = new Map<string, { competition: string; event: string }>();
    private compareAt = 0;
    private wake: () => void = () => {};
    private open = true;
    private published: ReadonlySet<string> = new Set();
    // One live message on its way at a time: over a slow connection, only the last one follows
    private liveSending = false;
    private liveWaiting = false;
    private lastLive = '';

    constructor(private readonly connection: MirrorConnection) {
        this.hashes = new Map(Object.entries(connection.hashes));
        void connection.closed.then(() => this.stop());
    }

    private stop(): void {
        this.open = false;
        this.wake();
    }

    /** A message is sent to the pages of this computer: what it is about may have changed. */
    onMessage(message: ServerMessage): void {
        switch (message.type) {
            case 'LIVE_UPDATE':
                this.sendLive();
                return;
            case 'RUN_RESULT':
            case 'RESULT_UPDATE':
            case 'SETTINGS_UPDATE':
            case 'SYNC_UPDATE':
                this.events.set(`${message.competition}\n${message.event}`, { competition: message.competition, event: message.event });
                this.compareAt = Math.min(this.compareAt, Date.now() + COMPARE_DELAY_MS);
                break;
            case 'COMPETITIONS_UPDATE':
            case 'THEME_UPDATE':
            case 'SPONSORS_UPDATE':
            case 'PORTRAITS_UPDATE':
            case 'WORK_DIR_CHANGED':
                this.compareAt = 0;
                break;
            default:
                return;
        }
        status = { ...status, upToDate: false };
        this.wake();
    }

    /** Publishes the changes until the connection is closed. */
    async run(): Promise<void> {
        while (this.open) {
            try {
                await this.next();
            } catch (error) {
                if (!this.open || error instanceof LostError) throw error;
                log.error(`The competitions cannot be read, nothing changes on the mirror: ${errorMessage(error)}`);
                status = { ...status, problem: 'files', detail: errorMessage(error), upToDate: false };
                this.compareAt = Date.now() + COMPARE_INTERVAL_MS;
            }
        }
    }

    private async next(): Promise<void> {
        if (this.events.size > 0) return this.publishEvents();
        if (Date.now() < this.compareAt) {
            return new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, this.compareAt - Date.now());
                this.wake = () => {
                    clearTimeout(timer);
                    resolve();
                };
            });
        }
        const nextCompare = Date.now() + COMPARE_INTERVAL_MS;
        this.compareAt = nextCompare;
        await this.publishAll();
        // Unless something changed meanwhile, or was refused
        if (this.events.size === 0 && this.compareAt === nextCompare && status.problem === null) {
            status = { ...status, upToDate: true, publishedAt: new Date().toISOString() };
        }
    }

    /** At once after a run, before anything else: the results of its event. */
    private async publishEvents(): Promise<void> {
        for (const [key, { competition, event }] of this.events) {
            this.events.delete(key);
            const json = this.published.has(competition) ? await eventResults(competition, event) : null;
            if (json) await this.send(json, []);
        }
    }

    private async publishAll(): Promise<void> {
        const competitions = await listPublishedCompetitions();
        let data = await publishedData(competitions);
        const names = new Set(competitions.map(({ name }) => name));
        const changed = names.size !== this.published.size || [...names].some((name) => !this.published.has(name));
        this.published = names;
        status = { ...status, problem: null, detail: null };
        // The images first: the pages find them once they hear of them. Runs may be timed meanwhile
        if (await this.sendImages(data.images)) data = await publishedData(competitions);
        const kept = new Set([...data.json.keys(), ...data.images.map((image) => image.path)]);
        await this.send(data.json, [...this.hashes.keys()].filter((address) => !kept.has(address)));
        if (changed || this.lastLive === '') this.sendLive();
    }

    /** Sends the images the mirror does not have, one by one, the new runs in between. Whether there were any. */
    private async sendImages(images: PublicImage[]): Promise<boolean> {
        let some = false;
        for (const { path: address, file } of images) {
            const hash = await imageHash(file);
            if (!hash || this.hashes.get(address) === hash) continue;
            const content = await fs.promises.readFile(file).catch(() => null);
            if (!content) continue;
            some = true;
            const contentType = IMAGE_TYPES[path.extname(file).toLowerCase()];
            await this.update({ put: [{ path: address, contentType, body: content.toString('base64') }] }, [[address, sha256(content), null]]);
            await this.publishEvents();
        }
        return some;
    }

    /** Sends the data the mirror does not have as it is here, and removes what it must no longer have. */
    private async send(json: Map<string, unknown>, remove: string[]): Promise<void> {
        let put: PublishedResource[] = [];
        let applied: [string, string, string | null][] = [];
        let messages = new Map<string, ServerMessage>();
        let size = 0;
        const flush = async (removed: string[] = []) => {
            if (put.length === 0 && removed.length === 0) return;
            await this.update({ put, remove: removed, messages: [...messages.values()] }, applied, removed);
            [put, applied, messages, size] = [[], [], new Map(), 0];
        };
        for (const [address, data] of json) {
            const text = JSON.stringify(data);
            const hash = sha256(text);
            if (this.hashes.get(address) === hash) {
                Publication.texts.set(address, text);
                continue;
            }
            const resource = await this.resource(address, text, hash);
            const bytes = JSON.stringify(resource).length;
            if (size + bytes > MAX_UPDATE_BYTES) await flush();
            put.push(resource);
            applied.push([address, hash, text]);
            size += bytes;
            const message = messageFor(address, data);
            if (message) messages.set(JSON.stringify([message.type, 'competition' in message && message.competition, 'event' in message && message.event]), message);
        }
        await flush(remove);
    }

    /** Data to send: only what changed when it is smaller, the whole compressed otherwise. */
    private async resource(address: string, text: string, hash: string): Promise<PublishedResource> {
        const body = (await compress(text)).toString('base64');
        const before = Publication.texts.get(address);
        const from = before === undefined ? undefined : sha256(before);
        if (before !== undefined && from !== undefined && this.hashes.get(address) === from) {
            const delta = textDelta(before, text);
            if (delta && JSON.stringify(delta).length < body.length) return { path: address, from, hash, delta };
        }
        return { path: address, contentType: 'application/json', body, gzip: true };
    }

    private async update(content: Parameters<MirrorConnection['update']>[0], applied: [string, string, string | null][], removed: string[] = []): Promise<void> {
        try {
            await this.connection.update(content);
        } catch (error) {
            if (!(error instanceof RefusedError)) throw error;
            // Sent whole at the next comparison; the rest goes on
            for (const [address] of applied) Publication.texts.delete(address);
            log.error(`The mirror refuses ${applied.map(([address]) => address).join(', ')}: ${error.message}`);
            status = { ...status, problem: 'refused', detail: error.message, upToDate: false };
            return;
        }
        for (const [address, hash, text] of applied) {
            this.hashes.set(address, hash);
            if (text !== null) Publication.texts.set(address, text);
        }
        for (const address of removed) {
            this.hashes.delete(address);
            Publication.texts.delete(address);
        }
    }

    /** What the computers are doing in the published competitions: at once, without waiting for the data. */
    private sendLive(): void {
        if (this.liveSending) {
            this.liveWaiting = true;
            return;
        }
        const message: ServerMessage = { type: 'LIVE_UPDATE', instances: shownInstances(getLive(), (competition) => this.published.has(competition)) };
        const text = JSON.stringify(message);
        if (text === this.lastLive) return;
        this.lastLive = text;
        this.liveSending = true;
        this.connection
            .update({ messages: [message] })
            // Lost: sent again by the next connection
            .catch(() => {})
            .finally(() => {
                this.liveSending = false;
                if (!this.liveWaiting || !this.open) return;
                this.liveWaiting = false;
                this.sendLive();
            });
    }
}

let publication: Publication | null = null;
let session: { key: string; stop: () => void } | null = null;
let configTimer: NodeJS.Timeout | undefined;

/** Connects to a mirror, and again each time the connection is lost, until it is stopped. */
function startSession(url: string, key: string): () => void {
    const secret = mirrorSecret(key);
    let stopped = false;
    let connection: MirrorConnection | null = null;
    let endWait: () => void = () => {};
    const set = (changes: Partial<PublishStatus>) => {
        if (!stopped) status = { ...status, ...changes };
    };
    status = { ...OFF, enabled: true, url };

    void (async () => {
        let retryMs = FIRST_RETRY_MS;
        let lastProblem = '';
        while (!stopped) {
            try {
                connection = await connectMirror(url, secret, { id: PUBLISHER_ID, name: computerName() });
                if (stopped) break;
                log.info(`Connected to the public mirror ${url}.`);
                retryMs = FIRST_RETRY_MS;
                lastProblem = '';
                set({ connected: true, problem: null, detail: null });
                publication = new Publication(connection);
                await publication.run();
                if (!stopped) log.warn('The connection to the public mirror is lost.');
                set({ connected: false, upToDate: false, problem: 'unreachable', detail: null });
            } catch (error) {
                const problem = error instanceof ConnectError ? error.problem : 'unreachable';
                // Said once, not at each try
                const text = `${problem} (${errorMessage(error)})`;
                if (!stopped && text !== lastProblem) log.warn(`Cannot publish on ${url}: ${text}. Trying again.`);
                lastProblem = text;
                set({ connected: false, upToDate: false, problem, detail: errorMessage(error) });
            } finally {
                publication = null;
                connection?.close();
                connection = null;
            }
            if (stopped) break;
            await new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, retryMs);
                endWait = () => {
                    clearTimeout(timer);
                    resolve();
                };
            });
            retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
        }
        connection?.close();
    })();

    return () => {
        stopped = true;
        connection?.close();
        endWait();
    };
}

/** Follows the mirror section of config.yaml: it can be added, changed or removed at any time. */
async function readConfig(): Promise<void> {
    const settings = await readMirrorSettings();
    // The file cannot be read now (e.g. being changed by hand): as before
    if (settings === undefined) return;
    const key = settings ? JSON.stringify([settings.url, settings.key]) : null;
    if (key === (session?.key ?? null)) return;
    session?.stop();
    session = null;
    status = OFF;
    if (settings && key) session = { key, stop: startSession(settings.url, settings.key) };
    else log.info('No public mirror in config.yaml: nothing is published.');
}

export function initPublishService(): void {
    onBroadcast((message) => publication?.onMessage(message));
    configTimer = setInterval(() => void readConfig(), CONFIG_INTERVAL_MS);
    void readConfig();
}

export function stopPublishService(): void {
    clearInterval(configTimer);
    onBroadcast(null);
    session?.stop();
    session = null;
    status = OFF;
}
