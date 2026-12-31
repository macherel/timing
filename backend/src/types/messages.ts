export type Gate = 'start' | 'finish';

/**
 * Sent to every frontend client each time a gate of a line is crossed (whether or not a run uses it).
 */
export interface RaceUpdateMessage {
    type: 'RACE_UPDATE';
    line: string;
    gate: Gate;
    deviceName: string; // The device whose button fired, "Simulator" for the simulated gates, "Keyboard" for the space bar
    timestamp: string;  // Temporal.Instant as ISO 8601, nanosecond precision
}

/** Participant of a run, as listed in the event's CSV files. */
export interface RunParticipant {
    bib: string;
    name: string;
    category: string;
}

/**
 * The timed run of a line: idle, ready (waiting for a start crossing) or running (waiting for a finish crossing).
 * In an event that measures a distance, the participant is ready with the distance typed by the operator
 * (`distanceCm`, in centimetres), until the operator says whether it is valid: there is no running state.
 * In finals, `duel` is the duel of the run (see Duel), and `waitingFor` their opponent while the run cannot start because
 * that one is not ready (the setting waitForOpponent); in a round robin, `or` is the other finalist they can meet instead.
 */
export type RunState =
    | { status: 'idle' }
    | { status: 'ready'; competition: string; event: string; participant: RunParticipant; distanceCm?: number; duel?: string; waitingFor?: { bib: string; name: string; or?: { bib: string; name: string } } }
    | { status: 'running'; competition: string; event: string; participant: RunParticipant; startedAt: string; duel?: string };

/**
 * Status of a saved run. Only `ok` runs count:
 *   invalid: the run does not count, without the participant being at fault (e.g. timing problem)
 *   dq: the participant is disqualified for this run
 */
export type RunStatus = 'ok' | 'invalid' | 'dq';

/** A finished or disqualified run, as saved in the results file. */
export interface RunResult {
    bib: string;
    name: string;
    start: string;          // Temporal.Instant as ISO 8601
    finish: string | null;  // null when the run was ended before the finish (invalidated or disqualified)
    timeMs: number | null;  // Finish - start in milliseconds, with the precision and rounding of the event settings. null when the run was ended before the finish (invalidated or disqualified), and in an event that measures a distance
    distanceCm: number | null; // The distance typed by the operator in centimetres. null in an event that measures a time
    status: RunStatus;
    computer: string | null; // The computer that timed the run, null for a run saved before this was recorded
    line: string | null;     // The line of that computer that timed the run, null for a run saved before this was recorded
    duel?: string;           // In finals, the duel of the run (the id of a Duel). Not set otherwise
}

/** A participant of the finals of an event, with their rank in the event that qualified them (1 for the best). */
export interface Finalist {
    seed: number;
    bib: string;
    name: string;
    category: string;
    forfeit: boolean; // Set aside once the finals started: they lose their duels not decided yet
}

/** A side of a duel: a finalist, not known yet (pending), or nobody (empty: the other one is exempt). */
export interface DuelSide {
    // empty: nobody, the other one is exempt; none: nobody from a duel without winner (both disqualified, or forfeit)
    kind: 'finalist' | 'pending' | 'empty' | 'none';
    seed: number | null;
    bib: string | null;
    name: string;
    forfeit: boolean;
    // Their result in the duel (ms or centimetres; dq: no valid one), then that of each run that decides a tie
    results: { value: number | null; dq: boolean }[];
    // Whether they have a run left in this duel, and it is in the current round
    canRun: boolean;
    // How many runs they are allowed in the duel so far, those that decide a tie included (null: not limited, or decided)
    allowed: number | null;
    // Qualified in this duel without a run: its winner
    qualified?: boolean;
}

/** Two finalists, the best result wins. */
export interface Duel {
    id: string; // e.g. quarterfinal-2, small-final, final, round-robin-1: written with its runs in the results file
    sides: [DuelSide, DuelSide];
    decided: boolean;
    winner: string | null; // Their bib. null until decided, or without winner (both forfeit; no valid result in a round robin)
    tieBreak: boolean; // Waiting for a run that decides a tie
}

/** A round of the finals: `of` participants (2 for the final, 4 for the semifinals…), or a duel of a round robin. */
export interface FinalsRound {
    kind: 'knockout' | 'smallFinal' | 'roundRobin';
    of: number;
    duels: Duel[];
}

/** A finalist in the ranking of the finals: no rank until it is known. For a round robin, what it is made from. */
export interface FinalsRanking {
    bib: string;
    name: string;
    rank: number | null;
    // Without a place of their own (see rankedFilter): their rank is that of the next finalist behind who has one
    unranked?: boolean;
    wins?: number;
    valid?: number;
    average?: number | null;
}

/** The finals of an event, as the pages show them. */
export interface Finals {
    source: string | null; // The event whose ranking gives the finalists
    // Why there is no bracket: no event chosen, it does not exist or is finals itself, or fewer than two finalists
    problem: 'noSource' | 'unknownSource' | 'sourceIsFinals' | 'notEnough' | null;
    // The finals have a run: the finalists no longer follow the ranking of the source
    started: boolean;
    roundRobin: boolean;
    finalists: Finalist[];
    rounds: FinalsRound[]; // In the order they are run
    current: number | null; // Index of the round being run, null when the finals are over (or without bracket)
    ranking: FinalsRanking[];
}

/** The last run a line ended, shown on the live pages until the next participant is ready on it. */
export interface LastResult {
    competition: string;
    event: string;
    result: RunResult;
    endedAt: string;
}

/** A line of this computer and its run. */
export interface LineRun {
    line: string;
    // Whether the line is enabled in config.yaml: a disabled line is listed, but never ready
    enabled: boolean;
    // Whether the line is enabled and the app listens to the devices of its start and finish (always for an enabled
    // line with simulated gates, and for the manual line)
    ready: boolean;
    // Whether it is the manual line, that times the events timed by hand, with the space bar of the race page
    manual: boolean;
    run: RunState;
    lastResult: LastResult | null;
}

/** Sent to every frontend client each time the run state of a line changes. */
export interface RunUpdateMessage {
    type: 'RUN_UPDATE';
    line: string;
    run: RunState;
}

/** Sent to every frontend client when the lines of this computer change (config.yaml). */
export interface LinesUpdateMessage {
    type: 'LINES_UPDATE';
    lines: LineRun[];
}

/** Sent to every frontend client when a run finishes or the participant is disqualified. */
export interface RunResultMessage {
    type: 'RUN_RESULT';
    line: string;
    competition: string;
    event: string;
    result: RunResult;
}

/** Sent to every frontend client when the status of a saved result changes. */
export interface ResultUpdateMessage {
    type: 'RESULT_UPDATE';
    competition: string;
    event: string;
    result: RunResult;
}

/**
 * Every message the backend pushes over the WebSocket.
 */
/** Sent to every frontend client when the settings of an event are saved from the race page. */
export interface SettingsUpdateMessage {
    type: 'SETTINGS_UPDATE';
    competition: string;
    event: string;
    settings: { measure: 'time' | 'distance'; attempts: number | null; attemptsPerDistance: number | null; minDistance: number | null; allowDistanceChange: boolean; start: string | null; end: string | null; access: 'auto' | 'open' | 'locked'; best: 'shortest' | 'longest';
        precision: 'second' | 'tenth' | 'hundredth' | 'thousandth'; rounding: 'truncate' | 'nearest' | 'up'; recentRuns: number; resultRows: number; rankingRows: number; highlightSeconds: number; highlightUntilNext: boolean; virtualRanking: boolean; liveColumns: { title: string; value: string }[] | null; resultsColumns: { title: string; value: string }[] | null; displayName: string;
        format: 'ranking' | 'finals'; finalsSource: string | null; finalists: number; finalsExcluded: string[]; smallFinal: boolean; waitForOpponent: boolean; livePortraits: boolean; bracketSeeds: 'none' | 'first' | 'all'; portraitStyle: 'creature' | 'robot' | 'animal' | 'pixel' | 'hero' | 'fruit' | 'abstract' | 'silhouette' | 'helmet' | 'crest' | 'poster' | 'neon' | 'origami' | 'astronaut' | 'medal' | 'landscape'; announcements: boolean; duelSeconds: number; winnerSeconds: number; podiumSeconds: number;
        trigger: 'gates' | 'keyboard'; triggerKey: string; focusFlash: boolean; focusSound: boolean; udaHeader: boolean; udaColumns: { title: string; value: string }[] | null; udaSeparator: string; udaSort: string };
}

/** Sent to every frontend client when files of an event were changed by the sync with another computer, or uploaded. */
export interface SyncUpdateMessage {
    type: 'SYNC_UPDATE';
    competition: string;
    event: string;
}

/** Sent to every frontend client when sponsor images changed (from a page, or copied by the sync): the pages get them again. */
export interface SponsorsUpdateMessage {
    type: 'SPONSORS_UPDATE';
}

/** Sent to every frontend client when the theme of a competition, or the general one (null), changed (from a page, or copied by the sync). */
export interface ThemeUpdateMessage {
    type: 'THEME_UPDATE';
    competition: string | null;
}

/** Sent to every frontend client when the rules of an event changed on a page of this computer (the sync sends SYNC_UPDATE). */
export interface RulesUpdateMessage {
    type: 'RULES_UPDATE';
    competition: string;
    event: string;
}

/** Sent to every frontend client when the portraits of an event changed (from a page, or copied by the sync). */
export interface PortraitsUpdateMessage {
    type: 'PORTRAITS_UPDATE';
    competition: string;
    event: string;
}

/** Sent to every frontend client when a competition or event is created from a page, or a competition locked or unlocked. */
export interface CompetitionsUpdateMessage {
    type: 'COMPETITIONS_UPDATE';
}

/**
 * Sent by the public mirror only (see mirror/server.ts), to each page when it connects and when it changes: whether the
 * computer of the competition publishes, and until when what the mirror has is up to date (null before any publication).
 */
export interface MirrorUpdateMessage {
    type: 'MIRROR_UPDATE';
    connected: boolean;
    seenAt: string | null;
}

/** Sent to every frontend client when the app is closed from a page: it stops right after. */
export interface ShutdownMessage {
    type: 'SHUTDOWN';
}

/** Sent to every frontend client when another working directory is chosen: everything the pages show changes. */
export interface WorkDirChangedMessage {
    type: 'WORK_DIR_CHANGED';
    workDir: string;
}

/** What an instance is doing, shown on the live pages of every synced computer. */
export interface Viewing {
    competition: string;
    event: string;
    // The line the race page times on (null: none)
    line: string | null;
    // alone: in finals, allowed to start without their opponent (the live pages show them)
    participant: { bib: string; name: string; alone?: boolean } | null;
}

export interface Activity {
    // Competition, event and line open on its race pages (several browsers may show different ones), with the
    // participant selected there, before they are ready (null: none)
    viewing: Viewing[];
    // Its lines, each with its run and the last run it ended
    lines: LineRun[];
}

/** An instance on the live page: this computer or a synced one. */
export interface LiveInstance extends Activity {
    id: string;
    name: string;
    self: boolean;
    // Its clock minus this computer's clock, in ms, to show its running clock right
    clockOffsetMs: number;
}

/** Sent to every frontend client when the activity of this computer or of a synced one changes. */
export interface LiveUpdateMessage {
    type: 'LIVE_UPDATE';
    instances: LiveInstance[];
}

/**
 * Messages a page sends to its backend. VIEWING: the competition and event its race page shows (null: none), the line
 * it times on and the participant selected there (null: none).
 */
export type ClientMessage = {
    type: 'VIEWING';
    competition: string | null;
    event: string | null;
    line: string | null;
    participant: { bib: string; name: string; alone?: boolean } | null;
};

export type ServerMessage =
    | LiveUpdateMessage
    | SyncUpdateMessage
    | CompetitionsUpdateMessage
    | MirrorUpdateMessage
    | SponsorsUpdateMessage
    | PortraitsUpdateMessage
    | RulesUpdateMessage
    | ThemeUpdateMessage
    | WorkDirChangedMessage
    | ShutdownMessage
    | RaceUpdateMessage
    | RunUpdateMessage
    | LinesUpdateMessage
    | RunResultMessage
    | ResultUpdateMessage
    | SettingsUpdateMessage;
