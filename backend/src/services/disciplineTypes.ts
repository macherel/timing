import fs from 'fs';
import yaml from 'yaml';
import { errorMessage } from '../utils/logger.js';
import { workDirPath } from '../utils/workDir.js';
import { normalizeDisciplineSettings, parseDisciplineSettings, validateDisciplineSettings, type DisciplineSettings } from './eventService.js';

/**
 * The types of discipline: named settings, ready to give a discipline (when it is created, or from its settings page,
 * as a copy: a type changed later does not change the disciplines that took it). A type holds every setting of a
 * discipline but its period and access (start, end, access), which belong to each event.
 *
 * They are kept in discipline-types.yaml at the root of the working directory (not synced, like config.yaml):
 *   types:
 *     - name: Long jump
 *       measure: distance
 *       attempts: 12
 *       ...
 */

export const TYPES_FILE = 'discipline-types.yaml';

/** The settings of a type: those of a discipline but its period and access. */
export type DisciplineTypeSettings = Omit<DisciplineSettings, 'start' | 'end' | 'access'>;

export interface DisciplineType {
    name: string;
    settings: DisciplineTypeSettings;
}

// Settings a type does not keep
const EVENT_SETTINGS = ['start', 'end', 'access', 'locked'];

const MAX_NAME_LENGTH = 64;

const typeSettings = (settings: DisciplineSettings): DisciplineTypeSettings => {
    const { start: _start, end: _end, access: _access, ...rest } = settings;
    return rest;
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A type that cannot be saved or removed: the HTTP status and why. */
export class DisciplineTypeError extends Error {
    constructor(readonly status: 404 | 409 | 422, message: string) {
        super(message);
    }
}

/**
 * Reads the types, in the order of the file. A missing file: none. A wrong setting is ignored (its default is used), a
 * type without name or with the name of an earlier one is left out; both are listed in `problems`. `readable` is false
 * when the file cannot be read as a list of types: it is then not written over.
 */
export async function loadDisciplineTypes(): Promise<{ types: DisciplineType[]; problems: string[]; readable: boolean }> {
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
    const types: DisciplineType[] = [];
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
        for (const key of EVENT_SETTINGS) delete written[key];
        const { settings, problems: settingProblems } = parseDisciplineSettings(written, `${TYPES_FILE}, ${name}`);
        types.push({ name, settings: typeSettings(settings) });
        problems.push(...settingProblems);
    }
    return { types, problems, readable: true };
}

/** A type by its name (case ignored), or null. */
export async function findDisciplineType(name: string): Promise<DisciplineType | null> {
    return (await loadDisciplineTypes()).types.find((type) => same(type.name, name)) ?? null;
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

async function writeTypes(types: DisciplineType[]): Promise<void> {
    const lines = [
        '# Types of discipline: settings to give a discipline, when it is created or from its settings page (a copy: a',
        '# type changed later does not change the disciplines that took it). Each has a name and the settings of a',
        '# discipline config.yaml (see backend/README.md), but its period and access. Saved from the Types of discipline',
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
 * name is trimmed, and must not be the one of another type (case ignored). The settings are checked as those of a
 * discipline; its period and access are left out. Throws a DisciplineTypeError when it cannot be saved.
 */
export function saveDisciplineType(previous: string | null, name: unknown, settings: unknown): Promise<DisciplineType> {
    return enqueue(async () => {
        const problem = nameProblem(name);
        if (problem) throw new DisciplineTypeError(422, problem);
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new DisciplineTypeError(422, 'settings are missing');
        const kept = Object.fromEntries(Object.entries(settings).filter(([key]) => !EVENT_SETTINGS.includes(key)));
        const problems = validateDisciplineSettings(kept);
        if (problems.length > 0) throw new DisciplineTypeError(422, problems.join('; '));

        const { types, readable } = await loadDisciplineTypes();
        if (!readable) throw new DisciplineTypeError(409, `${TYPES_FILE} cannot be read: correct or remove it first.`);
        const index = previous === null ? -1 : types.findIndex((type) => same(type.name, previous));
        if (previous !== null && index < 0) throw new DisciplineTypeError(404, 'Unknown type of discipline.');
        const trimmed = (name as string).trim();
        const taken = types.find((type, other) => other !== index && same(type.name, trimmed));
        if (taken) throw new DisciplineTypeError(409, `The type of discipline ${taken.name} already exists.`);

        const type = { name: trimmed, settings: typeSettings(normalizeDisciplineSettings(kept)) };
        if (index < 0) types.push(type);
        else types[index] = type;
        await writeTypes(types);
        return type;
    });
}

/** Removes the type of a name (case ignored). Throws a DisciplineTypeError when there is none. */
export function deleteDisciplineType(name: string): Promise<void> {
    return enqueue(async () => {
        const { types, readable } = await loadDisciplineTypes();
        if (!readable) throw new DisciplineTypeError(409, `${TYPES_FILE} cannot be read: correct or remove it first.`);
        const index = types.findIndex((type) => same(type.name, name));
        if (index < 0) throw new DisciplineTypeError(404, 'Unknown type of discipline.');
        types.splice(index, 1);
        await writeTypes(types);
    });
}
