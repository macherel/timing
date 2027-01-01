import fs from 'fs';
import path from 'path';
import type { CompetitionSummary, UdaFormat } from '../../shared/api.js';
import { DEFAULT_SETTINGS, type EventSettings } from '../../shared/eventSettings.js';
import { HttpError } from '../../utils/httpError.js';
import { createLogger } from '../../utils/logger.js';
import { getWorkDir } from '../../utils/workDir.js';
import { isCompetitionLocked, isCompetitionPublished } from './competitionState.js';
import { loadEventSettings, saveEventSettings, SETTINGS_FILE } from './eventSettings.js';
import { isSponsorsDir } from './files.js';
import { errorCode } from '../../utils/unknown.js';

/** The folders of the working directory: the competitions, and in each one its events. */

const log = createLogger('Competitions');

export const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Visible subdirectory names of a directory, sorted: the competitions of the working directory, or the events of a
 * competition (their sponsors folder left out). Empty when it does not exist.
 */
export async function subdirectories(dir: string): Promise<string[]> {
    let entries: fs.Dirent[];
    try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (error) {
        if (errorCode(error) === 'ENOENT') return [];
        throw error;
    }
    return entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !isSponsorsDir(entry.name))
        .map((entry) => entry.name)
        .sort(byName);
}

/** Every competition of the working directory, with its events. */
export async function listCompetitions(): Promise<CompetitionSummary[]> {
    const competitions = await subdirectories(getWorkDir());
    return Promise.all(
        competitions.map(async (name) => {
            const dir = path.join(getWorkDir(), name);
            const published = await isCompetitionPublished(dir).catch(() => false);
            return {
                name,
                events: await subdirectories(dir),
                ...((await isCompetitionLocked(dir)) ? { locked: true as const } : {}),
                ...(published ? { published: true as const } : {}),
            };
        })
    );
}

// Names that Windows refuses for a file or folder, with or without an extension
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
// Competition names that would clash with the URLs of the app (/<competition>/<event>/race)
const RESERVED_COMPETITIONS = ['api'];
const MAX_NAME_LENGTH = 64;

/**
 * Why a name cannot be the folder of a competition or event, or a file of an event, or null when it can. The rules
 * are those of every system the app runs on (Windows is the strictest), so what is synced to another computer can be
 * created there too.
 */
export function folderNameProblem(name: string, kind: 'competition' | 'event' | 'file'): string | null {
    if (name === '') return 'The name is missing.';
    if (name.length > MAX_NAME_LENGTH) return `The name is too long (${MAX_NAME_LENGTH} characters at most).`;
    if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return 'The name cannot contain / \\ : * ? " < > |.';
    if (name.startsWith('.') || name.endsWith('.')) return 'The name cannot start or end with a dot.';
    if (WINDOWS_RESERVED.test(name)) return `${name} is a name reserved by Windows.`;
    if (kind === 'competition' && RESERVED_COMPETITIONS.includes(name.toLowerCase())) return `${name} is a name reserved by the app.`;
    if (kind !== 'file' && isSponsorsDir(name)) return `${name} is the folder of the sponsor images.`;
    return null;
}

/** Creates a folder in a parent folder, after checking its name and that no folder has it (case ignored). */
export async function createFolder(parent: string, name: string, kind: 'competition' | 'event'): Promise<string> {
    const problem = folderNameProblem(name, kind);
    if (problem) throw new HttpError(422, problem);
    // Case is ignored: Windows and macOS see CFM26 and cfm26 as the same folder
    const existing = (await subdirectories(parent)).find((other) => other.toLowerCase() === name.toLowerCase());
    if (existing) throw new HttpError(409, `The ${kind} ${existing} already exists.`);
    const dir = path.join(parent, name);
    await fs.promises.mkdir(dir, { recursive: true });
    return dir;
}

/** Creates the folder of a competition (the name is trimmed). Throws an HttpError when it cannot be created. */
export async function createCompetition(name: string): Promise<string> {
    const competition = name.trim();
    await createFolder(getWorkDir(), competition, 'competition');
    log.info(`Competition ${competition} created.`);
    return competition;
}

const UDA_SETTINGS = ['udaHeader', 'udaColumns', 'udaSeparator', 'udaSort'] as const;

/**
 * The UDA export settings of every event of every competition that has a config.yaml, the last saved first, e.g. to copy
 * the format of one to another.
 */
export async function listUdaFormats(): Promise<UdaFormat[]> {
    const formats: (UdaFormat & { time: number })[] = [];
    for (const competition of await subdirectories(getWorkDir())) {
        for (const event of await subdirectories(path.join(getWorkDir(), competition))) {
            const dir = path.join(getWorkDir(), competition, event);
            let time: number;
            try {
                time = (await fs.promises.stat(path.join(dir, SETTINGS_FILE))).mtimeMs;
            } catch {
                continue;
            }
            const { settings } = await loadEventSettings(dir);
            const format = Object.fromEntries(UDA_SETTINGS.map((key) => [key, settings[key]])) as Pick<EventSettings, (typeof UDA_SETTINGS)[number]>;
            formats.push({ competition, event, measure: settings.measure, ...format, updated: new Date(time).toISOString(), time });
        }
    }
    return formats.sort((a, b) => b.time - a.time).map(({ time: _time, ...format }) => format);
}

/**
 * Creates the folder of an event in a competition (the name is trimmed), with its settings file: the sync copies files
 * only, so the event appears on the synced computers too. Its settings are those of an event type when one
 * is given (the period and access are the default ones), or else the default ones with the UDA export format of the
 * last event saved that measures a time, as it does. Throws an HttpError when it cannot be created.
 */
export async function createEvent(competition: string, name: string, type?: Partial<EventSettings>): Promise<string> {
    if (!(await subdirectories(getWorkDir())).includes(competition)) throw new HttpError(404, 'Unknown competition.');
    const event = name.trim();
    const last = type ? undefined : (await listUdaFormats()).find((format) => format.measure === DEFAULT_SETTINGS.measure);
    const dir = await createFolder(path.join(getWorkDir(), competition), event, 'event');
    const format = last ? Object.fromEntries(UDA_SETTINGS.map((key) => [key, last[key]])) : {};
    // An event does not give the finalists of its own finals, e.g. one named as the source of its type
    const own = type?.finalsSource === event ? { finalsSource: null } : {};
    await saveEventSettings(dir, { ...DEFAULT_SETTINGS, ...format, ...type, ...own, start: null, end: null, access: DEFAULT_SETTINGS.access });
    log.info(`Event ${competition}/${event} created.`);
    return event;
}

/**
 * Folder of an event, or null when the competition or event does not exist. The names are checked against the
 * directory listing, so a request cannot reach files outside the working directory.
 */
/** The folder of a competition, or null when it does not exist. */
export async function competitionDir(competition: string): Promise<string | null> {
    return (await subdirectories(getWorkDir())).includes(competition) ? path.join(getWorkDir(), competition) : null;
}

export async function eventDir(competition: string, event: string): Promise<string | null> {
    if (!(await subdirectories(getWorkDir())).includes(competition)) return null;
    if (!(await subdirectories(path.join(getWorkDir(), competition))).includes(event)) return null;
    return path.join(getWorkDir(), competition, event);
}
