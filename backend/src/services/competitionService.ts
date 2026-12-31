import fs from 'fs';
import path from 'path';
import yaml from 'yaml';
import { createLogger, errorMessage } from '../utils/logger.js';
import { getWorkDir } from '../utils/workDir.js';
import { MANUAL_LINE } from './lines.js';
import { columnsProblems, DEFAULT_SEPARATOR, DEFAULT_SORT, DISPLAY_VARIABLES, isSeparator, LIVE_VARIABLES, parseSort, TemplateError, udaColumnsProblems, type UdaColumn } from './udaTemplate.js';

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
 * format, whatever its name (e.g. a results file downloaded from the UDA). Files named results.csv and uda-results.csv
 * by earlier versions are renamed (see eventDir).
 * config.yaml, optional, holds the event settings (see EventSettings).
 */

export const SETTINGS_FILE = 'config.yaml';

const log = createLogger('Competitions');

// Names of the results files written by earlier versions, without the competition and event prefix
const LEGACY_RESULTS_FILE = 'results.csv';
const LEGACY_UDA_RESULTS_FILE = 'uda-results.csv';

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
    return [
        resultsFileName(competition, event),
        udaResultsFileName(competition, event),
        LEGACY_RESULTS_FILE,
        LEGACY_UDA_RESULTS_FILE,
    ].some((fileName) => fileName.toLowerCase() === name.toLowerCase());
}

/**
 * Renames the results.csv of earlier versions to <competition>-<event>-results.csv, unless that one exists already, and
 * removes their uda-results.csv (it is written again with the results).
 */
function renameLegacyResults(dir: string): void {
    const legacy = path.join(dir, LEGACY_RESULTS_FILE);
    const file = resultsFile(dir);
    try {
        if (fs.existsSync(legacy) && !fs.existsSync(file)) {
            fs.renameSync(legacy, file);
            fs.rmSync(path.join(dir, LEGACY_UDA_RESULTS_FILE), { force: true });
            log.info(`${legacy} renamed to ${path.basename(file)}.`);
        }
    } catch (error) {
        log.error(`Cannot rename ${legacy} to ${file}: ${errorMessage(error)}`);
    }
}

/** Settings of an event, from its config.yaml. Every setting is optional. */
export interface EventSettings {
    // What a run measures: a time, between the start and finish crossings, or a distance, typed by the operator on the
    // race page (on a manual line, one per tab, the longest distance is the best)
    measure: Measure;
    // How the event is won: a ranking by the best result of each participant, or finals, in duels whose winners go on
    // (see finals.ts). For finals: the event of the same competition whose ranking gives the finalists (null: not chosen
    // yet), how many of its first participants they are, the bibs set aside (the next ones take their places; once the
    // finals started, they forfeit), whether the losers of the semifinals meet in a small final, before the final, and
    // whether a finalist can only start once their opponent is ready too (for a time: a distance has no start). On the
    // live page: whether the bracket and the lines show the portraits of the finalists, and whether duels and their winners are
    // announced on the whole screen.
    // The participants are then the finalists, and attempts are those of each duel (one when null)
    format: Format;
    finalsSource: string | null;
    finalists: number;
    finalsExcluded: string[];
    // Only the participants of the source whose category (or another column of their file) matches can be finalists,
    // e.g. { column: category, match: endsWith, value: F }. null: all of them
    finalsFilter: FinalsFilter | null;
    // In finals, only the finalists whose category (or another column of their file) matches have a place of their own,
    // e.g. { column: Nation, match: equals, value: FRA }: the others share the place of the next one behind. null: all
    rankedFilter: FinalsFilter | null;
    smallFinal: boolean;
    waitForOpponent: boolean;
    livePortraits: boolean;
    // The places of the finalists in the qualification, beside them in the brackets: in none of its rounds, the first one, or all
    bracketSeeds: BracketSeeds;
    // The style of the generic portraits, for the finalists without one
    portraitStyle: PortraitStyle;
    announcements: boolean;
    // How long, in seconds, the live page announces a duel and its winner, and animates the podium
    duelSeconds: number;
    winnerSeconds: number;
    podiumSeconds: number;
    attempts: number | null; // Runs allowed per participant (invalid runs do not count); the best result is among the first ones only. null: unlimited
    // For a distance: runs allowed at one same distance (invalid runs do not count). A participant who used them all at
    // a distance without validating it is eliminated: no more runs. null: unlimited. Ignored for a time
    attemptsPerDistance: number | null;
    // For a distance: the shortest distance a participant can try, in centimetres, the one the race page suggests
    // before the first run of the line. null: no minimum. Ignored for a time
    minDistance: number | null;
    // For a distance: whether a participant can change distance before validating the last one they tried (false: they
    // try it again until it is validated). Ignored for a time
    allowDistanceChange: boolean;
    // Period when runs can be timed and results changed, from start (included) to end (excluded), as ISO 8601
    // date-times in UTC, e.g. 2026-11-05T07:00Z. null: no limit on that side
    start: string | null;
    end: string | null;
    // Whether runs can be timed and results changed: follow the start - end period (auto), always (open, e.g. to
    // correct a result after the period) or never (locked, results are final)
    access: Access;
    // Which time is the best: the shortest (a race), or the longest (a slow race, where the slowest wins). Ignored for a
    // distance: the longest is always the best
    best: Best;
    // Unit of the measured times, and how a time is brought to it: truncated, rounded to the nearest (a half goes up)
    // or rounded up. The time shown, ranked and written for the UDA is this one. Both are ignored for a distance: it is
    // typed in centimetres
    precision: Precision;
    rounding: Rounding;
    // The name shown as the title of the pages of the event (also in full screen), instead of the competition and
    // event ('': those)
    displayName: string;
    // How many of the last runs of a line the race page shows (0: none)
    recentRuns: number;
    // How many runs of a participant the race page shows at once, the latest first: the others by scrolling
    resultRows: number;
    // How many participants the ranking of the live page shows, the best first (a participant who just ran is always
    // shown with the participants before and after them, even among the first ones)
    rankingRows: number;
    // How many seconds a participant whose run just ended stays highlighted in that ranking, and shown even below the
    // first participants (0: never)
    highlightSeconds: number;
    // Whether they stay so until another participant finishes a run on the same line, instead (highlightSeconds is then
    // ignored)
    highlightUntilNext: boolean;
    // Whether, during a run, that ranking shows the participant running at the rank of their time so far (their
    // virtual rank), with the clock, instead of their best
    virtualRanking: boolean;
    // The columns of that ranking, and of the ranking of the results page, as those of the UDA export: each with the
    // template of its title and of its value (see udaTemplate.ts, with the variables LIVE_VARIABLES and
    // DISPLAY_VARIABLES). null: the usual columns of the page (rank, bib, name, best result, number of runs)
    liveColumns: UdaColumn[] | null;
    resultsColumns: UdaColumn[] | null;
    // What starts and finishes the runs: the gates of the lines of config.yaml, or the space bar of the race page
    // (keyboard: timed by hand, on the manual line of each computer)
    trigger: Trigger;
    // The key that starts and finishes the runs of an event timed by hand, as the KeyboardEvent.code of the
    // browser (the key at that place on the keyboard, whatever its layout), e.g. Space, Enter or KeyA
    triggerKey: string;
    // How the race page alerts that it lost the focus while a participant is ready or running on its line (the trigger
    // key and the screen are no longer followed): it flashes, and the title of its tab too; it beeps every second
    focusFlash: boolean;
    focusSound: boolean;
    // The UDA export (see udaResults in runService.ts and udaTemplate.ts): whether it starts with a header line of the
    // titles of its columns, its columns, each with the template of its title and of its value (null: the import
    // format of the UDA), the separator of the columns, and the order of the lines (variables of a participant, - for
    // descending)
    udaHeader: boolean;
    udaColumns: UdaColumn[] | null;
    udaSeparator: string;
    udaSort: string;
}

export type Measure = 'time' | 'distance';
export const MEASURE_VALUES: Measure[] = ['time', 'distance'];

export type Precision = 'second' | 'tenth' | 'hundredth' | 'thousandth';
export const PRECISION_VALUES: Precision[] = ['second', 'tenth', 'hundredth', 'thousandth'];

export type Rounding = 'truncate' | 'nearest' | 'up';
export const ROUNDING_VALUES: Rounding[] = ['truncate', 'nearest', 'up'];

export type Best = 'shortest' | 'longest';
export const BEST_VALUES: Best[] = ['shortest', 'longest'];

export type Trigger = 'gates' | 'keyboard';
export const TRIGGER_VALUES: Trigger[] = ['gates', 'keyboard'];

export type Access = 'auto' | 'open' | 'locked';
export const ACCESS_VALUES: Access[] = ['auto', 'open', 'locked'];

export type Format = 'ranking' | 'finals';
export const FORMAT_VALUES: Format[] = ['ranking', 'finals'];

// The styles of the generic portraits of finalists (drawn by the frontend, from the competition and the bib)
export type PortraitStyle = 'creature' | 'robot' | 'animal' | 'pixel' | 'hero' | 'fruit' | 'abstract' | 'silhouette' | 'helmet' | 'crest' | 'poster' | 'neon' | 'origami' | 'astronaut' | 'medal' | 'landscape';
export const PORTRAIT_STYLES: PortraitStyle[] = ['creature', 'robot', 'animal', 'pixel', 'hero', 'fruit', 'abstract', 'silhouette', 'helmet', 'crest', 'poster', 'neon', 'origami', 'astronaut', 'medal', 'landscape'];

// Where the brackets show the places of the finalists in the qualification: in none of their rounds, the first one, or all
export type BracketSeeds = 'none' | 'first' | 'all';
export const BRACKET_SEEDS: BracketSeeds[] = ['none', 'first', 'all'];

// The durations of the animations of the live page in finals: long enough for their movements, not to block the race
const ANIMATION_SETTINGS = ['duelSeconds', 'winnerSeconds', 'podiumSeconds'] as const;
const isAnimationSeconds = (value: unknown) => typeof value === 'number' && value >= 3 && value <= 30;

/**
 * Which participants of the source can be finalists: those whose category, or the cell of another column of their file
 * (by its title), contains, starts with, ends with or is the value, case sensitive (spaces around ignored).
 */
export interface FinalsFilter {
    column: string;
    match: FilterMatch;
    value: string;
}
export const FILTER_MATCHES = ['contains', 'startsWith', 'endsWith', 'equals'] as const;
export type FilterMatch = (typeof FILTER_MATCHES)[number];
// The column of the category of the participants, which is not a column of their files
export const CATEGORY_COLUMN = 'category';

/** Why a filter of the finalists (finalsFilter, or rankedFilter as `name`) is not valid, or null (null: no filter). */
export function finalsFilterProblem(value: unknown, name = 'finalsFilter'): string | null {
    if (value === null) return null;
    const filter = value as Partial<FinalsFilter> | undefined;
    const valid =
        !!filter &&
        typeof filter === 'object' &&
        typeof filter.column === 'string' &&
        filter.column.trim() !== '' &&
        (FILTER_MATCHES as readonly unknown[]).includes(filter.match) &&
        typeof filter.value === 'string' &&
        filter.value.trim() !== '';
    return valid ? null : `${name} must be null, or { column, match (${FILTER_MATCHES.join(', ')}), value }, column and value not empty`;
}

/** Whether a participant (their category and the cells of their file) passes a filter of the finalists. */
export function passesFinalsFilter(filter: FinalsFilter | null, participant: { category: string; columns: Record<string, string> }): boolean {
    if (!filter) return true;
    const cell = (filter.column === CATEGORY_COLUMN ? participant.category : (participant.columns[filter.column] ?? '')).trim();
    const value = filter.value.trim();
    return { contains: cell.includes(value), startsWith: cell.startsWith(value), endsWith: cell.endsWith(value), equals: cell === value }[filter.match];
}

// How many finalists the finals can have
export const MIN_FINALISTS = 2;
export const MAX_FINALISTS = 64;
const isFinalistCount = (value: unknown): value is number =>
    Number.isInteger(value) && (value as number) >= MIN_FINALISTS && (value as number) <= MAX_FINALISTS;

/** Whether a value is a list of bibs, as finalsExcluded. */
const isBibList = (value: unknown): value is string[] => Array.isArray(value) && value.every((bib) => typeof bib === 'string' && /^\d+$/.test(bib));

export const DEFAULT_SETTINGS: EventSettings = {
    measure: 'time',
    format: 'ranking',
    finalsSource: null,
    finalists: 8,
    finalsExcluded: [],
    finalsFilter: null,
    rankedFilter: null,
    smallFinal: false,
    waitForOpponent: true,
    livePortraits: true,
    bracketSeeds: 'first',
    portraitStyle: 'creature',
    announcements: true,
    duelSeconds: 6.5,
    winnerSeconds: 7.5,
    podiumSeconds: 9,
    attempts: null,
    attemptsPerDistance: null,
    minDistance: null,
    allowDistanceChange: false,
    start: null,
    end: null,
    access: 'auto',
    best: 'shortest',
    precision: 'hundredth',
    rounding: 'up',
    recentRuns: 3,
    resultRows: 5,
    rankingRows: 5,
    highlightSeconds: 15,
    highlightUntilNext: false,
    virtualRanking: false,
    liveColumns: null,
    resultsColumns: null,
    displayName: '',
    trigger: 'gates',
    triggerKey: 'Space',
    focusFlash: true,
    focusSound: true,
    udaHeader: false,
    udaColumns: null,
    udaSeparator: DEFAULT_SEPARATOR,
    udaSort: DEFAULT_SORT,
};

/** Why an order of the lines of the UDA export cannot be used, null when it can. */
const MAX_DISPLAY_NAME_LENGTH = 100;

/** Why a value cannot be the display name of an event, or null when it can. */
export function displayNameProblem(value: unknown): string | null {
    if (typeof value !== 'string') return 'must be a text';
    if (value.trim().length > MAX_DISPLAY_NAME_LENGTH) return `must be ${MAX_DISPLAY_NAME_LENGTH} characters at most`;
    if (/[\u0000-\u001f]/.test(value)) return 'cannot contain a line break nor a tab';
    return null;
}

export function udaSortProblem(value: unknown): string | null {
    if (typeof value !== 'string') return 'must be a text';
    try {
        parseSort(value);
        return null;
    } catch (error) {
        if (error instanceof TemplateError) return error.message;
        throw error;
    }
}

/** Whether a value can be a KeyboardEvent.code (letters and digits, e.g. Space, KeyA, Digit1, NumpadEnter). */
export const isKeyCode = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(value);

/**
 * A start or end of the period as an ISO 8601 date-time in UTC (YYYY-MM-DDTHH:MMZ), or null when it is not a real
 * date-time. Accepted: any ISO 8601 date-time with an offset (Z or ±HH:MM), converted to UTC. Seconds are dropped.
 * Without an offset ("2026-11-05T09:00", or with a space) it is read in the server's time zone; a date alone means
 * the start of that day for `start` and the end of that day (the next midnight) for `end`.
 */
export function toDateTime(value: unknown, side: 'start' | 'end'): string | null {
    const match =
        typeof value === 'string' &&
        /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(value.trim());
    if (!match) return null;
    const [, date, time, offset] = match;
    try {
        let instant: Temporal.Instant;
        if (offset) {
            // The date must exist (2026-02-30T08:00Z does not)
            Temporal.PlainDate.from(date, { overflow: 'reject' });
            instant = Temporal.Instant.from(`${date}T${time}${offset}`);
        } else {
            let dateTime = Temporal.PlainDateTime.from(`${date}T${time ?? '00:00'}`, { overflow: 'reject' });
            if (!time && side === 'end') dateTime = dateTime.add({ days: 1 });
            instant = dateTime.toZonedDateTime(Temporal.Now.timeZoneId()).toInstant();
        }
        return instant.toString({ smallestUnit: 'minute' });
    } catch {
        return null;
    }
}

/** A UTC date-time in the server's local time, e.g. "2026-11-05 08:00 +01:00", for messages. */
const showDateTime = (dateTime: string) =>
    Temporal.Instant.from(dateTime)
        .toZonedDateTimeISO(Temporal.Now.timeZoneId())
        .toString({ smallestUnit: 'minute', timeZoneName: 'never' })
        .replace('T', ' ')
        .replace(/([+-]\d{2}:\d{2})$/, ' $1');

/**
 * Why the event cannot be changed now (locked, or outside its start - end period unless access is open), or null
 * when it can.
 */
export function closedReason(settings: EventSettings): string | null {
    if (settings.access === 'locked') return 'its results are locked';
    if (settings.access === 'open') return null;
    const now = Temporal.Now.instant();
    if (settings.start && Temporal.Instant.compare(now, Temporal.Instant.from(settings.start)) < 0) {
        return `it opens on ${showDateTime(settings.start)}`;
    }
    if (settings.end && Temporal.Instant.compare(now, Temporal.Instant.from(settings.end)) >= 0) {
        return `it closed on ${showDateTime(settings.end)}`;
    }
    return null;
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

/** Whether a start comes before an end (both from toDateTime). */
const isBefore = (start: string, end: string) => Temporal.Instant.compare(Temporal.Instant.from(start), Temporal.Instant.from(end)) < 0;

export interface CompetitionSummary {
    name: string;
    events: string[];
    // Only when the whole competition is locked
    locked?: true;
    // Only when it is published on the public mirror
    published?: true;
}

export interface Participant {
    bib: string;
    name: string;
    category: string; // The Age Group column, empty when the file has none or the cell is empty
}

export interface ParticipantList {
    participants: Participant[];
    settings: EventSettings;
    problems: string[]; // Settings that were ignored and rows that were skipped, and why
}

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

/** The UDA export settings of an event, with its measure and when its settings were last saved. */
export interface UdaFormat extends Pick<EventSettings, 'measure' | 'udaHeader' | 'udaColumns' | 'udaSeparator' | 'udaSort'> {
    competition: string;
    event: string;
    updated: string; // ISO 8601: the modification time of its config.yaml (kept by the sync)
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
    const dir = path.join(getWorkDir(), competition, event);
    renameLegacyResults(dir);
    return dir;
}

/**
 * Participants of an event, from all its CSV files, sorted by bib. Null when the event does not exist.
 */
export async function loadParticipants(competition: string, event: string): Promise<ParticipantList | null> {
    const dir = await eventDir(competition, event);
    return dir ? readParticipants(dir) : null;
}

/** Participants from the CSV files of an event folder, sorted by bib (see loadParticipants). */
export async function readParticipants(dir: string): Promise<ParticipantList> {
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

/**
 * Reads config.yaml in an event folder. Missing file: default settings. A wrong setting is ignored (its
 * default is used) and listed in `problems`.
 */
export async function loadEventSettings(dir: string): Promise<{ settings: EventSettings; problems: string[] }> {
    const settings: EventSettings = { ...DEFAULT_SETTINGS };
    const problems: string[] = [];

    let parsed: any;
    try {
        parsed = yaml.parse(await fs.promises.readFile(path.join(dir, SETTINGS_FILE), 'utf8'));
    } catch (error: any) {
        if (error.code !== 'ENOENT') problems.push(`${SETTINGS_FILE}: cannot be read (${errorMessage(error)})`);
        return { settings, problems };
    }
    if (parsed === null || parsed === undefined) return { settings, problems };
    if (typeof parsed !== 'object' || Array.isArray(parsed)) {
        problems.push(`${SETTINGS_FILE}: settings must be written as "name: value" lines`);
        return { settings, problems };
    }
    return parseEventSettings(parsed, SETTINGS_FILE);
}

/**
 * The settings written as "name: value" in a YAML file (`source` names it in the problems): the default ones but those
 * set. A wrong setting is ignored (its default is used) and listed in `problems`.
 */
export function parseEventSettings(parsed: Record<string, unknown>, source: string): { settings: EventSettings; problems: string[] } {
    const settings: EventSettings = { ...DEFAULT_SETTINGS };
    const problems: string[] = [];
    for (const [key, value] of Object.entries(parsed)) {
        if (key === 'measure') {
            if (MEASURE_VALUES.includes(value as Measure)) settings.measure = value as Measure;
            else if (value !== null) problems.push(`${source}: measure must be time or distance (the runs are timed)`);
        } else if (key === 'format') {
            if (FORMAT_VALUES.includes(value as Format)) settings.format = value as Format;
            else if (value !== null) problems.push(`${source}: format must be ranking or finals (the event is won by its ranking)`);
        } else if (key === 'finalsSource') {
            if (typeof value === 'string' || typeof value === 'number') settings.finalsSource = String(value);
            else if (value !== null) problems.push(`${source}: finalsSource must be the name of an event (no event gives the finalists)`);
        } else if (key === 'finalists') {
            if (isFinalistCount(value)) settings.finalists = value;
            else if (value !== null) problems.push(`${source}: finalists must be a whole number from ${MIN_FINALISTS} to ${MAX_FINALISTS} (${DEFAULT_SETTINGS.finalists} finalists)`);
        } else if (key === 'finalsExcluded') {
            // Bibs written by hand are numbers
            const bibs = Array.isArray(value) ? value.map((bib) => (typeof bib === 'number' ? String(bib) : bib)) : value;
            if (isBibList(bibs)) settings.finalsExcluded = bibs;
            else if (value !== null) problems.push(`${source}: finalsExcluded must be a list of bibs (nobody is set aside)`);
        } else if (key === 'finalsFilter') {
            // A value written by hand may be a number
            const filter = value && typeof value === 'object' ? { ...value, value: String((value as FinalsFilter).value ?? '') } : value;
            if (!finalsFilterProblem(filter)) settings.finalsFilter = filter as FinalsFilter | null;
            else problems.push(`${source}: ${finalsFilterProblem(filter)} (all the participants can be finalists)`);
        } else if (key === 'rankedFilter') {
            const filter = value && typeof value === 'object' ? { ...value, value: String((value as FinalsFilter).value ?? '') } : value;
            if (!finalsFilterProblem(filter, 'rankedFilter')) settings.rankedFilter = filter as FinalsFilter | null;
            else problems.push(`${source}: ${finalsFilterProblem(filter, 'rankedFilter')} (all the finalists have a place of their own)`);
        } else if (key === 'smallFinal') {
            if (typeof value === 'boolean') settings.smallFinal = value;
            else if (value !== null) problems.push(`${source}: smallFinal must be true or false (there is no small final)`);
        } else if (key === 'waitForOpponent') {
            if (typeof value === 'boolean') settings.waitForOpponent = value;
            else if (value !== null) problems.push(`${source}: waitForOpponent must be true or false (a finalist waits for their opponent)`);
        } else if (key === 'livePortraits') {
            if (typeof value === 'boolean') settings.livePortraits = value;
            else if (value !== null) problems.push(`${source}: livePortraits must be true or false (the live page shows the portraits)`);
        } else if (key === 'livePlaces') {
            // Older setting: the live page no longer shows the ranking of the finals
        } else if (key === 'bracketSeeds') {
            if (BRACKET_SEEDS.includes(value as BracketSeeds)) settings.bracketSeeds = value as BracketSeeds;
            else if (value !== null) problems.push(`${source}: bracketSeeds must be ${BRACKET_SEEDS.join(', ')} (first)`);
        } else if (key === 'portraitStyle') {
            if (PORTRAIT_STYLES.includes(value as PortraitStyle)) settings.portraitStyle = value as PortraitStyle;
            else if (value !== null) problems.push(`${source}: portraitStyle must be ${PORTRAIT_STYLES.join(', ')} (creatures)`);
        } else if (key === 'announcements') {
            if (typeof value === 'boolean') settings.announcements = value;
            else if (value !== null) problems.push(`${source}: announcements must be true or false (duels are announced)`);
        } else if ((ANIMATION_SETTINGS as readonly string[]).includes(key)) {
            const name = key as (typeof ANIMATION_SETTINGS)[number];
            if (isAnimationSeconds(value)) settings[name] = value as number;
            else if (value !== null) problems.push(`${source}: ${name} must be a number of seconds from 3 to 30 (${DEFAULT_SETTINGS[name]})`);
        } else if (key === 'attempts') {
            if (Number.isInteger(value) && (value as number) >= 1) settings.attempts = value as number;
            else if (value !== null) problems.push(`${source}: attempts must be a whole number from 1 (attempts are unlimited)`);
        } else if (key === 'attemptsPerDistance') {
            if (Number.isInteger(value) && (value as number) >= 1) settings.attemptsPerDistance = value as number;
            else if (value !== null) problems.push(`${source}: attemptsPerDistance must be a whole number from 1 (attempts per distance are unlimited)`);
        } else if (key === 'minDistance') {
            if (isDistanceCm(value)) settings.minDistance = value;
            else if (value !== null) problems.push(`${source}: minDistance must be a whole number of centimetres from 1 to 99999 (no minimum distance)`);
        } else if (key === 'allowDistanceChange') {
            if (typeof value === 'boolean') settings.allowDistanceChange = value;
            else if (value !== null) problems.push(`${source}: allowDistanceChange must be true or false (a distance started must be validated first)`);
        } else if (key === 'access') {
            if (ACCESS_VALUES.includes(value as Access)) settings.access = value as Access;
            else if (value !== null) problems.push(`${source}: access must be auto, open or locked (it is ignored)`);
        } else if (key === 'best') {
            if (BEST_VALUES.includes(value as Best)) settings.best = value as Best;
            else if (value !== null) problems.push(`${source}: best must be shortest or longest (the shortest time is the best)`);
        } else if (key === 'precision') {
            if (PRECISION_VALUES.includes(value as Precision)) settings.precision = value as Precision;
            else if (value !== null) problems.push(`${source}: precision must be second, tenth, hundredth or thousandth (times are in hundredths)`);
        } else if (key === 'rounding') {
            if (ROUNDING_VALUES.includes(value as Rounding)) settings.rounding = value as Rounding;
            else if (value !== null) problems.push(`${source}: rounding must be truncate, nearest or up (times are rounded up)`);
        } else if (key === 'trigger') {
            if (TRIGGER_VALUES.includes(value as Trigger)) settings.trigger = value as Trigger;
            else if (value !== null) problems.push(`${source}: trigger must be gates or keyboard (the runs are timed by the gates)`);
        } else if (key === 'triggerKey') {
            if (isKeyCode(value)) settings.triggerKey = value;
            else if (value !== null) problems.push(`${source}: triggerKey must be the code of a key, such as Space or Enter (the space bar is used)`);
        } else if (key === 'recentRuns') {
            if (Number.isInteger(value) && (value as number) >= 0) settings.recentRuns = value as number;
            else if (value !== null) problems.push(`${source}: recentRuns must be a whole number from 0 (the last 3 runs are shown)`);
        } else if (key === 'resultRows') {
            if (Number.isInteger(value) && (value as number) >= 1) settings.resultRows = value as number;
            else if (value !== null) problems.push(`${source}: resultRows must be a whole number from 1 (5 runs are shown at once)`);
        } else if (key === 'rankingRows') {
            if (Number.isInteger(value) && (value as number) >= 1) settings.rankingRows = value as number;
            else if (value !== null) problems.push(`${source}: rankingRows must be a whole number from 1 (the first 5 participants are shown)`);
        } else if (key === 'focusFlash') {
            if (typeof value === 'boolean') settings.focusFlash = value;
            else if (value !== null) problems.push(`${source}: focusFlash must be true or false (the page flashes when it loses the focus)`);
        } else if (key === 'focusSound') {
            if (typeof value === 'boolean') settings.focusSound = value;
            else if (value !== null) problems.push(`${source}: focusSound must be true or false (the page beeps when it loses the focus)`);
        } else if (key === 'highlightSeconds') {
            if (Number.isInteger(value) && (value as number) >= 0) settings.highlightSeconds = value as number;
            else if (value !== null) problems.push(`${source}: highlightSeconds must be a whole number from 0 (a participant who just ran is highlighted for 15 seconds)`);
        } else if (key === 'highlightUntilNext') {
            if (typeof value === 'boolean') settings.highlightUntilNext = value;
            else if (value !== null) problems.push(`${source}: highlightUntilNext must be true or false (a participant who just ran is highlighted for highlightSeconds)`);
        } else if (key === 'displayName') {
            const problem = value === null ? null : displayNameProblem(typeof value === 'number' ? String(value) : value);
            if (problem) problems.push(`${source}: displayName ${problem} (the competition and event are shown)`);
            else if (value !== null) settings.displayName = String(value).trim();
        } else if (key === 'virtualRanking') {
            if (typeof value === 'boolean') settings.virtualRanking = value;
            else if (value !== null) problems.push(`${source}: virtualRanking must be true or false (the ranking shows the best of each participant only)`);
        } else if (key === 'liveColumns' || key === 'resultsColumns') {
            const columnProblems = value === null ? [] : columnsProblems(value, key === 'liveColumns' ? LIVE_VARIABLES : DISPLAY_VARIABLES);
            if (columnProblems.length > 0) problems.push(`${source}: ${key} ${columnProblems.join('; ')} (the usual columns are shown)`);
            else if (value !== null) settings[key] = (value as UdaColumn[]).map(({ title, value }) => ({ title, value }));
        } else if (key === 'udaHeader') {
            if (typeof value === 'boolean') settings.udaHeader = value;
            else if (value !== null) problems.push(`${source}: udaHeader must be true or false (no header line is written)`);
        } else if (key === 'udaColumns') {
            const columnProblems = value === null ? [] : udaColumnsProblems(value);
            if (columnProblems.length > 0) problems.push(`${source}: udaColumns ${columnProblems.join('; ')} (the UDA import format is written)`);
            else if (value !== null) settings.udaColumns = (value as UdaColumn[]).map(({ title, value }) => ({ title, value }));
        } else if (key === 'udaSeparator') {
            if (isSeparator(value)) settings.udaSeparator = value;
            else if (value !== null) problems.push(`${source}: udaSeparator must be 1 to 5 characters, without line break nor brace (a comma is used)`);
        } else if (key === 'udaSort') {
            const problem = value === null ? null : udaSortProblem(value);
            if (problem) problems.push(`${source}: udaSort ${problem} (the lines are sorted by bib)`);
            else if (value !== null) settings.udaSort = value as string;
        } else if (key === 'locked') {
            // Older setting, replaced by access: locked
            if (value === true && parsed.access === undefined) settings.access = 'locked';
            else if (typeof value !== 'boolean' && value !== null) problems.push(`${source}: locked must be true or false (it is ignored)`);
        } else if (key === 'start' || key === 'end') {
            const dateTime = toDateTime(value, key);
            if (dateTime) settings[key] = dateTime;
            else if (value !== null) problems.push(`${source}: ${key} must be an ISO 8601 date-time such as 2026-11-05T07:00Z (it is ignored)`);
        } else {
            problems.push(`${source}: unknown setting "${key}" is ignored`);
        }
    }
    if (settings.start && settings.end && !isBefore(settings.start, settings.end)) {
        problems.push(`${source}: start (${showDateTime(settings.start)}) is not before end (${showDateTime(settings.end)}), both are ignored`);
        settings.start = null;
        settings.end = null;
    }
    return { settings, problems };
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

/** Whether a value is a distance in whole centimetres, from 1 cm and below 1000 m. */
function isDistanceCm(value: unknown): value is number {
    return Number.isInteger(value) && (value as number) >= 1 && (value as number) < 100_000;
}

/** Problems of settings sent by the race page. Empty when they are valid. */
export function validateEventSettings(settings: any): string[] {
    if (!settings || typeof settings !== 'object') return ['settings are missing'];
    const {
        measure = DEFAULT_SETTINGS.measure,
        format = DEFAULT_SETTINGS.format,
        finalsSource = null,
        finalists = DEFAULT_SETTINGS.finalists,
        finalsExcluded = DEFAULT_SETTINGS.finalsExcluded,
        finalsFilter = null,
        rankedFilter = null,
        smallFinal = DEFAULT_SETTINGS.smallFinal,
        waitForOpponent = DEFAULT_SETTINGS.waitForOpponent,
        livePortraits = DEFAULT_SETTINGS.livePortraits,
        bracketSeeds = DEFAULT_SETTINGS.bracketSeeds,
        portraitStyle = DEFAULT_SETTINGS.portraitStyle,
        announcements = DEFAULT_SETTINGS.announcements,
        duelSeconds = DEFAULT_SETTINGS.duelSeconds,
        winnerSeconds = DEFAULT_SETTINGS.winnerSeconds,
        podiumSeconds = DEFAULT_SETTINGS.podiumSeconds,
        attempts = null,
        attemptsPerDistance = null,
        minDistance = null,
        allowDistanceChange = DEFAULT_SETTINGS.allowDistanceChange,
        start = null,
        end = null,
        access = DEFAULT_SETTINGS.access,
        best = DEFAULT_SETTINGS.best,
        precision = DEFAULT_SETTINGS.precision,
        rounding = DEFAULT_SETTINGS.rounding,
        recentRuns = DEFAULT_SETTINGS.recentRuns,
        resultRows = DEFAULT_SETTINGS.resultRows,
        rankingRows = DEFAULT_SETTINGS.rankingRows,
        highlightSeconds = DEFAULT_SETTINGS.highlightSeconds,
        highlightUntilNext = DEFAULT_SETTINGS.highlightUntilNext,
        virtualRanking = DEFAULT_SETTINGS.virtualRanking,
        liveColumns = null,
        resultsColumns = null,
        displayName = DEFAULT_SETTINGS.displayName,
        trigger = DEFAULT_SETTINGS.trigger,
        triggerKey = DEFAULT_SETTINGS.triggerKey,
        focusFlash = DEFAULT_SETTINGS.focusFlash,
        focusSound = DEFAULT_SETTINGS.focusSound,
        udaHeader = DEFAULT_SETTINGS.udaHeader,
        udaColumns = null,
        udaSeparator = DEFAULT_SETTINGS.udaSeparator,
        udaSort = DEFAULT_SETTINGS.udaSort,
    } = settings;
    const problems: string[] = [];
    if (!MEASURE_VALUES.includes(measure)) problems.push('measure must be time or distance');
    if (!FORMAT_VALUES.includes(format)) problems.push('format must be ranking or finals');
    if (finalsSource !== null && (typeof finalsSource !== 'string' || finalsSource === '')) problems.push('finalsSource must be the name of an event, or null');
    if (!isFinalistCount(finalists)) problems.push(`finalists must be a whole number from ${MIN_FINALISTS} to ${MAX_FINALISTS}`);
    if (!isBibList(finalsExcluded)) problems.push('finalsExcluded must be a list of bibs');
    if (finalsFilterProblem(finalsFilter)) problems.push(finalsFilterProblem(finalsFilter)!);
    if (finalsFilterProblem(rankedFilter, 'rankedFilter')) problems.push(finalsFilterProblem(rankedFilter, 'rankedFilter')!);
    if (typeof smallFinal !== 'boolean') problems.push('smallFinal must be true or false');
    if (typeof waitForOpponent !== 'boolean') problems.push('waitForOpponent must be true or false');
    if (typeof livePortraits !== 'boolean') problems.push('livePortraits must be true or false');
    if (!BRACKET_SEEDS.includes(bracketSeeds)) problems.push(`bracketSeeds must be ${BRACKET_SEEDS.join(', ')}`);
    if (!PORTRAIT_STYLES.includes(portraitStyle)) problems.push(`portraitStyle must be ${PORTRAIT_STYLES.join(', ')}`);
    if (typeof announcements !== 'boolean') problems.push('announcements must be true or false');
    for (const [name, seconds] of Object.entries({ duelSeconds, winnerSeconds, podiumSeconds })) {
        if (!isAnimationSeconds(seconds)) problems.push(`${name} must be a number of seconds from 3 to 30`);
    }
    if (attempts !== null && !(Number.isInteger(attempts) && attempts >= 1)) {
        problems.push('attempts must be a whole number from 1, or null for unlimited attempts');
    }
    if (attemptsPerDistance !== null && !(Number.isInteger(attemptsPerDistance) && attemptsPerDistance >= 1)) {
        problems.push('attemptsPerDistance must be a whole number from 1, or null for unlimited attempts per distance');
    }
    if (minDistance !== null && !isDistanceCm(minDistance)) {
        problems.push('minDistance must be a whole number of centimetres from 1 to 99999, or null for no minimum distance');
    }
    if (typeof allowDistanceChange !== 'boolean') problems.push('allowDistanceChange must be true or false');
    for (const [name, value] of [['start', start], ['end', end]] as const) {
        if (value !== null && !toDateTime(value, name)) problems.push(`${name} must be an ISO 8601 date-time such as 2026-11-05T07:00Z, or null`);
    }
    const startAt = toDateTime(start, 'start');
    const endAt = toDateTime(end, 'end');
    if (startAt && endAt && !isBefore(startAt, endAt)) problems.push('start must be before end');
    if (!ACCESS_VALUES.includes(access)) problems.push('access must be auto, open or locked');
    if (!BEST_VALUES.includes(best)) problems.push('best must be shortest or longest');
    if (!PRECISION_VALUES.includes(precision)) problems.push('precision must be second, tenth, hundredth or thousandth');
    if (!ROUNDING_VALUES.includes(rounding)) problems.push('rounding must be truncate, nearest or up');
    if (!(Number.isInteger(recentRuns) && recentRuns >= 0)) problems.push('recentRuns must be a whole number from 0');
    if (!(Number.isInteger(resultRows) && resultRows >= 1)) problems.push('resultRows must be a whole number from 1');
    if (!(Number.isInteger(rankingRows) && rankingRows >= 1)) problems.push('rankingRows must be a whole number from 1');
    if (!(Number.isInteger(highlightSeconds) && highlightSeconds >= 0)) problems.push('highlightSeconds must be a whole number from 0');
    if (typeof highlightUntilNext !== 'boolean') problems.push('highlightUntilNext must be true or false');
    if (typeof virtualRanking !== 'boolean') problems.push('virtualRanking must be true or false');
    if (liveColumns !== null) problems.push(...columnsProblems(liveColumns, LIVE_VARIABLES).map((problem) => `liveColumns ${problem}`));
    if (resultsColumns !== null) problems.push(...columnsProblems(resultsColumns, DISPLAY_VARIABLES).map((problem) => `resultsColumns ${problem}`));
    const nameProblem = displayNameProblem(displayName);
    if (nameProblem) problems.push(`displayName ${nameProblem}`);
    if (!TRIGGER_VALUES.includes(trigger)) problems.push('trigger must be gates or keyboard');
    if (!isKeyCode(triggerKey)) problems.push('triggerKey must be the code of a key, such as Space or Enter');
    if (typeof focusFlash !== 'boolean') problems.push('focusFlash must be true or false');
    if (typeof focusSound !== 'boolean') problems.push('focusSound must be true or false');
    if (typeof udaHeader !== 'boolean') problems.push('udaHeader must be true or false');
    if (udaColumns !== null) problems.push(...udaColumnsProblems(udaColumns).map((problem) => `udaColumns ${problem}`));
    if (!isSeparator(udaSeparator)) problems.push('udaSeparator must be 1 to 5 characters, without line break nor brace');
    const sortProblem = udaSortProblem(udaSort);
    if (sortProblem) problems.push(`udaSort ${sortProblem}`);
    return problems;
}

/**
 * Settings sent by a page, once valid (see validateEventSettings): the default ones for those not sent, the
 * period in UTC, the columns of the UDA export with their title and value only.
 */
export function normalizeEventSettings(input: any): EventSettings {
    const { measure, format, finalsSource = null, finalists, finalsExcluded, finalsFilter = null, rankedFilter = null, smallFinal, waitForOpponent, livePortraits, bracketSeeds, portraitStyle, announcements, duelSeconds, winnerSeconds, podiumSeconds, attempts = null, attemptsPerDistance = null, minDistance = null, allowDistanceChange, start, end, access, best, precision, rounding, recentRuns, resultRows, rankingRows, highlightSeconds, highlightUntilNext, virtualRanking, liveColumns = null, resultsColumns = null, displayName, trigger, triggerKey, focusFlash, focusSound, udaHeader, udaColumns = null, udaSeparator, udaSort } = input;
    return {
        measure: measure ?? DEFAULT_SETTINGS.measure,
        format: format ?? DEFAULT_SETTINGS.format,
        finalsSource,
        finalists: finalists ?? DEFAULT_SETTINGS.finalists,
        finalsExcluded: [...new Set<string>(finalsExcluded ?? [])],
        finalsFilter: finalsFilter && { column: finalsFilter.column.trim(), match: finalsFilter.match, value: finalsFilter.value.trim() },
        rankedFilter: rankedFilter && { column: rankedFilter.column.trim(), match: rankedFilter.match, value: rankedFilter.value.trim() },
        smallFinal: smallFinal ?? DEFAULT_SETTINGS.smallFinal,
        waitForOpponent: waitForOpponent ?? DEFAULT_SETTINGS.waitForOpponent,
        livePortraits: livePortraits ?? DEFAULT_SETTINGS.livePortraits,
        bracketSeeds: bracketSeeds ?? DEFAULT_SETTINGS.bracketSeeds,
        portraitStyle: portraitStyle ?? DEFAULT_SETTINGS.portraitStyle,
        announcements: announcements ?? DEFAULT_SETTINGS.announcements,
        duelSeconds: duelSeconds ?? DEFAULT_SETTINGS.duelSeconds,
        winnerSeconds: winnerSeconds ?? DEFAULT_SETTINGS.winnerSeconds,
        podiumSeconds: podiumSeconds ?? DEFAULT_SETTINGS.podiumSeconds,
        attempts,
        attemptsPerDistance,
        minDistance,
        allowDistanceChange: allowDistanceChange ?? DEFAULT_SETTINGS.allowDistanceChange,
        start: start ? toDateTime(start, 'start') : null,
        end: end ? toDateTime(end, 'end') : null,
        access: access ?? DEFAULT_SETTINGS.access,
        best: best ?? DEFAULT_SETTINGS.best,
        precision: precision ?? DEFAULT_SETTINGS.precision,
        rounding: rounding ?? DEFAULT_SETTINGS.rounding,
        recentRuns: recentRuns ?? DEFAULT_SETTINGS.recentRuns,
        resultRows: resultRows ?? DEFAULT_SETTINGS.resultRows,
        rankingRows: rankingRows ?? DEFAULT_SETTINGS.rankingRows,
        highlightSeconds: highlightSeconds ?? DEFAULT_SETTINGS.highlightSeconds,
        highlightUntilNext: highlightUntilNext ?? DEFAULT_SETTINGS.highlightUntilNext,
        virtualRanking: virtualRanking ?? DEFAULT_SETTINGS.virtualRanking,
        liveColumns: liveColumns && liveColumns.map(({ title, value }: UdaColumn) => ({ title, value })),
        resultsColumns: resultsColumns && resultsColumns.map(({ title, value }: UdaColumn) => ({ title, value })),
        displayName: (displayName ?? DEFAULT_SETTINGS.displayName).trim(),
        trigger: trigger ?? DEFAULT_SETTINGS.trigger,
        triggerKey: triggerKey ?? DEFAULT_SETTINGS.triggerKey,
        focusFlash: focusFlash ?? DEFAULT_SETTINGS.focusFlash,
        focusSound: focusSound ?? DEFAULT_SETTINGS.focusSound,
        udaHeader: udaHeader ?? DEFAULT_SETTINGS.udaHeader,
        udaColumns: udaColumns && udaColumns.map(({ title, value }: UdaColumn) => ({ title, value })),
        udaSeparator: udaSeparator ?? DEFAULT_SETTINGS.udaSeparator,
        udaSort: udaSort ?? DEFAULT_SETTINGS.udaSort,
    };
}

/**
 * Writes the settings to config.yaml in an event folder, creating it if needed. The file is rewritten in a
 * standard layout (comments are not kept, as for the device config.yaml); other settings it holds are kept.
 */
export async function saveEventSettings(dir: string, settings: EventSettings): Promise<void> {
    const file = path.join(dir, SETTINGS_FILE);
    let others: Record<string, unknown> = {};
    try {
        const parsed = yaml.parse(await fs.promises.readFile(file, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const { measure: _measure, format: _format, finalsSource: _finalsSource, finalists: _finalists, finalsExcluded: _finalsExcluded, finalsFilter: _finalsFilter, rankedFilter: _rankedFilter, smallFinal: _smallFinal, waitForOpponent: _waitForOpponent, livePortraits: _livePortraits, livePlaces: _livePlaces, bracketSeeds: _bracketSeeds, portraitStyle: _portraitStyle, announcements: _announcements, duelSeconds: _duelSeconds, winnerSeconds: _winnerSeconds, podiumSeconds: _podiumSeconds, attempts: _attempts, attemptsPerDistance: _attemptsPerDistance, minDistance: _minDistance, allowDistanceChange: _allowDistanceChange, start: _start, end: _end, locked: _locked, access: _access, best: _best, precision: _precision, rounding: _rounding, recentRuns: _recentRuns, resultRows: _resultRows, rankingRows: _rankingRows, highlightSeconds: _highlightSeconds, highlightUntilNext: _highlightUntilNext, virtualRanking: _virtualRanking, liveColumns: _liveColumns, resultsColumns: _resultsColumns, displayName: _displayName, trigger: _trigger, triggerKey: _triggerKey, focusFlash: _focusFlash, focusSound: _focusSound, udaHeader: _udaHeader, udaColumns: _udaColumns, udaSeparator: _udaSeparator, udaSort: _udaSort, ...rest } = parsed;
            others = rest;
        }
    } catch (error: any) {
        if (error.code !== 'ENOENT' && !(error instanceof yaml.YAMLParseError)) throw error;
    }

    const lines = [
        '# Settings of this event, also edited from the race page (saving from the page does not keep comments)',
        '',
        '# What a run measures: time (between the start and finish) or distance (typed on the race page, on a manual',
        `# line "${MANUAL_LINE}", "${MANUAL_LINE} 2"…, one per tab, the longest is the best)`,
        `measure: ${settings.measure}`,
        '',
        '# How the event is won: ranking (the best result of each participant) or finals (duels, the winners go on; a',
        '# round robin with three finalists). For finals: finalsSource, the event of this competition whose ranking',
        '# gives the finalists; finalists, how many of its first participants; finalsExcluded, the bibs set aside (the',
        '# next ones take their places; once the finals started, they forfeit); finalsFilter, which participants of the',
        '# source can be finalists: those whose category (column: category) or the cell of another column of their',
        '# file contains, startsWith, endsWith or equals the value (case sensitive); rankedFilter, the finalists who have a',
        '# place of their own in the ranking of the finals, in the same way (the others share the place of the next one',
        '# behind, e.g. a national ranking with foreigners among the finalists); smallFinal, whether the losers of the',
        '# semifinals meet before the final; waitForOpponent, whether a finalist can only start once their opponent is',
        '# ready too, on another line; livePortraits, whether the live page shows the portraits of the finalists, in the',
        '# bracket and on the lines; bracketSeeds, the places of the finalists in the qualification beside them in the',
        '# brackets: in none of their rounds, the first one or all; portraitStyle, the style of the generic portraits of the finalists without one: creature,',
        '# robot, animal, pixel, hero, fruit, abstract, silhouette, helmet, crest, poster, neon, origami, astronaut, medal',
        '# or landscape (they change with the name of the competition); announcements, whether the live page announces',
        '# each duel and its winner on the whole screen; duelSeconds, winnerSeconds and podiumSeconds, how long it announces',
        '# a duel and its winner, and animates the podium at the end (3 to 30 seconds).',
        '# attempts below is then for each duel (1 when not set).',
        `format: ${settings.format}`,
        settings.finalsSource === null ? '#finalsSource: Qualification' : `finalsSource: ${JSON.stringify(settings.finalsSource)}`,
        `finalists: ${settings.finalists}`,
        `finalsExcluded: ${JSON.stringify(settings.finalsExcluded)}`,
        settings.finalsFilter === null ? '#finalsFilter: { column: category, match: endsWith, value: F }' : `finalsFilter: ${JSON.stringify(settings.finalsFilter)}`,
        settings.rankedFilter === null ? '#rankedFilter: { column: Nation, match: equals, value: FRA }' : `rankedFilter: ${JSON.stringify(settings.rankedFilter)}`,
        `smallFinal: ${settings.smallFinal}`,
        `waitForOpponent: ${settings.waitForOpponent}`,
        `livePortraits: ${settings.livePortraits}`,
        `bracketSeeds: ${settings.bracketSeeds}`,
        `portraitStyle: ${settings.portraitStyle}`,
        `announcements: ${settings.announcements}`,
        `duelSeconds: ${settings.duelSeconds}`,
        `winnerSeconds: ${settings.winnerSeconds}`,
        `podiumSeconds: ${settings.podiumSeconds}`,
        '',
        '# Runs allowed per participant (invalid runs do not count). The best result is among the first ones only (a run',
        '# made valid afterwards beyond them does not count). Unlimited when not set.',
        settings.attempts === null ? '#attempts: 3' : `attempts: ${settings.attempts}`,
        '# For a distance: runs allowed at one same distance (invalid runs do not count). A participant who used them all',
        '# at a distance without validating it is eliminated. Unlimited when not set.',
        settings.attemptsPerDistance === null ? '#attemptsPerDistance: 3' : `attemptsPerDistance: ${settings.attemptsPerDistance}`,
        '# For a distance: the shortest distance a participant can try, in centimetres, suggested before the first run',
        '# of the line. No minimum when not set.',
        settings.minDistance === null ? '#minDistance: 100' : `minDistance: ${settings.minDistance}`,
        '# For a distance: whether a participant can change distance before validating the last one they tried',
        `allowDistanceChange: ${settings.allowDistanceChange}`,
        '',
        '# Period when runs can be timed and results changed, from start (included) to end (excluded).',
        '# ISO 8601 date-times in UTC. No limit when not set.',
        settings.start === null ? '#start: 2026-01-31T07:00Z' : `start: ${settings.start}`,
        settings.end === null ? '#end: 2026-01-31T17:00Z' : `end: ${settings.end}`,
        '',
        '# When runs can be timed and results changed: auto (during the period above), open (always, ignores the',
        '# period, e.g. to correct a result) or locked (never, results are final)',
        `access: ${settings.access}`,
        '',
        '# Which time is the best: shortest (a race) or longest (a slow race, the slowest participant wins). Ignored for a',
        '# distance: the longest is the best',
        `best: ${settings.best}`,
        '',
        '# Unit of the times: second, tenth, hundredth or thousandth (not for a distance: it is in centimetres)',
        `precision: ${settings.precision}`,
        '# How a time is brought to that unit: truncate, nearest (a half goes up) or up (not for a distance)',
        `rounding: ${settings.rounding}`,
        '',
        '# The name shown as the title of the pages of the event (also in full screen), instead of the competition and',
        '# event ("": those).',
        `displayName: ${JSON.stringify(settings.displayName)}`,
        '# How many of the last runs of a line the race page shows (0: none). 3 when not set.',
        `recentRuns: ${settings.recentRuns}`,
        '# How many runs of a participant the race page shows at once, the latest first (the others by scrolling).',
        '# 5 when not set.',
        `resultRows: ${settings.resultRows}`,
        '# How many participants the ranking of the live page shows, the best first (a participant who just ran is always',
        '# shown with the participants before and after them, even among the first ones). 5 when not set.',
        `rankingRows: ${settings.rankingRows}`,
        '# How many seconds a participant whose run just ended stays highlighted in that ranking, shown even below the',
        '# first participants (0: never). 15 when not set.',
        `highlightSeconds: ${settings.highlightSeconds}`,
        '# Or until another participant finishes a run on the same line (highlightSeconds is then ignored)',
        `highlightUntilNext: ${settings.highlightUntilNext}`,
        '# Whether, during a run, that ranking shows the participant running at the rank of their time so far (their',
        '# virtual rank), with the clock. false when not set.',
        `virtualRanking: ${settings.virtualRanking}`,
        '# The columns of that ranking (liveColumns) and of the ranking of the results page (resultsColumns), as those of',
        '# the UDA export below: a title and a value, templates, with the variables of the UDA export and {best}, the best',
        '# result as the page shows it; for the live page also {liveBest}: alone in a value, the best result, or during a',
        '# run the running clock. The usual columns of the page (rank, bib, name, best result, number of runs) when not set.',
        ...(settings.liveColumns === null
            ? ['#liveColumns:', '#  - title: "#"', '#    value: "{rank}"', '#  - title: Name', '#    value: "{name}"', '#  - title: Time', '#    value: "{liveBest}"']
            : yaml.stringify({ liveColumns: settings.liveColumns }).trimEnd().split('\n')),
        ...(settings.resultsColumns === null
            ? ['#resultsColumns:', '#  - title: "#"', '#    value: "{rank}"', '#  - title: Name', '#    value: "{name}"', '#  - title: Time', '#    value: "{best}"']
            : yaml.stringify({ resultsColumns: settings.resultsColumns }).trimEnd().split('\n')),
        '',
        '# What starts and finishes the runs: gates (the start and finish gates of a line) or keyboard (timed by hand,',
        `# with the space bar of the race page, on a manual line "${MANUAL_LINE}", "${MANUAL_LINE} 2"…, one per tab)`,
        `trigger: ${settings.trigger}`,
        '# The key that starts and finishes the runs timed by hand: the code of a key of the browser (Space, Enter, KeyA…)',
        `triggerKey: ${settings.triggerKey}`,
        '',
        '# While a participant is ready or running, the race page cannot be left. If it loses the focus (another window',
        '# or tab), it alerts it until it is clicked again: focusFlash, it flashes, and the title of its tab too;',
        '# focusSound, it beeps every second',
        `focusFlash: ${settings.focusFlash}`,
        `focusSound: ${settings.focusSound}`,
        '',
        '# The UDA export (<competition>-<event>-uda-results.csv): one line per participant, in the columns of udaColumns,',
        '# after a header line of their titles when udaHeader is true. Each column has a title and a value, templates:',
        '# text with {expressions}: variables ({bib}, {name}, {firstName}, {lastName}, {category}, {status}: OK, DQ,',
        '# DNF or DNS, {rank}, {categoryRank}, {runs}, {okRuns}, {attempts}, {bestRun}, {bestAttempt}, {minutes}, {seconds}, {fraction}, {units}, {timeMs}, {distance},',
        '# {col("Country")}…), formulas ({minutes * 60 + seconds}, / is the whole division) and conditions',
        '# ({if status == "OK"}…{elif status == "DQ" || status == "DNF"}…{else}…{end}). {{ and }} write a brace. The',
        '# import format of the UDA when udaColumns is not set. udaSeparator, between the columns (a value holding it',
        '# is quoted); udaSort, the order of the lines: variables of a participant, - before one for descending.',
        `udaHeader: ${settings.udaHeader}`,
        ...(settings.udaColumns === null
            ? ['#udaColumns:', '#  - title: Bib', '#    value: "{bib}"', '#  - title: Rank', '#    value: "{rank}"']
            : yaml.stringify({ udaColumns: settings.udaColumns }).trimEnd().split('\n')),
        `udaSeparator: ${JSON.stringify(settings.udaSeparator)}`,
        `udaSort: ${JSON.stringify(settings.udaSort)}`,
    ];
    if (Object.keys(others).length > 0) lines.push('', '# Other settings', yaml.stringify(others).trimEnd());
    await fs.promises.writeFile(file, `${lines.join('\n')}\n`, 'utf8');
}
