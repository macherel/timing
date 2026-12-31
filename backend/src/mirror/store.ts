import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { gzip } from 'zlib';
import { createLogger, errorMessage } from '../utils/logger.js';
import { isPublicImage, isPublicRead } from '../utils/publicReads.js';
import type { PublishedResource } from './protocol.js';

const log = createLogger('Mirror');
const compress = promisify(gzip);

const INDEX_FILE = 'index.json';
const CONTENT_DIR = 'content';
const JSON_TYPE = 'application/json';
// Shown as images only (see the headers of server.ts), never as a page
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml', 'image/webp', 'image/avif'];
// Far more than a season: it keeps a mistake from filling the disk
const MAX_TOTAL_BYTES = 500 * 1024 * 1024;

export interface StoredResource {
    contentType: string;
    // SHA-256 of the content, also the name of its file
    hash: string;
    size: number;
    // Of JSON data, read by every page after each run: kept in memory, compressed too. The images are read from the disk
    json?: { plain: Buffer; gzip: Buffer };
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
        const json = contentType === JSON_TYPE ? { plain: content, gzip: await compress(content) } : undefined;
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
        for (const { path: urlPath, contentType, body } of put) {
            const known = canonicalPath(String(urlPath));
            if (known === null || !isPublicRead(known)) throw new UpdateError(`${urlPath} is not data of the public pages`);
            if (isPublicImage(known) ? !IMAGE_TYPES.includes(contentType) : contentType !== JSON_TYPE) {
                throw new UpdateError(`${urlPath} cannot be ${contentType}`);
            }
            const content = Buffer.from(String(body), 'base64');
            if (contentType === JSON_TYPE) {
                try {
                    JSON.parse(content.toString('utf8'));
                } catch {
                    throw new UpdateError(`${urlPath} is not JSON`);
                }
            }
            const hash = sha256(content);
            contents.set(hash, content);
            next.set(known, await this.resource(contentType, hash, content));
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
