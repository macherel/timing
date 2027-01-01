import fs from 'fs';
import path from 'path';
import yaml from 'yaml';
import type { CompetitionSummary, ParticipantsResponse, UdaFormat } from '../shared/api.js';
import { DEFAULT_SETTINGS, type EventSettings } from '../shared/eventSettings.js';
import type { Participant } from '../shared/messages.js';
import { createLogger, errorMessage } from '../utils/logger.js';
import { getWorkDir } from '../utils/workDir.js';
import { closedReason, loadEventSettings, saveEventSettings, SETTINGS_FILE } from './eventSettings.js';

/**
 * Competitions, events and participants, read from the working directory:
 *
 *   <work dir>/<competition>/<event>/<any name>.csv
 *
 * Each CSV file lists participants (comma, semicolon or tab separated). With a header row, columns are found by their
 * name (see HEADER_ALIASES), e.g. the competitors export of the UDA (Unicycling Data Application):
 *   ID,LastName,FirstName,Country,Gender,Age Group
 * Without a recognised header, the columns are "bib;name" (extra columns ignored). An event can have several
 * files, e.g. one per category: they are merged. Files are read on every request, so edits are picked up without
 * restarting.
 * <competition>-<event>-results.csv in an event folder holds the timed runs, and <competition>-<event>-uda-results.csv
 * their export for the UDA (see runService.ts): they are not participant files, nor is any file in the UDA results
 * format, whatever its name (e.g. a results file downloaded from the UDA).
 * config.yaml, optional, holds the event settings (see EventSettings).
 */

const log = createLogger('Competitions');

/** Name of the timed runs file of an event: <competition>-<event>-results.csv */
export function resultsFileName(competition: string, event: string): string {
    return `${competition}-${event}-results.csv`;
}

/** Name of the participant file the app gives an event (its first one): <competition>-<event>-competitors.csv */
export function competitorsFileName(competition: string, event: string): string {
    return `${competition}-${event}-competitors.csv`;
}

/** A file name prefixed by <competition>-<event>-, as the files the app writes, unless it is already (case ignored). */
export function withEventPrefix(competition: string, event: string, name: string): string {
    const prefix = `${competition}-${event}-`;
    return name.toLowerCase().startsWith(prefix.toLowerCase()) ? name : `${prefix}${name}`;
}

/** Name of the UDA export of an event: <competition>-<event>-uda-results.csv */
export function udaResultsFileName(competition: string, event: string): string {
    return `${competition}-${event}-uda-results.csv`;
}

/** Path of the timed runs file in an event folder (<work dir>/<competition>/<event>). */
export function resultsFile(dir: string): string {
    return path.join(dir, resultsFileName(path.basename(path.dirname(dir)), path.basename(dir)));
}

/** Path of the UDA export in an event folder (<work dir>/<competition>/<event>). */
export function udaResultsFile(dir: string): string {
    return path.join(dir, udaResultsFileName(path.basename(path.dirname(dir)), path.basename(dir)));
}

// When the results of an event were last reset (its participants changed): runs started before are dropped. Synced
// like config.yaml, so every computer drops them, and none sends them back
export const RESULTS_RESET_FILE = 'results-reset.yaml';

// The finalists of an event that is finals, written with its first run (see finals.ts). Synced like config.yaml
export const FINALS_FILE = 'finals.yaml';

// Subfolder of an event holding its results saved before a reset (synced, not listed)
export const BACKUP_DIR = 'backup';

// Folder of the sponsor images: in the working directory, a competition or an event (not a competition nor an event)
export const SPONSORS_DIR = 'sponsors';
const isSponsorsDir = (name: string) => name.toLowerCase() === SPONSORS_DIR;

/** Name of a file in a backup folder: suffixed by the name of the backup (its date), e.g. men-2026-11-05_08-03-09.csv. */
export function backupFileName(name: string, backup: string): string {
    const extension = path.extname(name);
    return `${path.basename(name, extension)}-${backup}${extension}`;
}

/** When the results of an event folder were last reset, or null when never (or the file cannot be read). */
export async function resultsResetAt(dir: string): Promise<Temporal.Instant | null> {
    let parsed: any;
    try {
        parsed = yaml.parse(await fs.promises.readFile(path.join(dir, RESULTS_RESET_FILE), 'utf8'));
    } catch (error: any) {
        if (error.code !== 'ENOENT') log.error(`${path.join(dir, RESULTS_RESET_FILE)} cannot be read: ${errorMessage(error)}`);
        return null;
    }
    try {
        return Temporal.Instant.from(String(parsed?.at));
    } catch {
        log.error(`${path.join(dir, RESULTS_RESET_FILE)}: "at" must be an ISO 8601 instant, the reset is ignored.`);
        return null;
    }
}

/** Records a reset of the results of an event folder, unless a later one is recorded already. */
export async function writeResultsReset(dir: string, at: Temporal.Instant): Promise<void> {
    const current = await resultsResetAt(dir);
    if (current && Temporal.Instant.compare(current, at) >= 0) return;
    const file = path.join(dir, RESULTS_RESET_FILE);
    const temporary = `${file}.${process.pid}.tmp`;
    await fs.promises.writeFile(temporary, `# Runs started before are dropped (written when the participants changed)\nat: ${at.toString()}\n`);
    await fs.promises.rename(temporary, file);
}

/** Whether a file of an event folder is written by the app (its results or their UDA export), case ignored. */
export function isResultsFileName(competition: string, event: string, name: string): boolean {
    return [resultsFileName(competition, event), udaResultsFileName(competition, event)].some((fileName) => fileName.toLowerCase() === name.toLowerCase());
}

// In the folder of a competition: whether it is locked, and whether it is published on the public mirror. Synced, so
// unlocking writes it too rather than deleting it
export const COMPETITION_FILE = 'competition.yaml';

interface CompetitionState {
    locked: boolean;
    published: boolean;
}

async function readCompetitionState(dir: string): Promise<CompetitionState> {
    try {
        const parsed = yaml.parse(await fs.promises.readFile(path.join(dir, COMPETITION_FILE), 'utf8'));
        return { locked: parsed?.locked === true, published: parsed?.published === true };
    } catch (error: any) {
        if (error.code === 'ENOENT') return { locked: false, published: false };
        throw error;
    }
}

/** Whether a whole competition is locked, given its folder: none of its events can be changed, whatever their settings. */
export async function isCompetitionLocked(dir: string): Promise<boolean> {
    try {
        return (await readCompetitionState(dir)).locked;
    } catch (error) {
        log.warn(`${path.join(dir, COMPETITION_FILE)} cannot be read, the competition is not locked: ${errorMessage(error)}`);
        return false;
    }
}

/** Whether a competition is published on the public mirror, given its folder. Fails when its file cannot be read. */
export const isCompetitionPublished = async (dir: string): Promise<boolean> => (await readCompetitionState(dir)).published;

/**
 * Locks or unlocks a whole competition, publishes it on the public mirror or withdraws it, given its folder. The settings
 * of its events are kept as they are.
 */
export async function saveCompetitionState(dir: string, changes: Partial<CompetitionState>): Promise<void> {
    const file = path.join(dir, COMPETITION_FILE);
    const temporary = `${file}.${process.pid}.tmp`;
    const { locked, published } = { ...(await readCompetitionState(dir).catch(() => ({ locked: false, published: false }))), ...changes };
    const content = [
        '# Written by the app. locked: whether every event of the competition is locked, whatever its own settings;',
        '# published: whether its live and results pages are shown on the public mirror',
        `locked: ${locked}`,
        `published: ${published}`,
    ];
    await fs.promises.writeFile(temporary, `${content.join('\n')}\n`);
    await fs.promises.rename(temporary, file);
}

/** Why an event cannot be changed now, given its folder: its competition is locked, or closedReason; null when it can. */
export const eventClosedReason = async (dir: string, settings: EventSettings): Promise<string | null> =>
    (await isCompetitionLocked(path.dirname(dir))) ? 'its competition is locked' : closedReason(settings);

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Visible subdirectory names of a directory, sorted: the competitions of the working directory, or the events of a
 * competition (their sponsors folder left out). Empty when it does not exist.
 */
async function subdirectories(dir: string): Promise<string[]> {
    let entries: fs.Dirent[];
    try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (error: any) {
        if (error.code === 'ENOENT') return [];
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

/** A competition or event that cannot be created: the HTTP status and why. */
export class CreateError extends Error {
    constructor(readonly status: 404 | 409 | 422, message: string) {
        super(message);
    }
}

/** Creates a folder in a parent folder, after checking its name and that no folder has it (case ignored). */
async function createFolder(parent: string, name: string, kind: 'competition' | 'event'): Promise<string> {
    const problem = folderNameProblem(name, kind);
    if (problem) throw new CreateError(422, problem);
    // Case is ignored: Windows and macOS see CFM26 and cfm26 as the same folder
    const existing = (await subdirectories(parent)).find((other) => other.toLowerCase() === name.toLowerCase());
    if (existing) throw new CreateError(409, `The ${kind} ${existing} already exists.`);
    const dir = path.join(parent, name);
    await fs.promises.mkdir(dir, { recursive: true });
    return dir;
}

/** Creates the folder of a competition (the name is trimmed). Throws a CreateError when it cannot be created. */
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
 * last event saved that measures a time, as it does. Throws a CreateError when it cannot be created.
 */
export async function createEvent(competition: string, name: string, type?: Partial<EventSettings>): Promise<string> {
    if (!(await subdirectories(getWorkDir())).includes(competition)) throw new CreateError(404, 'Unknown competition.');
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

/**
 * Participants of an event, from all its CSV files, sorted by bib. Null when the event does not exist.
 */
export async function loadParticipants(competition: string, event: string): Promise<ParticipantsResponse | null> {
    const dir = await eventDir(competition, event);
    return dir ? readParticipants(dir) : null;
}

/** Participants from the CSV files of an event folder, sorted by bib (see loadParticipants). */
export async function readParticipants(dir: string): Promise<ParticipantsResponse> {
    const { settings, problems } = await loadEventSettings(dir);
    const read = await readParticipantFiles(dir);
    const participants = read.entries.map(({ bib, name, category }) => ({ bib, name, category }));
    return { participants, settings, problems: [...problems, ...read.problems] };
}

/** A participant as the UDA export sees it: also its first and last names, and every cell of its row by column name. */
export interface ExportParticipant extends Participant {
    firstName: string; // Empty when its file has a single name column
    lastName: string;
    columns: Record<string, string>; // By the name in the header row of its file (none without header)
}

/** Participants of an event folder for the UDA export, sorted by bib, with the settings of the event. */
export async function readExportParticipants(dir: string): Promise<{ participants: ExportParticipant[]; settings: EventSettings }> {
    const { settings } = await loadEventSettings(dir);
    const read = await readParticipantFiles(dir);
    const files = new Map(read.files.map((file) => [file.name, file]));
    const participants = read.entries.map(({ bib, name, category, file: fileName, row: index }) => {
        const file = files.get(fileName)!;
        const row = file.rows[index].map((cell) => cell.trim());
        const cell = (column: number | null) => (column === null ? '' : (row[column] ?? ''));
        const header = file.header ? file.rows[0].map((cell) => cell.trim()) : [];
        const columns = Object.fromEntries(header.flatMap((title, column) => (title === '' ? [] : [[title, row[column] ?? '']])));
        return { bib, name, category, firstName: titleCase(cell(file.columns.firstName)), lastName: titleCase(cell(file.columns.lastName)), columns };
    });
    return { participants, settings };
}

/** A participant CSV file of an event folder, as read (see readParticipantFiles). */
export interface ParticipantFile {
    name: string;
    // The text was valid UTF-8 (else Windows-1252), and started with a BOM
    utf8: boolean;
    bom: boolean;
    text: string;
    rows: string[][];
    columns: ParticipantColumns;
    // The columns were found by their name in the first row; else they are bib;name
    recognized: boolean;
    // The first row is a header: its bib is not a number
    header: boolean;
}

/** A participant, with the file and the row (index in its rows) it comes from. */
export interface ParticipantEntry extends Participant {
    file: string;
    row: number;
}

/**
 * The participant files of an event folder by name (UDA results files left out), with the participants they
 * list sorted by bib, and the rows skipped and why. A bib is the participant of its first valid row.
 */
export async function readParticipantFiles(dir: string): Promise<{ files: ParticipantFile[]; entries: ParticipantEntry[]; problems: string[] }> {
    const names = (await fs.promises.readdir(dir, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && path.extname(entry.name).toLowerCase() === '.csv')
        .filter((entry) => !isResultsFileName(path.basename(path.dirname(dir)), path.basename(dir), entry.name))
        .map((entry) => entry.name)
        .sort(byName);

    const files: ParticipantFile[] = [];
    const entries: ParticipantEntry[] = [];
    const problems: string[] = [];
    const fileOfBib = new Map<string, string>();

    for (const fileName of names) {
        let file: ParticipantFile;
        try {
            const buffer = await fs.promises.readFile(path.join(dir, fileName));
            const { text, utf8 } = decode(buffer);
            const rows = parseCsv(text);
            const { columns, recognized } = participantColumns(rows[0] ?? []);
            const bom = buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
            file = { name: fileName, utf8, bom, text, rows, columns, recognized, header: false };
        } catch (error) {
            problems.push(`${fileName}: cannot be read (${errorMessage(error)})`);
            continue;
        }

        if (isUdaResults(file.rows)) continue;
        files.push(file);
        file.rows.forEach((row, index) => {
            const { bib, name, category } = participantCells(row, file.columns);
            const where = `${fileName}, line ${index + 1}`;
            if (bib === '' && name === '') return;
            // Header row: first line whose bib is not a number
            if (index === 0 && !/^\d+$/.test(bib)) {
                file.header = true;
                return;
            }

            if (!/^\d+$/.test(bib)) {
                problems.push(`${where}: bib "${bib}" is not a number`);
            } else if (name === '') {
                problems.push(`${where}: bib ${bib} has no name`);
            } else if (fileOfBib.has(bib)) {
                problems.push(`${where}: bib ${bib} is already used in ${fileOfBib.get(bib)}`);
            } else {
                fileOfBib.set(bib, fileName);
                entries.push({ bib, name, category, file: fileName, row: index });
            }
        });
    }

    entries.sort((a, b) => Number(a.bib) - Number(b.bib));
    return { files, entries, problems };
}

/**
 * The bib, name and category of a row, trimmed. The name is "first name last name" (see titleCase), or the name
 * column as it is.
 */
export function participantCells(row: string[], columns: ParticipantColumns): Participant {
    const cells = row.map((cell) => cell.trim());
    const cell = (column: number | null) => (column === null ? '' : (cells[column] ?? ''));
    const name = [titleCase(cell(columns.firstName)), titleCase(cell(columns.lastName)), cell(columns.name)]
        .filter((part) => part !== '')
        .join(' ');
    return { bib: cell(columns.bib), name, category: cell(columns.category) };
}

/**
 * Whether CSV rows are results in the UDA import format (bib,status,minutes,seconds,fraction for a time,
 * bib,status,centimetres for a distance, no header, see udaResults in runService.ts), not participants.
 */
function isUdaResults(rows: string[][]): boolean {
    const lines = rows.filter((row) => row.some((cell) => cell.trim() !== ''));
    return (
        lines.length > 0 &&
        lines.every((row) => {
            const [bib, status, ...time] = row.map((cell) => cell.trim());
            return (row.length === 5 || row.length === 3) && /^\d+$/.test(bib) && /^(|DQ|DNF)$/i.test(status) && time.every((cell) => /^\d+$/.test(cell));
        })
    );
}

/** Header names of the participant columns, compared without case, accents, spaces, dashes and underscores. */
const HEADER_ALIASES = {
    bib: ['bib', 'id', 'dossard', 'number', 'numero'],
    name: ['name', 'nom', 'fullname'],
    firstName: ['firstname', 'prenom'],
    lastName: ['lastname', 'surname', 'nomdefamille'],
    category: ['agegroup', 'category', 'categorie'],
};
export type ParticipantColumns = Record<keyof typeof HEADER_ALIASES, number | null>;

export const headerKey = (cell: string) =>
    cell.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s_-]/g, '').toLowerCase();

/**
 * A first or last name with the first letter of each word in uppercase and the others in lowercase, words being
 * separated by spaces, dashes and apostrophes: "DUVAL-ARNOUX" → "Duval-Arnoux", "o'neil" → "O'Neil".
 */
export function titleCase(text: string): string {
    return text.toLocaleLowerCase('fr').replace(/(^|[\s\-'’])(\p{L})/gu, (_, before, letter) => before + letter.toLocaleUpperCase('fr'));
}

/**
 * Where the participant columns are, from the first row of a file. Without a bib column and a name (name, or first
 * and/or last name) in that row, it is not a recognised header: bib in the first column, name in the second.
 */
function participantColumns(firstRow: string[]): { columns: ParticipantColumns; recognized: boolean } {
    const keys = firstRow.map(headerKey);
    const find = (aliases: string[]) => {
        const index = keys.findIndex((key) => aliases.includes(key));
        return index === -1 ? null : index;
    };
    const found = Object.fromEntries(
        Object.entries(HEADER_ALIASES).map(([column, aliases]) => [column, find(aliases)])
    ) as ParticipantColumns;
    if (found.firstName !== null || found.lastName !== null) found.name = null;
    const hasName = found.name !== null || found.firstName !== null || found.lastName !== null;
    if (found.bib !== null && hasName) return { columns: found, recognized: true };
    return { columns: { bib: 0, name: 1, firstName: null, lastName: null, category: null }, recognized: false };
}

/** UTF-8 (with or without BOM), or Windows-1252 as saved by Excel on Windows when the file is not valid UTF-8. */
function decode(buffer: Buffer): { text: string; utf8: boolean } {
    try {
        return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), utf8: true };
    } catch {
        return { text: new TextDecoder('windows-1252').decode(buffer), utf8: false };
    }
}

/** The separator of CSV text: the most frequent one on its first line, among semicolon, comma and tab. */
export function csvSeparator(text: string): string {
    const firstLine = text.split(/\r?\n/, 1)[0];
    const count = (separator: string) => firstLine.split(separator).length;
    return [';', ',', '\t'].reduce((best, candidate) => (count(candidate) > count(best) ? candidate : best));
}

/**
 * Splits CSV text into rows of cells. The separator (semicolon, comma or tab) is the most frequent one on the
 * first line. Quoted cells may contain separators, line breaks and doubled quotes.
 */
export function parseCsv(text: string): string[][] {
    const separator = csvSeparator(text);

    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let quoted = false;

    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (quoted) {
            if (char === '"' && text[i + 1] === '"') {
                cell += '"';
                i++;
            } else if (char === '"') {
                quoted = false;
            } else {
                cell += char;
            }
        } else if (char === '"' && cell === '') {
            quoted = true;
        } else if (char === separator) {
            row.push(cell);
            cell = '';
        } else if (char === '\n' || char === '\r') {
            if (char === '\r' && text[i + 1] === '\n') i++;
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
        } else {
            cell += char;
        }
    }
    if (cell !== '' || row.length > 0) {
        row.push(cell);
        rows.push(row);
    }
    return rows;
}
