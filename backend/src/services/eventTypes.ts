import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import yaml from 'yaml';
import { errorMessage } from '../utils/logger.js';
import { workDirPath } from '../utils/workDir.js';
import { normalizeEventSettings, parseEventSettings, validateEventSettings, type EventSettings } from './competitionService.js';

/**
 * The event types: named settings, ready to give an event (when it is created, or from its settings page,
 * as a copy: a type changed later does not change the events that took it). A type holds every setting of an
 * event but its period and access (start, end, access), which belong to each competition, its display name, and for
 * finals, the participants set aside. The event that gives the finalists is the one of that name in the competition.
 *
 * They are kept in event-types.yaml at the root of the working directory (not synced, like config.yaml):
 *   types:
 *     - name: Long jump
 *       measure: distance
 *       attempts: 12
 *       ...
 *
 * The rules of a type (see rules.ts), which an event gets a copy of with its settings, are in a folder of its own, in
 * .event-types: hidden, so it is not taken for a competition.
 */

export const TYPES_FILE = 'event-types.yaml';
const TYPES_DIR = '.event-types';

/** The settings of a type: those of an event but its period, access and display name. */
export type EventTypeSettings = Omit<EventSettings, 'start' | 'end' | 'access' | 'displayName' | 'finalsExcluded'>;

export interface EventType {
    name: string;
    settings: EventTypeSettings;
}

// Settings a type does not keep
const COMPETITION_SETTINGS = ['start', 'end', 'access', 'locked', 'displayName', 'finalsExcluded'];

const MAX_NAME_LENGTH = 64;

const typeSettings = (settings: EventSettings): EventTypeSettings => {
    const { start: _start, end: _end, access: _access, displayName: _displayName, finalsExcluded: _finalsExcluded, ...rest } = settings;
    return rest;
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A type that cannot be saved or removed: the HTTP status and why. */
export class EventTypeError extends Error {
    constructor(readonly status: 404 | 409 | 422, message: string) {
        super(message);
    }
}

/**
 * Reads the types, in the order of the file. A missing file: none. A wrong setting is ignored (its default is used), a
 * type without name or with the name of an earlier one is left out; both are listed in `problems`. `readable` is false
 * when the file cannot be read as a list of types: it is then not written over.
 */
export async function loadEventTypes(): Promise<{ types: EventType[]; problems: string[]; readable: boolean }> {
    let parsed: any;
    try {
        parsed = yaml.parse(await fs.promises.readFile(workDirPath(TYPES_FILE), 'utf8'));
    } catch (error: any) {
        if (error.code === 'ENOENT') return { types: [], problems: [], readable: true };
        return { types: [], problems: [`${TYPES_FILE}: cannot be read (${errorMessage(error)})`], readable: false };
    }
    const list = parsed?.types ?? null;
    if (parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed) || !(list === null || Array.isArray(list)))) {
        return { types: [], problems: [`${TYPES_FILE}: the types must be written as a list under "types:"`], readable: false };
    }
    const types: EventType[] = [];
    const problems: string[] = [];
    for (const [index, entry] of (list ?? []).entries()) {
        const name = typeof entry?.name === 'string' ? entry.name.trim() : typeof entry?.name === 'number' ? String(entry.name) : '';
        if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !name) {
            problems.push(`${TYPES_FILE}: type ${index + 1} has no name and is ignored`);
            continue;
        }
        if (types.some((other) => same(other.name, name))) {
            problems.push(`${TYPES_FILE}: type "${name}" is written twice, the second one is ignored`);
            continue;
        }
        const { name: _name, ...written } = entry;
        for (const key of COMPETITION_SETTINGS) delete written[key];
        const { settings, problems: settingProblems } = parseEventSettings(written, `${TYPES_FILE}, ${name}`);
        types.push({ name, settings: typeSettings(settings) });
        problems.push(...settingProblems);
    }
    return { types, problems, readable: true };
}

/** A type by its name (case ignored), or null. */
export async function findEventType(name: string): Promise<EventType | null> {
    return (await loadEventTypes()).types.find((type) => same(type.name, name)) ?? null;
}

/** The folder of the rules of a type: its name in plain letters, to recognise it, and a hash of it, for it to be its own. */
function typeDir(name: string): string {
    const plain = name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    const hash = createHash('sha256').update(name.toLowerCase()).digest('hex').slice(0, 10);
    return workDirPath(path.join(TYPES_DIR, plain ? `${plain}-${hash}` : hash));
}

/** The folder of the rules of a type (case ignored), made when they are to be `written`; null when there is no such type. */
export async function eventTypeRulesDir(name: string, written = false): Promise<string | null> {
    const type = await findEventType(name);
    if (!type) return null;
    const dir = typeDir(type.name);
    if (written) await fs.promises.mkdir(dir, { recursive: true });
    return dir;
}

/** Why a name cannot be the name of a type, or null when it can. */
function nameProblem(name: unknown): string | null {
    if (typeof name !== 'string' || name.trim() === '') return 'The name is missing.';
    if (name.trim().length > MAX_NAME_LENGTH) return `The name is too long (${MAX_NAME_LENGTH} characters at most).`;
    if (/[\u0000-\u001f]/.test(name)) return 'The name cannot contain a line break nor a tab.';
    return null;
}

// Changes of the file one after the other, so none is lost
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(change: () => Promise<T>): Promise<T> {
    const next = queue.then(change, change);
    queue = next.catch(() => {});
    return next;
}

async function writeTypes(types: EventType[]): Promise<void> {
    const lines = [
        '# Event types: settings to give an event, when it is created or from its settings page (a copy: a',
        '# type changed later does not change the events that took it). Each has a name and the settings of a',
        '# event config.yaml (see backend/README.md), but its period and access. Saved from the Event types',
        '# page (saving there does not keep comments).',
        yaml.stringify({ types: types.map(({ name, settings }) => ({ name, ...settings })) }, { lineWidth: 0 }).trimEnd(),
    ];
    const file = workDirPath(TYPES_FILE);
    const temporary = `${file}.${process.pid}.tmp`;
    await fs.promises.writeFile(temporary, `${lines.join('\n')}\n`, 'utf8');
    await fs.promises.rename(temporary, file);
}

/**
 * Saves a type: a new one when `previous` is null, or else the type of that name, renamed when the name changes. The
 * name is trimmed, and must not be the one of another type (case ignored). The settings are checked as those of an
 * event; its period and access are left out. Throws an EventTypeError when it cannot be saved.
 */
export function saveEventType(previous: string | null, name: unknown, settings: unknown): Promise<EventType> {
    return enqueue(async () => {
        const problem = nameProblem(name);
        if (problem) throw new EventTypeError(422, problem);
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new EventTypeError(422, 'settings are missing');
        const kept = Object.fromEntries(Object.entries(settings).filter(([key]) => !COMPETITION_SETTINGS.includes(key)));
        const problems = validateEventSettings(kept);
        if (problems.length > 0) throw new EventTypeError(422, problems.join('; '));

        const { types, readable } = await loadEventTypes();
        if (!readable) throw new EventTypeError(409, `${TYPES_FILE} cannot be read: correct or remove it first.`);
        const index = previous === null ? -1 : types.findIndex((type) => same(type.name, previous));
        if (previous !== null && index < 0) throw new EventTypeError(404, 'Unknown event type.');
        const trimmed = (name as string).trim();
        const taken = types.find((type, other) => other !== index && same(type.name, trimmed));
        if (taken) throw new EventTypeError(409, `The event type ${taken.name} already exists.`);

        const type = { name: trimmed, settings: typeSettings(normalizeEventSettings(kept)) };
        if (index < 0) types.push(type);
        else types[index] = type;
        await writeTypes(types);
        // Renamed: its rules follow it
        const [from, to] = [typeDir(previous ?? trimmed), typeDir(trimmed)];
        if (from !== to && fs.existsSync(from)) {
            await fs.promises.rm(to, { recursive: true, force: true });
            await fs.promises.rename(from, to);
        }
        return type;
    });
}

/** Removes the type of a name (case ignored), with its rules. Throws an EventTypeError when there is none. */
export function deleteEventType(name: string): Promise<void> {
    return enqueue(async () => {
        const { types, readable } = await loadEventTypes();
        if (!readable) throw new EventTypeError(409, `${TYPES_FILE} cannot be read: correct or remove it first.`);
        const index = types.findIndex((type) => same(type.name, name));
        if (index < 0) throw new EventTypeError(404, 'Unknown event type.');
        const [{ name: removed }] = types.splice(index, 1);
        await writeTypes(types);
        await fs.promises.rm(typeDir(removed), { recursive: true, force: true });
    });
}
