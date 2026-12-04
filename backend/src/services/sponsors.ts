import fs from 'fs';
import path from 'path';
import yaml from 'yaml';
import { getWorkDir } from '../utils/workDir.js';
import { createLogger, errorMessage } from '../utils/logger.js';
import { folderNameProblem, listCompetitions, SPONSORS_DIR } from './competitionService.js';

/**
 * The sponsor images: in a sponsors folder of the working directory (every competition), of a competition, or of an
 * event. The pages of an event show them all, each at its placement: in a band at the bottom, in a column on the left
 * or the right, or in the title bar on the left or the right of the title.
 *
 * Each folder may have a sponsors.yaml: the placement of its images (at the bottom when not set), the settings of a
 * zone (the size of its images: their height in a row, their width in a column; the speed and the direction of their
 * scrolling. For each setting, the folder of the event wins over the one of the competition, which wins over the one
 * of every competition), and the images removed from a page, so the sync removes them on the other computers too
 * instead of copying them back:
 *
 *   images:
 *     bank.png: right
 *   zones:
 *     right: { size: 160, speed: 20, direction: backward }
 *   removed:
 *     - old.png
 */

const log = createLogger('Sponsors');

export const SPONSORS_FILE = 'sponsors.yaml';

// Where a sponsors folder is: for every competition, for one competition, or for one event
export const SPONSOR_SCOPES = ['all', 'competition', 'event'] as const;
export type SponsorScope = (typeof SPONSOR_SCOPES)[number];

export const PLACEMENTS = ['bottom', 'left', 'right', 'top-left', 'top-right'] as const;
export type Placement = (typeof PLACEMENTS)[number];
const DEFAULT_PLACEMENT: Placement = 'bottom';

/**
 * The settings of a zone: the size of its images in pixels (their height in a row, their width in a column), and,
 * when they do not fit, the speed of their scrolling in pixels per second (0: they do not scroll) and its direction
 * (forward: from right to left in a row, from bottom to top in a column; backward: the other way).
 */
export interface ZoneSettings {
    size: number;
    speed: number;
    direction: ScrollDirection;
}
export const SCROLL_DIRECTIONS = ['forward', 'backward'] as const;
export type ScrollDirection = (typeof SCROLL_DIRECTIONS)[number];
export type ZonesSettings = Record<Placement, ZoneSettings>;
export const ZONE_SETTINGS = ['size', 'speed', 'direction'] as const;
export type ZoneSettingName = (typeof ZONE_SETTINGS)[number];

const DEFAULT_SIZES: Record<Placement, number> = { bottom: 64, left: 120, right: 120, 'top-left': 32, 'top-right': 32 };
// By default, a row scrolls from right to left, a column from top to bottom
const DEFAULT_DIRECTIONS: Record<Placement, ScrollDirection> = { bottom: 'forward', left: 'backward', right: 'backward', 'top-left': 'forward', 'top-right': 'forward' };
export const DEFAULT_ZONES = Object.fromEntries(
    PLACEMENTS.map((placement) => [placement, { size: DEFAULT_SIZES[placement], speed: 40, direction: DEFAULT_DIRECTIONS[placement] }])
) as ZonesSettings;
// The sizes allowed for each zone (the title bar stays a bar), and the speeds
export const SPONSOR_SIZE_LIMITS: Record<Placement, { min: number; max: number }> = {
    bottom: { min: 24, max: 240 },
    left: { min: 40, max: 400 },
    right: { min: 40, max: 400 },
    'top-left': { min: 16, max: 120 },
    'top-right': { min: 16, max: 120 },
};
export const SPONSOR_SPEED_LIMITS = { min: 0, max: 400 };

const isWhole = (value: unknown, { min, max }: { min: number; max: number }) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** Why a setting of a zone is not valid, or null. */
export function zoneSettingProblem(placement: Placement, name: string, value: unknown): string | null {
    if (name === 'size') {
        const limits = SPONSOR_SIZE_LIMITS[placement];
        return isWhole(value, limits) ? null : `The size of ${placement} is a whole number from ${limits.min} to ${limits.max}.`;
    }
    if (name === 'speed') {
        const limits = SPONSOR_SPEED_LIMITS;
        return isWhole(value, limits) ? null : `The speed of ${placement} is a whole number from ${limits.min} to ${limits.max}.`;
    }
    if (name === 'direction') {
        return (SCROLL_DIRECTIONS as readonly unknown[]).includes(value) ? null : `The direction of ${placement} is ${SCROLL_DIRECTIONS.join(' or ')}.`;
    }
    return `Unknown setting ${name} of ${placement}.`;
}

// The image files shown, by extension
export const SPONSOR_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.avif'];

// Upload size limit of an image
export const MAX_SPONSOR_BYTES = 5 * 1024 * 1024;

export interface SponsorImage {
    file: string;
    placement: Placement;
}

export interface Sponsor extends SponsorImage {
    scope: SponsorScope;
}

/** A sponsors folder: where it is, and its path. */
export interface SponsorFolder {
    scope: SponsorScope;
    competition: string;
    event: string;
    dir: string;
}

/** A change of a sponsors folder that cannot be made: the HTTP status and why. */
export class SponsorError extends Error {
    constructor(readonly status: 404 | 409 | 413 | 422, message: string) {
        super(message);
    }
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const isPlacement = (value: unknown): value is Placement => (PLACEMENTS as readonly unknown[]).includes(value);
export const isSponsorImageName = (name: string) => !name.startsWith('.') && SPONSOR_EXTENSIONS.includes(path.extname(name).toLowerCase());

/** The sponsors folder of the working directory, a competition or an event (the names are not checked). */
export function sponsorFolder(scope: SponsorScope, competition = '', event = ''): SponsorFolder {
    const parts = { all: [], competition: [competition], event: [competition, event] }[scope];
    return { scope, competition, event, dir: path.join(getWorkDir(), ...parts, SPONSORS_DIR) };
}

/**
 * The sponsors folder of an existing competition or event (the competition alone for the competition scope), or
 * null when it does not exist.
 */
export async function existingSponsorFolder(scope: string, competition = '', event = ''): Promise<SponsorFolder | null> {
    if (scope === 'all') return sponsorFolder('all');
    const found = (await listCompetitions()).find((summary) => summary.name === competition);
    if (!found) return null;
    if (scope === 'competition') return sponsorFolder('competition', competition);
    if (scope === 'event' && found.events.includes(event)) return sponsorFolder('event', competition, event);
    return null;
}

interface SponsorsSettings {
    images: Map<string, Placement>;
    zones: Map<Placement, Partial<ZoneSettings>>;
    removed: Set<string>;
}

/** The sponsors.yaml of a folder; empty when missing or unreadable (its images are then at the bottom). */
async function readSettings(dir: string): Promise<SponsorsSettings> {
    const settings: SponsorsSettings = { images: new Map(), zones: new Map(), removed: new Set() };
    let text: string;
    try {
        text = await fs.promises.readFile(path.join(dir, SPONSORS_FILE), 'utf8');
    } catch {
        return settings;
    }
    try {
        const parsed = yaml.parse(text) ?? {};
        for (const [file, placement] of Object.entries(parsed.images ?? {})) {
            if (isPlacement(placement)) settings.images.set(file, placement);
        }
        for (const [placement, zone] of Object.entries(parsed.zones ?? {})) {
            if (!isPlacement(placement) || !zone || typeof zone !== 'object') continue;
            const valid = Object.entries(zone).filter(([name, value]) => !zoneSettingProblem(placement, name, value));
            if (valid.length > 0) settings.zones.set(placement, Object.fromEntries(valid));
        }
        for (const file of Array.isArray(parsed.removed) ? parsed.removed : []) {
            if (typeof file === 'string') settings.removed.add(file);
        }
    } catch (error) {
        log.warn(`${path.join(dir, SPONSORS_FILE)} cannot be read: ${errorMessage(error)}`);
    }
    return settings;
}

async function writeSettings(dir: string, settings: SponsorsSettings): Promise<void> {
    const images = Object.fromEntries([...settings.images].sort(([a], [b]) => byName(a, b)));
    // Each zone and its settings in a fixed order
    const zones = Object.fromEntries(
        PLACEMENTS.filter((placement) => settings.zones.has(placement)).map((placement) => {
            const zone = settings.zones.get(placement) ?? {};
            return [placement, Object.fromEntries(ZONE_SETTINGS.filter((name) => zone[name] !== undefined).map((name) => [name, zone[name]]))];
        })
    );
    const removed = [...settings.removed].sort(byName);
    const header =
        '# Sponsor images of this folder: the placement of each one (bottom, left, right, top-left or top-right; bottom\n' +
        '# when not set), the settings of a zone (size of its images in pixels: their height in a row, their width in a\n' +
        '# column; speed of their scrolling in pixels per second, 0 for none; its direction, forward or backward; each\n' +
        '# one, when not set, the one of the wider folder), and the images removed, so the sync removes them on the\n' +
        '# other computers too\n';
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, SPONSORS_FILE), header + yaml.stringify({ images, ...(settings.zones.size > 0 ? { zones } : {}), removed }));
}

/** The image files of a sponsors folder (those removed left out), sorted by name. Empty when it does not exist. */
async function imageFiles(dir: string, removed: Set<string>): Promise<string[]> {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    return entries
        .filter((entry) => entry.isFile() && isSponsorImageName(entry.name) && !removed.has(entry.name))
        .map((entry) => entry.name)
        .sort(byName);
}

/** The images of a sponsors folder, sorted by name, with their placement. */
export async function listSponsorImages(dir: string): Promise<SponsorImage[]> {
    const { images, removed } = await readSettings(dir);
    return (await imageFiles(dir, removed)).map((file) => ({ file, placement: images.get(file) ?? DEFAULT_PLACEMENT }));
}

/** The settings of the zones set in a sponsors folder. */
export async function ownZoneSettings(dir: string): Promise<Partial<Record<Placement, Partial<ZoneSettings>>>> {
    return Object.fromEntries((await readSettings(dir)).zones);
}

/** The scopes wider than a scope: those whose settings it inherits. */
export const widerScopes = (scope: SponsorScope) => SPONSOR_SCOPES.slice(0, SPONSOR_SCOPES.indexOf(scope));

/**
 * The settings of the zones given by the folders of some scopes: the default ones, overridden setting by setting by
 * those of every competition's folder, then of the competition's, then of the event's.
 */
export async function zoneSettingsOf(scopes: readonly SponsorScope[], competition = '', event = ''): Promise<ZonesSettings> {
    const zones = Object.fromEntries(PLACEMENTS.map((placement) => [placement, { ...DEFAULT_ZONES[placement] }])) as ZonesSettings;
    for (const scope of scopes) {
        for (const [placement, zone] of Object.entries(await ownZoneSettings(sponsorFolder(scope, competition, event).dir))) {
            Object.assign(zones[placement as Placement], zone);
        }
    }
    return zones;
}

/** A change of the settings of zones: a value, or null for the one of the wider folder. */
export type ZoneChanges = Partial<Record<Placement, Partial<{ [name in ZoneSettingName]: ZoneSettings[name] | null }>>>;

/** Changes settings of zones of a sponsors folder (checked before). */
export async function setZoneSettings(dir: string, changes: ZoneChanges): Promise<void> {
    const settings = await readSettings(dir);
    for (const [placement, zoneChanges] of Object.entries(changes) as [Placement, Record<string, unknown>][]) {
        const zone: Record<string, unknown> = { ...settings.zones.get(placement) };
        for (const [name, value] of Object.entries(zoneChanges)) {
            if (value === null) delete zone[name];
            else zone[name] = value;
        }
        if (Object.keys(zone).length > 0) settings.zones.set(placement, zone as Partial<ZoneSettings>);
        else settings.zones.delete(placement);
    }
    await writeSettings(dir, settings);
}

/**
 * The sponsors of an event (in an existing event folder): every competition's, its competition's and its own, sorted
 * by name whatever their folder (of two images of the same name, the one of the wider folder first).
 */
export async function listSponsors(competition: string, event: string): Promise<Sponsor[]> {
    const lists = await Promise.all(
        SPONSOR_SCOPES.map(async (scope) =>
            (await listSponsorImages(sponsorFolder(scope, competition, event).dir)).map((image) => ({ scope, ...image }))
        )
    );
    return lists.flat().sort((a, b) => byName(a.file, b.file));
}

/** Path of an image of a sponsors folder, or null when it is not one of its images. */
export async function sponsorImagePath(dir: string, file: string): Promise<string | null> {
    // Only a file listed in the folder: no path, no other kind of file
    return (await listSponsorImages(dir)).some((image) => image.file === file) ? path.join(dir, file) : null;
}

/** Whether the bytes look like an image of the kind its extension says (so no other file is shown as one). */
function looksLikeImage(extension: string, content: Buffer): boolean {
    const starts = (...bytes: number[]) => bytes.every((byte, index) => content[index] === byte);
    const ascii = (offset: number, text: string) => content.subarray(offset, offset + text.length).toString('latin1') === text;
    switch (extension) {
        case '.png':
            return starts(0x89, 0x50, 0x4e, 0x47);
        case '.jpg':
        case '.jpeg':
            return starts(0xff, 0xd8, 0xff);
        case '.gif':
            return ascii(0, 'GIF8');
        case '.webp':
            return ascii(0, 'RIFF') && ascii(8, 'WEBP');
        case '.avif':
            return ascii(4, 'ftyp');
        case '.svg':
            return /<svg[\s>]/i.test(content.subarray(0, 4096).toString('utf8'));
        default:
            return false;
    }
}

/** Why a name cannot be the file of a sponsor image, or null when it can. */
function imageNameProblem(name: string): string | null {
    const problem = folderNameProblem(name, 'file');
    if (problem) return problem;
    if (same(name, SPONSORS_FILE) || !isSponsorImageName(name)) return `An image is a ${SPONSOR_EXTENSIONS.join(', ')} file.`;
    return null;
}

/**
 * Saves an image in a sponsors folder, a new one or one replacing an image of the same name, at the placement given
 * (else at the bottom, or at the placement of the one replaced). Returns whether it is new.
 */
export async function saveSponsorImage(dir: string, file: string, content: Buffer, placement?: Placement): Promise<{ created: boolean }> {
    const problem = imageNameProblem(file);
    if (problem) throw new SponsorError(422, problem);
    if (content.length === 0) throw new SponsorError(422, 'The file is empty.');
    if (content.length > MAX_SPONSOR_BYTES) throw new SponsorError(413, `The file is larger than ${MAX_SPONSOR_BYTES / 1024 / 1024} MB.`);
    if (!looksLikeImage(path.extname(file).toLowerCase(), content)) throw new SponsorError(422, `${file} is not a ${path.extname(file).slice(1)} image.`);

    const settings = await readSettings(dir);
    const existing = (await imageFiles(dir, settings.removed)).find((other) => same(other, file));
    // Another case of the same name: the new one replaces it
    if (existing && existing !== file) await forget(dir, settings, existing);
    settings.removed.delete(file);
    if (placement) settings.images.set(file, placement);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, file), content);
    await writeSettings(dir, settings);
    return { created: !existing };
}

/** Removes an image: its file, its placement, and records it as removed for the sync. */
async function forget(dir: string, settings: SponsorsSettings, file: string): Promise<void> {
    await fs.promises.rm(path.join(dir, file), { force: true });
    settings.images.delete(file);
    settings.removed.add(file);
}

async function requireImage(dir: string, file: string): Promise<SponsorsSettings> {
    const settings = await readSettings(dir);
    if (!(await imageFiles(dir, settings.removed)).includes(file)) throw new SponsorError(404, 'Unknown sponsor image.');
    return settings;
}

/** Changes the placement of an image. */
export async function placeSponsorImage(dir: string, file: string, placement: Placement): Promise<void> {
    const settings = await requireImage(dir, file);
    settings.images.set(file, placement);
    await writeSettings(dir, settings);
}

/** Renames an image (its extension kept when the new name has none), keeping its placement. Returns its new name. */
export async function renameSponsorImage(dir: string, file: string, name: string): Promise<string> {
    const settings = await requireImage(dir, file);
    const trimmed = name.trim();
    const target = isSponsorImageName(trimmed) ? trimmed : `${trimmed}${path.extname(file)}`;
    const problem = imageNameProblem(target);
    if (problem) throw new SponsorError(422, problem);
    if (target === file) return file;
    if ((await imageFiles(dir, settings.removed)).some((other) => other !== file && same(other, target))) {
        throw new SponsorError(409, `${target} exists already.`);
    }
    const placement = settings.images.get(file);
    // Through a temporary name: a change of case only is a rename on every system
    const temp = path.join(dir, `.${file}.rename.tmp`);
    await fs.promises.rename(path.join(dir, file), temp);
    await fs.promises.rename(temp, path.join(dir, target));
    settings.images.delete(file);
    settings.removed.add(file);
    settings.removed.delete(target);
    if (placement) settings.images.set(target, placement);
    await writeSettings(dir, settings);
    return target;
}

/** Deletes an image. */
export async function deleteSponsorImage(dir: string, file: string): Promise<void> {
    const settings = await requireImage(dir, file);
    await forget(dir, settings, file);
    await writeSettings(dir, settings);
}

/** Every sponsors folder that may exist: of the working directory, of each competition and of each event. */
export async function allSponsorFolders(): Promise<SponsorFolder[]> {
    const folders = [sponsorFolder('all')];
    for (const { name, events } of await listCompetitions()) {
        folders.push(sponsorFolder('competition', name));
        for (const event of events) folders.push(sponsorFolder('event', name, event));
    }
    return folders;
}

/**
 * Deletes the files of the images removed (e.g. an image a peer copied before the sponsors.yaml that removes it).
 * Returns whether a file was deleted.
 */
export async function deleteRemovedSponsorImages(dir: string): Promise<boolean> {
    const { removed } = await readSettings(dir);
    let deleted = false;
    // The names as they are on disk: on a system that ignores case, an image renamed to another case only is not the
    // file removed
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (!entry.isFile() || !removed.has(entry.name)) continue;
        await fs.promises.rm(path.join(dir, entry.name), { force: true });
        deleted = true;
    }
    return deleted;
}

/** The files of a sponsors folder that are synced: its sponsors.yaml and its images (not those removed). */
export async function syncedSponsorFiles(dir: string): Promise<string[]> {
    const { removed } = await readSettings(dir);
    const files = await imageFiles(dir, removed);
    return fs.existsSync(path.join(dir, SPONSORS_FILE)) ? [SPONSORS_FILE, ...files] : files;
}
