import fs from 'fs';
import path from 'path';
import yaml from 'yaml';
import { createLogger, errorMessage } from '../utils/logger.js';
import { folderNameProblem } from './competitionService.js';

/**
 * The portraits of the participants of an event (shown by the live page of finals when a duel starts and when it is
 * won): one image per bib, <bib>.jpg, .png or .webp, in the portraits folder of the event. Its portraits.yaml lists the
 * portraits removed, so the sync removes them on the other computers too instead of copying them back:
 *
 *   removed:
 *     - 12.jpg
 */

const log = createLogger('Portraits');

export const PORTRAITS_DIR = 'portraits';
export const PORTRAITS_FILE = 'portraits.yaml';
const EXTENSIONS = ['.jpg', '.png', '.webp'];
// The page sends a reduced photo: far less than this
export const MAX_PORTRAIT_BYTES = 5 * 1024 * 1024;

/** A portrait that cannot be saved or found: the HTTP status and why. */
export class PortraitError extends Error {
    constructor(readonly status: 404 | 413 | 422, message: string) {
        super(message);
    }
}

export const portraitsDir = (eventDir: string) => path.join(eventDir, PORTRAITS_DIR);

/** Whether a file name is that of a portrait: <bib>.jpg, .png or .webp. */
export const isPortraitName = (name: string) => !name.startsWith('.') && EXTENSIONS.includes(path.extname(name).toLowerCase()) && path.basename(name, path.extname(name)) !== '';

/** The extension of an image, from its first bytes, or null when it is none of the kinds of a portrait. */
function imageExtension(content: Buffer): string | null {
    const ascii = (offset: number, text: string) => content.subarray(offset, offset + text.length).toString('latin1') === text;
    if (content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) return '.jpg';
    if (content[0] === 0x89 && ascii(1, 'PNG')) return '.png';
    if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return '.webp';
    return null;
}

async function readRemoved(dir: string): Promise<Set<string>> {
    try {
        const parsed = yaml.parse(await fs.promises.readFile(path.join(dir, PORTRAITS_FILE), 'utf8')) ?? {};
        return new Set((Array.isArray(parsed.removed) ? parsed.removed : []).filter((name: unknown) => typeof name === 'string'));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log.warn(`${path.join(dir, PORTRAITS_FILE)} cannot be read: ${errorMessage(error)}`);
        return new Set();
    }
}

async function writeRemoved(dir: string, removed: Set<string>): Promise<void> {
    const header = '# Portraits removed from this folder, so the sync removes them on the other computers too\n';
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, PORTRAITS_FILE), header + yaml.stringify({ removed: [...removed].sort() }));
}

/** The portrait files of a folder, those removed left out. */
async function portraitFiles(dir: string, removed: Set<string>): Promise<string[]> {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    return entries.filter((entry) => entry.isFile() && isPortraitName(entry.name) && !removed.has(entry.name)).map((entry) => entry.name);
}

/** The portraits of an event folder: their bib, file and modification time (to know when one changed). */
export async function listPortraits(eventDir: string): Promise<{ bib: string; file: string; mtimeMs: number }[]> {
    const dir = portraitsDir(eventDir);
    const files = await portraitFiles(dir, await readRemoved(dir));
    const portraits = await Promise.all(
        files.map(async (file) => {
            const stats = await fs.promises.stat(path.join(dir, file)).catch(() => null);
            return stats ? [{ bib: path.basename(file, path.extname(file)), file, mtimeMs: Math.round(stats.mtimeMs) }] : [];
        })
    );
    return portraits.flat().sort((a, b) => a.bib.localeCompare(b.bib, undefined, { numeric: true }));
}

/** The path of the portrait of a bib, or null. */
export async function portraitPath(eventDir: string, bib: string): Promise<string | null> {
    const found = (await listPortraits(eventDir)).find((portrait) => portrait.bib === bib);
    return found ? path.join(portraitsDir(eventDir), found.file) : null;
}

/** Saves the portrait of a bib (a JPEG, PNG or WebP image), in place of the one it had. Returns whether it had none. */
export async function savePortrait(eventDir: string, bib: string, content: Buffer): Promise<{ created: boolean }> {
    const problem = folderNameProblem(bib, 'file');
    if (problem) throw new PortraitError(422, `The bib cannot be the name of a file: ${problem}`);
    if (content.length > MAX_PORTRAIT_BYTES) throw new PortraitError(413, `The image is larger than ${MAX_PORTRAIT_BYTES / 1024 / 1024} MB.`);
    const extension = imageExtension(content);
    if (!extension) throw new PortraitError(422, 'A portrait is a JPEG, PNG or WebP image.');
    const dir = portraitsDir(eventDir);
    const removed = await readRemoved(dir);
    const file = `${bib}${extension}`;
    // The one of another kind it replaces
    const others = (await portraitFiles(dir, removed)).filter((other) => path.basename(other, path.extname(other)) === bib && other !== file);
    const created = !(await portraitFiles(dir, removed)).includes(file) && others.length === 0;
    for (const other of others) {
        await fs.promises.rm(path.join(dir, other), { force: true });
        removed.add(other);
    }
    removed.delete(file);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, file), content);
    await writeRemoved(dir, removed);
    return { created };
}

/** Removes the portrait of a bib, on the other computers too. */
export async function deletePortrait(eventDir: string, bib: string): Promise<void> {
    const dir = portraitsDir(eventDir);
    const removed = await readRemoved(dir);
    const files = (await portraitFiles(dir, removed)).filter((file) => path.basename(file, path.extname(file)) === bib);
    if (files.length === 0) throw new PortraitError(404, `No portrait for ${bib}.`);
    for (const file of files) {
        await fs.promises.rm(path.join(dir, file), { force: true });
        removed.add(file);
    }
    await writeRemoved(dir, removed);
}

/** The files of a portraits folder that the sync shares: its portraits.yaml and its portraits. */
export async function syncedPortraitFiles(eventDir: string): Promise<string[]> {
    const dir = portraitsDir(eventDir);
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    return entries.filter((entry) => entry.isFile() && (entry.name === PORTRAITS_FILE || isPortraitName(entry.name))).map((entry) => entry.name);
}

/** Deletes the files of the portraits removed (e.g. one a peer copied before the portraits.yaml that removes it). */
export async function deleteRemovedPortraits(eventDir: string): Promise<void> {
    const dir = portraitsDir(eventDir);
    const removed = await readRemoved(dir);
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.isFile() && removed.has(entry.name)) await fs.promises.rm(path.join(dir, entry.name), { force: true });
    }
}
