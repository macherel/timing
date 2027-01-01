import fs from 'fs';
import path from 'path';
import yaml from 'yaml';
import {
    ACCESS_VALUES,
    BEST_VALUES,
    BRACKET_SEEDS,
    DEFAULT_SETTINGS,
    type EventSettings,
    FILTER_MATCHES,
    type FinalsFilter,
    FORMAT_VALUES,
    MAX_ANIMATION_SECONDS,
    MAX_DISTANCE_CM,
    MAX_FINALISTS,
    MEASURE_VALUES,
    MIN_ANIMATION_SECONDS,
    MIN_FINALISTS,
    PORTRAIT_STYLES,
    PRECISION_VALUES,
    ROUNDING_VALUES,
    TRIGGER_VALUES,
} from '../../shared/eventSettings.js';
import { MANUAL_LINE } from '../../shared/manualLines.js';
import {
    columnsProblems,
    DISPLAY_VARIABLES,
    isSeparator,
    LIVE_VARIABLES,
    parseSort,
    TemplateError,
    type UdaColumn,
    udaColumnsProblems,
} from '../../shared/udaTemplate.js';
import { errorMessage } from '../../utils/logger.js';
import { errorCode } from '../../utils/unknown.js';

/**
 * The settings of an event, in the config.yaml of its folder. Each one is described once, in SETTINGS: what it must be,
 * what is done when it is not, and its comment in the file. Reading the file, checking and completing what a page sends,
 * and writing the file all follow from it. To add one: here, its type and default value in shared/eventSettings.ts, its
 * schema in openapi.yaml (a test checks it), and its field in EventSettingsForm.vue.
 */

export const SETTINGS_FILE = 'config.yaml';

/** What values a setting takes. */
interface Kind<T> {
    // What is wrong with a value, after the name of the setting ("must be…"), or null
    problem: (value: unknown) => string | null;
    // The value written by hand in the file, brought to its type (e.g. a bib written as a number)
    read?: (value: unknown) => unknown;
    // A valid value as it is kept
    clean?: (value: NonNullable<T>) => T;
    // Its text in the file, JSON by default (which YAML reads too)
    write?: (value: NonNullable<T>) => string;
}

interface Setting<T> extends Kind<T> {
    // What is done when the value in the file is wrong, said with the problem: the default value is used
    otherwise: string;
    // Whether an empty line comes before it in the file
    section?: boolean;
    comment?: string;
    // Written in a comment when the value is null
    example?: string;
}

const expects = (what: string, valid: (value: unknown) => boolean) => (value: unknown) => (valid(value) ? null : what);

const list = (values: readonly string[]) => (values.length > 1 ? `${values.slice(0, -1).join(', ')} or ${values.at(-1)}` : values.join());
const oneOf = <T extends string>(values: readonly T[]): Kind<T> => ({
    problem: expects(`must be ${list(values)}`, (value) => (values as readonly unknown[]).includes(value)),
    write: (value) => value,
});

const yesNo: Kind<boolean> = { problem: expects('must be true or false', (value) => typeof value === 'boolean') };

const whole = (min: number, max = Infinity, what = 'whole number'): Kind<number | null> & Kind<number> => ({
    problem: expects(
        `must be a ${what} from ${min}${max === Infinity ? '' : ` to ${max}`}`,
        (value) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max,
    ),
});

const seconds: Kind<number> = {
    problem: expects(
        `must be a number of seconds from ${MIN_ANIMATION_SECONDS} to ${MAX_ANIMATION_SECONDS}`,
        (value) => typeof value === 'number' && value >= MIN_ANIMATION_SECONDS && value <= MAX_ANIMATION_SECONDS,
    ),
};

const numberAsText = (value: unknown) => (typeof value === 'number' ? String(value) : value);
const bibs: Kind<string[]> = {
    problem: expects('must be a list of bibs', (value) => Array.isArray(value) && value.every((bib) => typeof bib === 'string' && /^\d+$/.test(bib))),
    read: (value) => (Array.isArray(value) ? value.map(numberAsText) : value),
    clean: (value) => [...new Set(value)],
};

const filter: Kind<FinalsFilter | null> = {
    problem: expects(`must be { column, match (${FILTER_MATCHES.join(', ')}), value }, column and value not empty`, (value) => {
        const { column, match, value: searched } = (value ?? {}) as Partial<Record<keyof FinalsFilter, unknown>>;
        const filled = (part: unknown) => typeof part === 'string' && part.trim() !== '';
        return filled(column) && filled(searched) && (FILTER_MATCHES as readonly unknown[]).includes(match);
    }),
    read: (value) => (value && typeof value === 'object' ? { ...value, value: String((value as FinalsFilter).value ?? '') } : value),
    clean: ({ column, match, value }) => ({ column: column.trim(), match, value: value.trim() }),
};

const dateTime = (side: 'start' | 'end'): Kind<string | null> => ({
    problem: expects('must be an ISO 8601 date-time such as 2026-11-05T07:00Z', (value) => toDateTime(value, side) !== null),
    clean: (value) => toDateTime(value, side),
    write: (value) => value,
});

const columnsText = (value: UdaColumn[]) => `\n${yaml.stringify(value).trimEnd().replace(/^/gm, '  ')}`;
const columns = (problems: (value: unknown) => string[]): Kind<UdaColumn[] | null> => ({
    problem: (value) => problems(value).join('; ') || null,
    clean: (value) => value.map(({ title, value }) => ({ title, value })),
    write: columnsText,
});
const rankingExample = (best: string) => columnsText([{ title: '#', value: '{rank}' }, { title: 'Name', value: '{name}' }, { title: 'Time', value: best }]);

const MAX_DISPLAY_NAME_LENGTH = 100;
const displayName: Kind<string> = {
    problem: (value) => {
        if (typeof value !== 'string') return 'must be a text';
        if (value.trim().length > MAX_DISPLAY_NAME_LENGTH) return `must be ${MAX_DISPLAY_NAME_LENGTH} characters at most`;
        return /[\u0000-\u001f]/.test(value) ? 'cannot contain a line break nor a tab' : null;
    },
    read: numberAsText,
    clean: (value) => value.trim(),
};

// The code of a key: letters and digits, e.g. Space, KeyA, Digit1, NumpadEnter
const keyCode: Kind<string> = {
    problem: expects('must be the code of a key, such as Space or Enter', (value) => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(value)),
    write: (value) => value,
};

const sort: Kind<string> = {
    problem: (value) => {
        if (typeof value !== 'string') return 'must be a text';
        try {
            parseSort(value);
            return null;
        } catch (error) {
            if (error instanceof TemplateError) return error.message;
            throw error;
        }
    },
};

/** Every setting, in the order of the file. */
const SETTINGS: { [Name in keyof EventSettings]: Setting<EventSettings[Name]> } = {
    measure: {
        ...oneOf(MEASURE_VALUES),
        otherwise: 'the runs are timed',
        section: true,
        comment: `What a run measures: time (between the start and finish) or distance (typed on the race page, on a manual
            line "${MANUAL_LINE}", "${MANUAL_LINE} 2"…, one per tab, the longest is the best)`,
    },
    format: {
        ...oneOf(FORMAT_VALUES),
        otherwise: 'the event is won by its ranking',
        section: true,
        comment: `How the event is won: ranking (the best result of each participant) or finals (duels, the winners go on; a
            round robin with three finalists). In finals, attempts below is for each duel (1 when not set).`,
    },
    finalsSource: {
        problem: expects('must be the name of an event', (value) => typeof value === 'string' && value !== ''),
        read: numberAsText,
        otherwise: 'no event gives the finalists',
        example: 'Qualification',
        comment: `For finals: the event of this competition whose ranking gives the finalists`,
    },
    finalists: {
        ...whole(MIN_FINALISTS, MAX_FINALISTS),
        otherwise: `${DEFAULT_SETTINGS.finalists} finalists`,
        comment: `For finals: how many of its first participants are finalists`,
    },
    finalsExcluded: {
        ...bibs,
        otherwise: 'nobody is set aside',
        comment: `For finals: the bibs set aside (the next ones take their places; once the finals started, they forfeit)`,
    },
    finalsFilter: {
        ...filter,
        otherwise: 'all the participants can be finalists',
        example: '{ column: category, match: endsWith, value: F }',
        comment: `For finals: which participants of the source can be finalists: those whose category (column: category) or the cell
            of another column of their file contains, startsWith, endsWith or equals the value (case sensitive)`,
    },
    rankedFilter: {
        ...filter,
        otherwise: 'all the finalists have a place of their own',
        example: '{ column: Nation, match: equals, value: FRA }',
        comment: `For finals: the finalists who have a place of their own in their ranking, in the same way (the others share the
            place of the next one behind, e.g. a national ranking with foreigners among the finalists)`,
    },
    smallFinal: {
        ...yesNo,
        otherwise: 'there is no small final',
        comment: `For finals: whether the losers of the semifinals meet before the final`,
    },
    waitForOpponent: {
        ...yesNo,
        otherwise: 'a finalist waits for their opponent',
        comment: `For finals: whether a finalist can only start once their opponent is ready too, on another line`,
    },
    livePortraits: {
        ...yesNo,
        otherwise: 'the live page shows the portraits',
        comment: `For finals: whether the live page shows the portraits of the finalists, in the bracket and on the lines`,
    },
    bracketSeeds: {
        ...oneOf(BRACKET_SEEDS),
        otherwise: 'first',
        comment: `For finals: the places of the finalists in the qualification beside them in the brackets: in none of their rounds,
            the first one or all`,
    },
    portraitStyle: {
        ...oneOf(PORTRAIT_STYLES),
        otherwise: 'creatures',
        comment: `For finals: the style of the generic portraits of the finalists without one (they change with the name of the
            competition): ${PORTRAIT_STYLES.slice(0, 9).join(', ')},
            ${list(PORTRAIT_STYLES.slice(9))}`,
    },
    announcements: {
        ...yesNo,
        otherwise: 'duels are announced',
        comment: `For finals: whether the live page announces each duel and its winner on the whole screen`,
    },
    duelSeconds: {
        ...seconds,
        otherwise: `${DEFAULT_SETTINGS.duelSeconds}`,
        comment: `For finals: how long it announces a duel and its winner, and animates the podium at the end
            (${MIN_ANIMATION_SECONDS} to ${MAX_ANIMATION_SECONDS} seconds)`,
    },
    winnerSeconds: {
        ...seconds,
        otherwise: `${DEFAULT_SETTINGS.winnerSeconds}`,
    },
    podiumSeconds: {
        ...seconds,
        otherwise: `${DEFAULT_SETTINGS.podiumSeconds}`,
    },
    attempts: {
        ...whole(1),
        otherwise: 'attempts are unlimited',
        example: '3',
        section: true,
        comment: `Runs allowed per participant (invalid runs do not count). The best result is among the first ones only (a run
            made valid afterwards beyond them does not count). Unlimited when not set.`,
    },
    attemptsPerDistance: {
        ...whole(1),
        otherwise: 'attempts per distance are unlimited',
        example: '3',
        comment: `For a distance: runs allowed at one same distance (invalid runs do not count). A participant who used them all
            at a distance without validating it is eliminated. Unlimited when not set.`,
    },
    minDistance: {
        ...whole(1, MAX_DISTANCE_CM, 'whole number of centimetres'),
        otherwise: 'no minimum distance',
        example: '100',
        comment: `For a distance: the shortest distance a participant can try, in centimetres, suggested before the first run
            of the line. No minimum when not set.`,
    },
    allowDistanceChange: {
        ...yesNo,
        otherwise: 'a distance started must be validated first',
        comment: `For a distance: whether a participant can change distance before validating the last one they tried`,
    },
    start: {
        ...dateTime('start'),
        otherwise: 'it is ignored',
        example: '2026-01-31T07:00Z',
        section: true,
        comment: `Period when runs can be timed and results changed, from start (included) to end (excluded).
            ISO 8601 date-times in UTC. No limit when not set.`,
    },
    end: {
        ...dateTime('end'),
        otherwise: 'it is ignored',
        example: '2026-01-31T17:00Z',
    },
    access: {
        ...oneOf(ACCESS_VALUES),
        otherwise: 'it is ignored',
        section: true,
        comment: `When runs can be timed and results changed: auto (during the period above), open (always, ignores the
            period, e.g. to correct a result) or locked (never, results are final)`,
    },
    best: {
        ...oneOf(BEST_VALUES),
        otherwise: 'the shortest time is the best',
        section: true,
        comment: `Which time is the best: shortest (a race) or longest (a slow race, the slowest participant wins). Ignored for a
            distance: the longest is the best`,
    },
    precision: {
        ...oneOf(PRECISION_VALUES),
        otherwise: 'times are in hundredths',
        section: true,
        comment: `Unit of the times: second, tenth, hundredth or thousandth (not for a distance: it is in centimetres)`,
    },
    rounding: {
        ...oneOf(ROUNDING_VALUES),
        otherwise: 'times are rounded up',
        comment: `How a time is brought to that unit: truncate, nearest (a half goes up) or up (not for a distance)`,
    },
    displayName: {
        ...displayName,
        otherwise: 'the competition and event are shown',
        section: true,
        comment: `The name shown as the title of the pages of the event (also in full screen), instead of the competition and
            event ("": those).`,
    },
    recentRuns: {
        ...whole(0),
        otherwise: 'the last 3 runs are shown',
        comment: `How many of the last runs of a line the race page shows (0: none). 3 when not set.`,
    },
    resultRows: {
        ...whole(1),
        otherwise: '5 runs are shown at once',
        comment: `How many runs of a participant the race page shows at once, the latest first (the others by scrolling).
            5 when not set.`,
    },
    rankingRows: {
        ...whole(1),
        otherwise: 'the first 5 participants are shown',
        comment: `How many participants the ranking of the live page shows, the best first (a participant who just ran is always
            shown with the participants before and after them, even among the first ones). 5 when not set.`,
    },
    highlightSeconds: {
        ...whole(0),
        otherwise: 'a participant who just ran is highlighted for 15 seconds',
        comment: `How many seconds a participant whose run just ended stays highlighted in that ranking, shown even below the
            first participants (0: never). 15 when not set.`,
    },
    highlightUntilNext: {
        ...yesNo,
        otherwise: 'a participant who just ran is highlighted for highlightSeconds',
        comment: `Or until another participant finishes a run on the same line (highlightSeconds is then ignored)`,
    },
    virtualRanking: {
        ...yesNo,
        otherwise: 'the ranking shows the best of each participant only',
        comment: `Whether, during a run, that ranking shows the participant running at the rank of their time so far (their
            virtual rank), with the clock. false when not set.`,
    },
    liveColumns: {
        ...columns((value) => columnsProblems(value, LIVE_VARIABLES)),
        otherwise: 'the usual columns are shown',
        example: rankingExample('{liveBest}'),
        comment: `The columns of that ranking (liveColumns) and of the ranking of the results page (resultsColumns), as those of
            the UDA export below: a title and a value, templates, with the variables of the UDA export and {best}, the best
            result as the page shows it; for the live page also {liveBest}: alone in a value, the best result, or during a
            run the running clock. The usual columns of the page (rank, bib, name, best result, number of runs) when not set.`,
    },
    resultsColumns: {
        ...columns((value) => columnsProblems(value, DISPLAY_VARIABLES)),
        otherwise: 'the usual columns are shown',
        example: rankingExample('{best}'),
    },
    trigger: {
        ...oneOf(TRIGGER_VALUES),
        otherwise: 'the runs are timed by the gates',
        section: true,
        comment: `What starts and finishes the runs: gates (the start and finish gates of a line) or keyboard (timed by hand,
            with the space bar of the race page, on a manual line "${MANUAL_LINE}", "${MANUAL_LINE} 2"…, one per tab)`,
    },
    triggerKey: {
        ...keyCode,
        otherwise: 'the space bar is used',
        comment: `The key that starts and finishes the runs timed by hand: the code of a key of the browser (Space, Enter, KeyA…)`,
    },
    focusFlash: {
        ...yesNo,
        otherwise: 'the page flashes when it loses the focus',
        section: true,
        comment: `While a participant is ready or running, the race page cannot be left. If it loses the focus (another window
            or tab), it alerts it until it is clicked again: focusFlash, it flashes, and the title of its tab too;
            focusSound, it beeps every second`,
    },
    focusSound: {
        ...yesNo,
        otherwise: 'the page beeps when it loses the focus',
    },
    udaHeader: {
        ...yesNo,
        otherwise: 'no header line is written',
        section: true,
        comment: `The UDA export (<competition>-<event>-uda-results.csv): one line per participant, in the columns of udaColumns,
            after a header line of their titles when udaHeader is true. Each column has a title and a value, templates:
            text with {expressions}: variables ({bib}, {name}, {firstName}, {lastName}, {category}, {status}: OK, DQ,
            DNF or DNS, {rank}, {categoryRank}, {runs}, {okRuns}, {attempts}, {bestRun}, {bestAttempt}, {minutes}, {seconds}, {fraction}, {units}, {timeMs}, {distance},
            {col("Country")}…), formulas ({minutes * 60 + seconds}, / is the whole division) and conditions
            ({if status == "OK"}…{elif status == "DQ" || status == "DNF"}…{else}…{end}). {{ and }} write a brace. The
            import format of the UDA when udaColumns is not set. udaSeparator, between the columns (a value holding it
            is quoted); udaSort, the order of the lines: variables of a participant, - before one for descending.`,
    },
    udaColumns: {
        ...columns(udaColumnsProblems),
        otherwise: 'the UDA import format is written',
        example: columnsText([{ title: 'Bib', value: '{bib}' }, { title: 'Rank', value: '{rank}' }]),
    },
    udaSeparator: {
        problem: expects('must be 1 to 5 characters, without line break nor brace', isSeparator),
        otherwise: 'a comma is used',
    },
    udaSort: {
        ...sort,
        otherwise: 'the lines are sorted by bib',
    },
};

type Name = keyof EventSettings;
/** The names of the settings, in the order of the file. */
export const SETTING_NAMES = Object.keys(SETTINGS) as Name[];
// Of any setting: what is read or sent is not known to be of its type until it is checked
const settingOf = (name: Name) => SETTINGS[name] as Setting<unknown>;
const isNullable = (name: Name) => DEFAULT_SETTINGS[name] === null;

/** A valid value as it is kept (see Kind.clean). */
function cleaned(name: Name, value: unknown): unknown {
    const { clean } = settingOf(name);
    return value === null || !clean ? value : clean(value as NonNullable<unknown>);
}

/** Whether the period ends before it starts. */
const isReversed = ({ start, end }: Pick<EventSettings, 'start' | 'end'>) =>
    start !== null && end !== null && Temporal.Instant.compare(Temporal.Instant.from(start), Temporal.Instant.from(end)) >= 0;

/** The content of config.yaml in an event folder: null without file, or when it is empty. Throws when it cannot be read. */
async function readSettingsFile(dir: string): Promise<unknown> {
    try {
        return yaml.parse(await fs.promises.readFile(path.join(dir, SETTINGS_FILE), 'utf8')) ?? null;
    } catch (error) {
        if (errorCode(error) === 'ENOENT') return null;
        throw error;
    }
}
const isMapping = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Reads config.yaml in an event folder. Missing file: default settings. A wrong setting is ignored (its default is used)
 * and listed in `problems`.
 */
export async function loadEventSettings(dir: string): Promise<{ settings: EventSettings; problems: string[] }> {
    let parsed: unknown;
    try {
        parsed = (await readSettingsFile(dir)) ?? {};
    } catch (error) {
        return { settings: { ...DEFAULT_SETTINGS }, problems: [`${SETTINGS_FILE}: cannot be read (${errorMessage(error)})`] };
    }
    if (!isMapping(parsed)) return { settings: { ...DEFAULT_SETTINGS }, problems: [`${SETTINGS_FILE}: settings must be written as "name: value" lines`] };
    return parseEventSettings(parsed, SETTINGS_FILE);
}

/**
 * The settings written as "name: value" in a YAML file (`source` names it in the problems): the default ones but those
 * set. A wrong setting is ignored (its default is used) and listed in `problems`.
 */
export function parseEventSettings(parsed: Record<string, unknown>, source: string): { settings: EventSettings; problems: string[] } {
    const read: Partial<Record<Name, unknown>> = {};
    const problems: string[] = [];
    for (const [key, written] of Object.entries(parsed)) {
        if (!Object.hasOwn(SETTINGS, key)) {
            problems.push(`${source}: unknown setting "${key}" is ignored`);
            continue;
        }
        // Nothing after the name: not set
        if (written === null) continue;
        const name = key as Name;
        const setting = settingOf(name);
        const value = setting.read ? setting.read(written) : written;
        const problem = setting.problem(value);
        if (problem) problems.push(`${source}: ${name} ${problem} (${setting.otherwise})`);
        else read[name] = cleaned(name, value);
    }
    const settings = { ...DEFAULT_SETTINGS, ...read } as EventSettings;
    if (isReversed(settings)) {
        problems.push(`${source}: start (${showDateTime(settings.start!)}) is not before end (${showDateTime(settings.end!)}), both are ignored`);
        settings.start = null;
        settings.end = null;
    }
    return { settings, problems };
}

/** Problems of settings sent by a page. Empty when they are valid: those not sent are the default ones. */
export function validateEventSettings(sent: unknown): string[] {
    if (!isMapping(sent)) return ['settings are missing'];
    const problems = SETTING_NAMES.flatMap((name) => {
        const value = sent[name];
        if (value === undefined || (value === null && isNullable(name))) return [];
        const problem = settingOf(name).problem(value);
        return problem ? [`${name} ${problem}`] : [];
    });
    const period = { start: toDateTime(sent.start, 'start'), end: toDateTime(sent.end, 'end') };
    if (isReversed(period)) problems.push('start must be before end');
    return problems;
}

/** Settings sent by a page, once valid (see validateEventSettings), as they are kept: the default ones for those not sent. */
export function normalizeEventSettings(sent: Partial<EventSettings>): EventSettings {
    return Object.fromEntries(SETTING_NAMES.map((name) => [name, cleaned(name, sent[name] ?? DEFAULT_SETTINGS[name])])) as unknown as EventSettings;
}

/** The lines of a setting in the file: its comment, then its value, or an example in a comment when it is null. */
function settingLines(name: Name, value: unknown): string[] {
    const { comment, section, example, write = JSON.stringify } = settingOf(name);
    const written = value === null ? example! : write(value as NonNullable<unknown>);
    const line = `${name}:${written.startsWith('\n') ? '' : ' '}${written}`;
    return [
        ...(section ? [''] : []),
        ...(comment ? comment.split('\n').map((part) => `# ${part.trim()}`) : []),
        value === null ? line.replace(/^/gm, '#') : line,
    ];
}

/**
 * Writes the settings to config.yaml in an event folder, creating it if needed. The file is rewritten in a
 * standard layout (comments are not kept, as for the device config.yaml); other settings it holds are kept.
 */
export async function saveEventSettings(dir: string, settings: EventSettings): Promise<void> {
    let previous: unknown = null;
    try {
        previous = await readSettingsFile(dir);
    } catch (error) {
        if (!(error instanceof yaml.YAMLParseError)) throw error;
    }
    const others = Object.entries(isMapping(previous) ? previous : {}).filter(([name]) => !Object.hasOwn(SETTINGS, name));
    const lines = [
        '# Settings of this event, also edited from the race page (saving from the page does not keep comments)',
        ...SETTING_NAMES.flatMap((name) => settingLines(name, settings[name])),
    ];
    if (others.length > 0) lines.push('', '# Other settings', yaml.stringify(Object.fromEntries(others)).trimEnd());
    await fs.promises.writeFile(path.join(dir, SETTINGS_FILE), `${lines.join('\n')}\n`, 'utf8');
}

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
