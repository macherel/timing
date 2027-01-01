import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { gunzip, gunzipSync, gzip, gzipSync } from 'zlib';
import { applyDelta, textDelta } from '../shared/jsonDelta.js';
import { createLogger, errorMessage } from '../utils/logger.js';
import { isPublicImage, isPublicRead } from '../utils/publicReads.js';
import type { PublishedResource } from './protocol.js';

const log = createLogger('Mirror');
const compress = promisify(gzip);
const decompress = promisify(gunzip);

const INDEX_FILE = 'index.json';
const CONTENT_DIR = 'content';
const JSON_TYPE = 'application/json';
// Shown as images only (see the headers of server.ts), never as a page
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml', 'image/webp', 'image/avif'];
// Far more than a season: it keeps a mistake from filling the disk
const MAX_TOTAL_BYTES = 500 * 1024 * 1024;
const MAX_CONTENT_BYTES = 32 * 1024 * 1024;
// The versions before the current one a page can have to be sent only what changed: about as many runs ago. One that
// has an older one (a phone back from sleep) gets everything
const KEPT_VERSIONS = 20;

export interface StoredResource {
    contentType: string;
    // SHA-256 of the content, also the name of its file
    hash: string;
    size: number;
    // Of JSON data, read by every page after each run: kept in memory, compressed too. The images are read from the disk
    json?: {
        plain: Buffer;
        gzip: Buffer;
        // The versions before this one, the last first, compressed
        before: { hash: string; gzip: Buffer }[];
        // What changed since those a page had, once asked for: compressed, or null when everything is to be sent
        deltas: Map<string, Buffer | null>;
    };
}

interface Index {
    updatedAt: string | null;
    resources: Record<string, { contentType: string; hash: string; size: number }>;
}

/** Why an update cannot be applied: none of it was. */
export class UpdateError extends Error {}

const sha256 = (data: Buffer) => crypto.createHash('sha256').update(data).digest('hex');

/** A path below /api, each part encoded the same way whoever wrote it; null when it cannot be read. */
export function canonicalPath(urlPath: string): string | null {
    try {
        return urlPath
            .split('/')
            .map((part) => encodeURIComponent(decodeURIComponent(part)))
            .join('/');
    } catch {
        return null;
    }
}

/**
 * What the mirror shows, kept on the disk to be there after a restart: the content of each resource in a file named
 * after its hash, and the index of their paths. The index is replaced at once, after the files it needs are written and
 * before those it no longer needs are deleted, so it is always complete.
 */
export class MirrorStore {
    private resources = new Map<string, StoredResource>();
    private queue: Promise<unknown> = Promise.resolve();
    updatedAt: string | null = null;

    constructor(private readonly dir: string) {}

    private contentFile = (hash: string) => path.join(this.dir, CONTENT_DIR, hash);

    get(urlPath: string): StoredResource | undefined {
        const known = canonicalPath(urlPath);
        return known === null ? undefined : this.resources.get(known);
    }

    /** The file of a resource, below `root`. */
    fileOf = (resource: StoredResource) => ({ root: path.join(this.dir, CONTENT_DIR), name: resource.hash });

    hashes = (): Record<string, string> => Object.fromEntries([...this.resources].map(([known, { hash }]) => [known, hash]));

    /** Reads what was kept. A resource whose file is missing or damaged is left out: the publisher sends it again. */
    async load(): Promise<void> {
        await fs.promises.mkdir(path.join(this.dir, CONTENT_DIR), { recursive: true });
        let index: Index;
        try {
            index = JSON.parse(await fs.promises.readFile(path.join(this.dir, INDEX_FILE), 'utf8'));
        } catch (error: any) {
            if (error.code !== 'ENOENT') log.warn(`${path.join(this.dir, INDEX_FILE)} cannot be read, starting empty: ${errorMessage(error)}`);
            return;
        }
        for (const [known, { contentType, hash, size }] of Object.entries(index.resources)) {
            const content = await fs.promises.readFile(this.contentFile(hash)).catch(() => null);
            if (content && sha256(content) === hash) this.resources.set(known, await this.resource(contentType, hash, content));
            else log.warn(`${known} (${size} bytes) is damaged or missing, left out.`);
        }
        this.updatedAt = index.updatedAt;
    }

    private async resource(contentType: string, hash: string, content: Buffer): Promise<StoredResource> {
        const json = contentType === JSON_TYPE ? { plain: content, gzip: await compress(content), before: [], deltas: new Map() } : undefined;
        return { contentType, hash, size: content.length, json };
    }

    /** Applies an update as a whole, after those before it. Throws an UpdateError, and changes nothing, when it is wrong. */
    update(put: PublishedResource[], remove: string[]): Promise<void> {
        const done = this.queue.then(() => this.apply(put, remove));
        this.queue = done.catch(() => {});
        return done;
    }

    /** Once the updates given so far are applied. */
    settled = (): Promise<void> => this.queue.then(() => {});

    private async apply(put: PublishedResource[], remove: string[]): Promise<void> {
        const next = new Map(this.resources);
        for (const removed of remove) {
            const known = canonicalPath(String(removed));
            if (known !== null) next.delete(known);
        }
        const contents = new Map<string, Buffer>();
        for (const published of put) {
            const { path: urlPath } = published;
            const known = canonicalPath(String(urlPath));
            if (known === null || !isPublicRead(known)) throw new UpdateError(`${urlPath} is not data of the public pages`);
            const contentType = 'delta' in published ? JSON_TYPE : published.contentType;
            if (isPublicImage(known) ? !IMAGE_TYPES.includes(contentType) : contentType !== JSON_TYPE) {
                throw new UpdateError(`${urlPath} cannot be ${contentType}`);
            }
            const current = next.get(known);
            const content = await this.contentOf(published, current);
            if (contentType === JSON_TYPE) {
                try {
                    JSON.parse(content.toString('utf8'));
                } catch {
                    throw new UpdateError(`${urlPath} is not JSON`);
                }
            }
            const hash = sha256(content);
            // As it was: with the versions before it
            if (current?.hash === hash && current.contentType === contentType) continue;
            const resource = await this.resource(contentType, hash, content);
            if (resource.json && current?.json) {
                resource.json.before = [{ hash: current.hash, gzip: current.json.gzip }, ...current.json.before].slice(0, KEPT_VERSIONS);
            }
            contents.set(hash, content);
            next.set(known, resource);
        }
        const total = [...next.values()].reduce((sum, { size }) => sum + size, 0);
        if (total > MAX_TOTAL_BYTES) throw new UpdateError(`more than ${MAX_TOTAL_BYTES / 1024 / 1024} MB in all`);

        for (const [hash, content] of contents) await writeWhole(this.contentFile(hash), content);
        const updatedAt = new Date().toISOString();
        const index: Index = {
            updatedAt,
            resources: Object.fromEntries([...next].map(([known, { contentType, hash, size }]) => [known, { contentType, hash, size }])),
        };
        await writeWhole(path.join(this.dir, INDEX_FILE), JSON.stringify(index));
        this.resources = next;
        this.updatedAt = updatedAt;
        await this.deleteUnused();
    }

    private async contentOf(published: PublishedResource, current: StoredResource | undefined): Promise<Buffer> {
        if ('delta' in published) {
            if (!current?.json || current.hash !== published.from) throw new UpdateError(`${published.path} is not the version that changed`);
            let content: Buffer;
            try {
                content = Buffer.from(JSON.stringify(applyDelta(JSON.parse(current.json.plain.toString('utf8')), published.delta)));
            } catch (error) {
                throw new UpdateError(`${published.path} cannot be changed: ${errorMessage(error)}`);
            }
            if (sha256(content) !== published.hash) throw new UpdateError(`${published.path} is not as expected once changed`);
            return content;
        }
        const body = Buffer.from(String(published.body), 'base64');
        if (!published.gzip) return body;
        return decompress(body, { maxOutputLength: MAX_CONTENT_BYTES }).catch((error) => {
            throw new UpdateError(`${published.path} cannot be decompressed: ${errorMessage(error)}`);
        });
    }

    /** What is no longer shown is not kept: a competition withdrawn leaves nothing on the mirror. */
    private async deleteUnused(): Promise<void> {
        const used = new Set([...this.resources.values()].map(({ hash }) => hash));
        for (const name of await fs.promises.readdir(path.join(this.dir, CONTENT_DIR))) {
            if (!used.has(name)) await fs.promises.rm(this.contentFile(name), { force: true });
        }
    }
}

/** Writes a file through a temporary one, so it is never half written. */
async function writeWhole(file: string, content: Buffer | string): Promise<void> {
    const temporary = `${file}.tmp`;
    await fs.promises.writeFile(temporary, content);
    await fs.promises.rename(temporary, file);
}

const UNCHANGED = gzipSync('null');

/**
 * What changed in JSON data since a version a page has (its hash), compressed: a delta, or null when nothing did. Null
 * when everything is to be sent: that version is not known, or it would not be much smaller. Worked out once for all
 * the pages that have the same version.
 */
export function changesSince({ hash, json }: StoredResource, since: string): Buffer | null {
    if (!json) return null;
    if (since === hash) return UNCHANGED;
    const known = json.deltas.get(since);
    if (known !== undefined) return known;
    const version = json.before.find((before) => before.hash === since);
    if (!version) return null;
    const delta = textDelta(gunzipSync(version.gzip).toString('utf8'), json.plain.toString('utf8'));
    const compressed = delta && gzipSync(JSON.stringify(delta));
    const changes = compressed && compressed.length < json.gzip.length / 2 ? compressed : null;
    json.deltas.set(since, changes);
    return changes;
}
