import { DEFAULT_SEPARATOR, DEFAULT_SORT, type UdaColumn } from './udaTemplate.js';

/**
 * The settings of an event, as the server keeps them and the pages get them. Reading and writing them in the config.yaml
 * of the event: services/eventSettings.ts.
 */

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
    // The UDA export (see udaTemplate.ts): whether it starts with a header line of the
    // titles of its columns, its columns, each with the template of its title and of its value (null: the import
    // format of the UDA), the separator of the columns, and the order of the lines (variables of a participant, - for
    // descending)
    udaHeader: boolean;
    udaColumns: UdaColumn[] | null;
    udaSeparator: string;
    udaSort: string;
}

export const MEASURE_VALUES = ['time', 'distance'] as const;
export type Measure = (typeof MEASURE_VALUES)[number];

export const PRECISION_VALUES = ['second', 'tenth', 'hundredth', 'thousandth'] as const;
export type Precision = (typeof PRECISION_VALUES)[number];

export const ROUNDING_VALUES = ['truncate', 'nearest', 'up'] as const;
export type Rounding = (typeof ROUNDING_VALUES)[number];

export const BEST_VALUES = ['shortest', 'longest'] as const;
export type Best = (typeof BEST_VALUES)[number];

export const TRIGGER_VALUES = ['gates', 'keyboard'] as const;
export type Trigger = (typeof TRIGGER_VALUES)[number];

export const ACCESS_VALUES = ['auto', 'open', 'locked'] as const;
export type Access = (typeof ACCESS_VALUES)[number];

export const FORMAT_VALUES = ['ranking', 'finals'] as const;
export type Format = (typeof FORMAT_VALUES)[number];

// The styles of the generic portraits of finalists (drawn by the frontend, from the competition and the bib)
export const PORTRAIT_STYLES = ['creature', 'robot', 'animal', 'pixel', 'hero', 'fruit', 'abstract', 'silhouette', 'helmet', 'crest', 'poster', 'neon', 'origami', 'astronaut', 'medal', 'landscape'] as const;
export type PortraitStyle = (typeof PORTRAIT_STYLES)[number];

// Where the brackets show the places of the finalists in the qualification: in none of their rounds, the first one, or all
export const BRACKET_SEEDS = ['none', 'first', 'all'] as const;
export type BracketSeeds = (typeof BRACKET_SEEDS)[number];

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

// The durations of the animations of the live page in finals, in seconds: long enough for their movements, not to block
// the race
export const MIN_ANIMATION_SECONDS = 3;
export const MAX_ANIMATION_SECONDS = 30;

// A distance in centimetres is below 1000 m
export const MAX_DISTANCE_CM = 99_999;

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

/** The settings of a type of event: those of an event but its period, access and display name, which belong to each one. */
export type EventTypeSettings = Omit<EventSettings, (typeof EVENT_ONLY_SETTINGS)[number]>;
export const EVENT_ONLY_SETTINGS = ['start', 'end', 'access', 'displayName', 'finalsExcluded'] as const;
