/**
 * Messages and API payloads from the backend.
 * Keep in sync with backend/src/types/messages.ts and HardwareStatus in backend/src/services/hardwareService.ts.
 */

import type { PortraitStyle } from './race/genericPortrait';

// Where the brackets show the places of the finalists in the qualification: in none of their rounds, the first one, or all
export type BracketSeeds = 'none' | 'first' | 'all';
export const BRACKET_SEEDS: BracketSeeds[] = ['none', 'first', 'all'];

export type Gate = 'start' | 'finish';

/** A gate of a line was crossed (whether or not a run uses it) */
export interface RaceUpdateMessage {
  type: 'RACE_UPDATE';
  line: string;
  gate: Gate;
  // The device whose button fired, "Simulator" for the simulated gates
  deviceName: string;
  timestamp: string; // ISO 8601, nanosecond precision
}

/** In finals, the opponent who must be ready too before a run can start; `or`, the other one they can meet (round robin). */
export interface WaitingFor {
  bib: string;
  name: string;
  or?: { bib: string; name: string };
}

/**
 * The timed run of a line: idle, ready (waiting for a start crossing) or running (waiting for a finish crossing). In a
 * event that measures a distance, the participant is ready with the distance typed by the operator (in
 * centimetres), until it is validated, invalidated or disqualified: there is no running state.
 */
export type RunState =
  | { status: 'idle' }
  | { status: 'ready'; competition: string; event: string; participant: Participant; distanceCm?: number; duel?: string; waitingFor?: WaitingFor }
  | { status: 'running'; competition: string; event: string; participant: Participant; startedAt: string; duel?: string };

/** Only ok runs count. invalid: not the participant's fault (e.g. timing problem); dq: disqualified */
export type RunStatus = 'ok' | 'invalid' | 'dq';

/** A finished or disqualified run, as saved in <competition>/<event>/<competition>-<event>-results.csv */
export interface RunResult {
  bib: string;
  name: string;
  start: string;
  // null when the run was ended before the finish (invalidated or disqualified)
  finish: string | null;
  // null without a finish, and for a distance
  timeMs: number | null;
  // The distance typed by the operator in centimetres; null for a time. Missing from older computers
  distanceCm?: number | null;
  status: RunStatus;
  // The computer and its line that timed the run, null for a run saved before they were recorded
  computer: string | null;
  line: string | null;
  // In finals, the duel of the run (see Duel)
  duel?: string;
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

/** GET /api/competitions/:competition/:event/finals: null for an event won by its ranking */
export interface FinalsResponse {
  finals: Finals | null;
}

/** The last run a line ended, until the next participant is ready on it */
export interface LastResult {
  competition: string;
  event: string;
  result: RunResult;
  endedAt: string;
}

/** GET /api/lines: the name of this computer and its lines */
export interface LinesResponse {
  // As written in the computer column of the results file
  computer: string;
  lines: LineRun[];
}

/** A line of a computer and its run (GET /api/lines) */
export interface LineRun {
  line: string;
  // Whether the line is enabled in config.yaml: a disabled line is listed, but never ready
  enabled: boolean;
  // Whether the line is enabled and the app listens to the devices of its start and finish (always for the manual line)
  ready: boolean;
  // Whether it is the manual line, "Manuel": the line of the events timed by hand, with the space bar of the race
  // page. Missing from older computers
  manual?: boolean;
  run: RunState;
  lastResult: LastResult | null;
}

export interface RunUpdateMessage {
  type: 'RUN_UPDATE';
  line: string;
  run: RunState;
}

/** The lines of this computer changed (config.yaml) */
export interface LinesUpdateMessage {
  type: 'LINES_UPDATE';
  lines: LineRun[];
}

export interface RunResultMessage {
  type: 'RUN_RESULT';
  line: string;
  competition: string;
  event: string;
  result: RunResult;
}

export interface ResultUpdateMessage {
  type: 'RESULT_UPDATE';
  competition: string;
  event: string;
  result: RunResult;
}

export interface SettingsUpdateMessage {
  type: 'SETTINGS_UPDATE';
  competition: string;
  event: string;
  settings: EventSettings;
}

/** Files of an event were changed by the sync with another computer */
export interface SyncUpdateMessage {
  type: 'SYNC_UPDATE';
  competition: string;
  event: string;
}

/** GET /api/mirror: whether this computer publishes on the public mirror (see publishService.ts in the backend) */
export interface PublishStatus {
  enabled: boolean;
  url: string | null;
  connected: boolean;
  problem: 'unreachable' | 'notMirror' | 'key' | 'busy' | 'version' | 'refused' | 'files' | null;
  detail: string | null;
  upToDate: boolean;
  publishedAt: string | null;
}

/** GET /api/sync */
export interface SyncStatus {
  enabled: boolean;
  name: string | null;
  peers: {
    name: string;
    address: string;
    port: number;
    lastSeen: string;
    lastSyncAt: string | null;
    error: string | null;
    // Peer clock minus this computer's clock, in ms
    clockOffsetMs: number | null;
  }[];
}

/** What an instance is doing (keep in sync with backend/src/types/messages.ts) */
export interface Activity {
  // What its race pages show: competition, event, the line they time on and the participant selected there (null: none)
  viewing: { competition: string; event: string; line: string | null; participant: { bib: string; name: string; alone?: boolean } | null }[];
  // Its lines, each with its run and the last run it ended
  lines: LineRun[];
}

/** GET /api/live: this computer and the synced ones */
export interface LiveInstance extends Activity {
  id: string;
  name: string;
  self: boolean;
  // Its clock minus this computer's clock, in ms
  clockOffsetMs: number;
}

export interface LiveUpdateMessage {
  type: 'LIVE_UPDATE';
  instances: LiveInstance[];
}

/** Sponsor images changed (from a page, or copied by the sync) */
export interface SponsorsUpdateMessage {
  type: 'SPONSORS_UPDATE';
}

/** The theme of a competition, or the general one (null), changed (from a page, or copied by the sync) */
export interface ThemeUpdateMessage {
  type: 'THEME_UPDATE';
  competition: string | null;
}

/**
 * The participants of the source of finals whose category (column "category"), or the cell of another column of their
 * file, contains, starts with, ends with or is the value, case sensitive.
 */
export interface FinalsFilter {
  column: string;
  match: 'contains' | 'startsWith' | 'endsWith' | 'equals';
  value: string;
}

/** Whether a participant (their category and the cells of their file) passes a filter of the finalists (as the server). */
export function passesFinalsFilter(filter: FinalsFilter | null, participant: { category: string; columns: Record<string, string> }): boolean {
  if (!filter) return true;
  const cell = (filter.column === 'category' ? participant.category : (participant.columns[filter.column] ?? '')).trim();
  const value = filter.value.trim();
  return { contains: cell.includes(value), startsWith: cell.startsWith(value), endsWith: cell.endsWith(value), equals: cell === value }[filter.match];
}

/** The portraits of an event changed (from a page, or copied by the sync) */
export interface PortraitsUpdateMessage {
  type: 'PORTRAITS_UPDATE';
  competition: string;
  event: string;
}

/** GET /api/competitions/:competition/:event/portraits: the portrait of each bib that has one, by bib */
export interface PortraitsResponse {
  portraits: { bib: string; url: string }[];
}

/** Where a sponsor image is shown on the pages of an event: in the band at the bottom, in a column on the left or the
 * right, or in the title bar on the left or the right of the title */
export const PLACEMENTS = ['bottom', 'left', 'right', 'top-left', 'top-right'] as const;
export type Placement = (typeof PLACEMENTS)[number];

/** A sponsor image shown on the pages of an event (GET /api/competitions/:competition/:event/sponsors) */
export interface Sponsor {
  name: string;
  placement: Placement;
  url: string;
}

/** An image of a sponsors folder (GET /api/sponsors/…) */
export interface SponsorImage {
  file: string;
  placement: Placement;
  url: string;
}

/**
 * The settings of a zone of sponsors: the size of its images in pixels (their height in a row, their width in a
 * column), and, when they do not fit, the speed of their scrolling in pixels per second (0: none) and its direction
 * (forward: from right to left in a row, from bottom to top in a column; backward: the other way)
 */
export const SCROLL_DIRECTIONS = ['forward', 'backward'] as const;
export type ScrollDirection = (typeof SCROLL_DIRECTIONS)[number];
export interface ZoneSettings {
  size: number;
  speed: number;
  direction: ScrollDirection;
}
export type ZonesSettings = Record<Placement, ZoneSettings>;
// By default, a row scrolls from right to left, a column from top to bottom
const row = (size: number): ZoneSettings => ({ size, speed: 40, direction: 'forward' });
const column = (size: number): ZoneSettings => ({ size, speed: 40, direction: 'backward' });
export const DEFAULT_ZONES: ZonesSettings = { bottom: row(64), left: column(120), right: column(120), 'top-left': row(32), 'top-right': row(32) };
// The values allowed (as the backend checks them): the sizes of each zone, and the speeds
export const SPONSOR_SIZE_LIMITS: Record<Placement, { min: number; max: number }> = {
  bottom: { min: 24, max: 240 },
  left: { min: 40, max: 400 },
  right: { min: 40, max: 400 },
  'top-left': { min: 16, max: 120 },
  'top-right': { min: 16, max: 120 },
};
export const SPONSOR_SPEED_LIMITS = { min: 0, max: 400 };

/** A sponsors folder (GET /api/sponsors/…): its images and the settings of zones set in it, and those of the wider folders */
export interface SponsorFolderContent {
  images: SponsorImage[];
  // Those of the wider folders, shown with them but changed in their own folder
  inheritedImages: (SponsorImage & { scope: 'all' | 'competition' })[];
  zones: Partial<Record<Placement, Partial<ZoneSettings>>>;
  inheritedZones: ZonesSettings;
}

/** A competition or event was created from a page */
export interface CompetitionsUpdateMessage {
  type: 'COMPETITIONS_UPDATE';
}

/** From the public mirror only: whether the computer of the competition publishes, and until when its data is up to date */
export interface MirrorUpdateMessage {
  type: 'MIRROR_UPDATE';
  connected: boolean;
  seenAt: string | null;
}

/** The app was closed from a page: it stops right after */
export interface ShutdownMessage {
  type: 'SHUTDOWN';
}

/** Another working directory was chosen: everything the pages show changes */
export interface WorkDirChangedMessage {
  type: 'WORK_DIR_CHANGED';
  workDir: string;
}

/** The rules of an event changed on a page of this computer (copied by the sync: SYNC_UPDATE) */
export interface RulesUpdateMessage {
  type: 'RULES_UPDATE';
  competition: string;
  event: string;
}

/** The rules of an event, shown by the race page: a text in Markdown, or a PDF */
export type Rules = { kind: 'markdown'; text: string } | { kind: 'pdf'; size: number; url: string };

/** GET /api/competitions/:competition/:event/rules: null for none */
export interface RulesResponse {
  rules: Rules | null;
}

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

/** A gate of a line on an open device */
export interface TriggerState extends ReportPattern {
  line: string;
  gate: Gate;
  edge: 'press' | 'release';
  isMatched: boolean;
}

export interface RecentReport {
  at: string;
  reportId: number | null;
  hex: string;
  changes: string[];
  // The same changes; empty for the first report with this report ID
  bits: { byteIndex: number; bit: number; isSet: boolean }[];
}

export interface DeviceStatus {
  deviceName: string;
  path: string;
  state: 'listening' | 'failing';
  since: string;
  reportCount?: number;
  numberedReports?: boolean;
  lastReportAt?: string;
  lastReportHex?: string;
  recentReports?: RecentReport[];
  triggers?: TriggerState[];
  error?: string;
  hint?: string;
  attempts?: number;
}

/** Reports of an interface opened only for the diagnostics page (its device is not in the configuration) */
export interface MonitorStatus {
  state: 'listening' | 'failing';
  since: string;
  reportCount?: number;
  numberedReports?: boolean;
  lastReportAt?: string;
  lastReportHex?: string;
  recentReports?: RecentReport[];
  error?: string;
  hint?: string;
  attempts?: number;
}

export interface HidInterface {
  path: string;
  vendorId: string;
  productId: string;
  manufacturer: string;
  product: string;
  serialNumber: string;
  usbPort: string | null;
  interfaceNumber: number;
  usages: string[];
  osOwned: boolean;
  // usb: read over USB with libusb, because the OS HID driver does not handle it (e.g. WinUSB installed with Zadig)
  transport: 'hid' | 'usb';
  // used: an enabled line uses the device
  rules: Array<{ name: string; used: boolean; conflict: boolean }>;
  // Set while the diagnostics page asks for this device (GET /api/hardware/status?monitor=vid:pid)
  monitor?: MonitorStatus;
}

export interface HardwareStatus {
  platform: string;
  configPath: string;
  configValid: boolean;
  devices: DeviceStatus[];
  interfaces: HidInterface[];
  lastScanAt: string | null;
  unmatchedRules: string[];
}

/** config.yaml content. Keep in sync with backend/src/services/hardware/deviceConfig.ts. */
/** A button: pressed while (report[byteIndex] & mask) == value */
export interface ReportPattern {
  reportId?: number;
  byteIndex: number;
  mask: number;
  value: number;
}

/** The device button that starts or finishes a line */
export interface GateRule extends ReportPattern {
  device: string;
  // When the crossing is recorded: when the button is pressed (default) or released
  edge?: 'press' | 'release';
}

export interface LineRule {
  name: string;
  enabled: boolean;
  start: GateRule;
  finish: GateRule;
}

export interface DeviceRule {
  name: string;
  vendorId: number;
  productId: number;
  usagePage?: number;
  usage?: number;
  serialNumber?: string;
  usbPort?: string;
  logReports?: boolean;
}

export interface DevicesConfig {
  // Port of the app, used when it starts
  port?: number;
  // HTTPS port, for the other computers of the network: the HTTP port + 1 by default, false for none
  httpsPort?: number | false;
  // Sync with the computers on the local network that have the same key
  sync?: { key: string | number; name?: string };
  // The public mirror this computer publishes on
  mirror?: { url: string; key: string };
  // Hides the administration pages and the event settings until it is typed
  adminPassword?: string;
  discoveryFilter?: { usagePage: number; usage: number };
  // Missing in a file without lines
  lines?: LineRule[];
  devices: DeviceRule[];
}

/** GET /api/config */
/** GET /api/work-dir: the working directory and where it comes from */
export interface WorkDirStatus {
  workDir: string;
  // argument: --work-dir, environment: TIMING_WORK_DIR (both win over the saved one at the next start), saved: chosen
  // on the config page, default: the folder of the app
  source: 'argument' | 'environment' | 'saved' | 'default';
  // The saved directory, not found at startup (null: none)
  savedNotFound: string | null;
  settingsPath: string;
  hasConfig: boolean;
}

/** GET /api/work-dir/browse: a directory and its subdirectories */
export interface DirectoryListing {
  path: string;
  parent: string | null;
  directories: string[];
  hasConfig: boolean;
  roots: string[];
}

export interface ConfigFileResponse {
  path: string;
  modifiedAt: number | null;
  // null when the file is missing or invalid
  config: DevicesConfig | null;
  problems: string[];
  // Raw text, only sent when the file exists but is invalid
  content?: string | null;
}

/** GET /api/competitions. Keep in sync with backend/src/services/eventService.ts. */
export interface CompetitionSummary {
  name: string;
  events: string[];
  // Only when the whole competition is locked: none of its events can be changed, whatever their settings
  locked?: true;
  // Only when it is published on the public mirror
  published?: true;
  // Only on another computer than the one of the app: its first open event
  openEvent?: string;
}

/** A file of an event folder (GET /api/competitions/:competition/:event/files) */
export interface EventFile {
  name: string;
  // A participant list, the results, their UDA export, or the settings (config.yaml)
  kind: 'participants' | 'results' | 'uda' | 'settings';
  size: number;
  modified: string;
}

/** Results saved before the participants of an event changed, with the participant files of that moment. */
export interface Backup {
  // Folder name: the last change of the results saved, local YYYY-MM-DD_HH-MM-SS
  name: string;
  // That date, ISO 8601, or null when the name is not one
  date: string | null;
  // The results file first (kind results), then the participant files
  files: EventFile[];
}

export interface CompetitionsResponse {
  workDir: string;
  competitions: CompetitionSummary[];
}

export interface Participant {
  bib: string;
  name: string;
  // The Age Group column of the CSV file, empty when it has none or the cell is empty
  category: string;
}

/** GET /api/competitions/:competition/:event/participants */
/** Settings of an event, from its config.yaml (in the event folder) */
export interface EventSettings {
  // What a run measures: a time between the start and finish, or a distance typed on the race page (on the manual line,
  // in centimetres, the longest is the best; best, precision, rounding and trigger are then ignored). Missing from a
  // server of an older version
  measure?: Measure;
  // How the event is won: by the best result of each participant, or finals: duels whose winners go on, between the first
  // participants (finalists: how many) of the ranking of another event of the competition (finalsSource), without those
  // set aside (finalsExcluded, bibs; once the finals started, they forfeit), with or without a small final. Missing from
  // a server of an older version: a ranking
  format?: 'ranking' | 'finals';
  finalsSource?: string | null;
  finalists?: number;
  finalsExcluded?: string[];
  // Which participants of the source can be finalists, null for all of them
  finalsFilter?: FinalsFilter | null;
  // For finals: the finalists who have a place of their own in their ranking (null: all). Missing from an older server
  rankedFilter?: FinalsFilter | null;
  smallFinal?: boolean;
  // For finals that measure a time: a finalist can only start once their opponent is ready too
  waitForOpponent?: boolean;
  // For finals, on the live page: the portraits of the finalists in the bracket and on the lines, and the announcements on the whole
  // screen of each duel and its winner. Missing from a server of an older version
  livePortraits?: boolean;
  // For finals: the places of the finalists in the qualification beside them in the brackets, in none of their rounds,
  // the first one or all. Missing from a server of an older version: first
  bracketSeeds?: BracketSeeds;
  // The style of the generic portraits of the finalists without one. Missing from a server of an older version: creature
  portraitStyle?: PortraitStyle;
  announcements?: boolean;
  // For finals: how long the live page announces a duel and its winner, and animates the podium, in seconds. Missing from a
  // server of an older version: see ANIMATION_SECONDS
  duelSeconds?: number;
  winnerSeconds?: number;
  podiumSeconds?: number;
  // Runs allowed per participant (invalid runs do not count). null: unlimited
  attempts: number | null;
  // For a distance: runs allowed at one same distance (invalid runs do not count); a participant who used them all at a
  // distance is eliminated. null: unlimited. Missing from a server of an older version
  attemptsPerDistance?: number | null;
  // For a distance: the shortest distance a participant can try, in centimetres, suggested before the first run of the
  // line. null: no minimum. Missing from a server of an older version
  minDistance?: number | null;
  // For a distance: whether a participant can change distance before validating the last one they tried. Missing from a
  // server of an older version
  allowDistanceChange?: boolean;
  // Period when runs can be timed and results changed, from start (included) to end (excluded), as ISO 8601
  // date-times in UTC, e.g. 2026-11-05T07:00Z. null: no limit on that side
  start: string | null;
  end: string | null;
  // auto: follow the start - end period; open: always (ignores the period); locked: never (results are final)
  access: 'auto' | 'open' | 'locked';
  // Which time is the best: the shortest (a race) or the longest (a slow race, the slowest participant wins)
  best: 'shortest' | 'longest';
  // Unit of the times, and how the exact time is brought to it: truncated, to the nearest (a half goes up) or up.
  // The times of the results already have them
  precision: Precision;
  rounding: 'truncate' | 'nearest' | 'up';
  // How many of the last runs of a line the race page shows (0: none)
  recentRuns: number;
  // How many runs of a participant the race page shows at once, the latest first (missing from an older server: 5)
  resultRows?: number;
  // How many participants the ranking of the live page shows (missing from an older server: 5)
  rankingRows?: number;
  // How many seconds a participant who just ran stays highlighted in that ranking, 0: never (missing from an older
  // server: 15)
  highlightSeconds?: number;
  // Whether they stay so until another participant finishes on the same line, instead (missing from an older server: no)
  highlightUntilNext?: boolean;
  // Whether, during a run, that ranking shows the participant running at their virtual rank (missing from an older
  // server: no)
  virtualRanking?: boolean;
  // The columns of that ranking, and of the ranking of the results page, as those of the UDA export (templates of their
  // title and value); null: the usual columns (missing from an older server: those)
  liveColumns?: UdaColumn[] | null;
  resultsColumns?: UdaColumn[] | null;
  // The title of the pages of the event (also in full screen), '': the competition and event (missing from an older
  // server: none)
  displayName?: string;
  // What starts and finishes the runs: the gates of the line chosen on the race page, or the space bar (keyboard:
  // timed by hand, on the manual line of the computer)
  trigger: 'gates' | 'keyboard';
  // The key that starts and finishes the runs timed by hand: its KeyboardEvent.code (Space, Enter, KeyA…)
  triggerKey: string;
  // How the race page alerts that it lost the focus during a run: it flashes (the title of its tab too), it beeps every
  // second. Missing from a server of an older version: both
  focusFlash?: boolean;
  focusSound?: boolean;
  // The UDA export: whether it has a header line of the titles of the columns, its columns (null: the import format of the UDA), their separator, and the order of the lines
  // (variables, - for descending). Missing from a server of an older version
  udaHeader?: boolean;
  udaColumns?: UdaColumn[] | null;
  udaSeparator?: string;
  udaSort?: string;
}

export type Measure = 'time' | 'distance';

/** The settings of a type of event: those of an event but its period and access, which belong to each competition. */
export type EventTypeSettings = Omit<EventSettings, 'start' | 'end' | 'access' | 'displayName' | 'finalsExcluded'>;

/** GET /api/event-types: named settings to give an event (a copy). */
export interface EventType {
  name: string;
  settings: EventTypeSettings;
}

/** GET /api/uda-formats: the UDA export settings of an event, with its measure (the last saved first). */
export interface UdaFormat {
  competition: string;
  event: string;
  measure: Measure;
  updated: string;
  udaHeader: boolean;
  udaColumns: UdaColumn[] | null;
  udaSeparator: string;
  udaSort: string;
}

/** A column of the UDA export: the template of its title in the header line (empty: none), and of its value. */
export interface UdaColumn {
  title: string;
  value: string;
}

// Unit of the times
export type Precision = 'second' | 'tenth' | 'hundredth' | 'thousandth';

/** A name column of a participant file: one name, or the first and/or last name. */
export type NameField = 'name' | 'firstName' | 'lastName';

/** GET /api/competitions/:competition/:event/participants/editable: the participants as written in their files. */
export interface EditableParticipants {
  // The participant files, each with its name columns
  files: { name: string; nameFields: NameField[] }[];
  participants: EditableParticipant[];
}

export interface EditableParticipant extends Participant {
  file: string;
  // The name cells as written in the file (empty for the columns it does not have)
  fields: Record<NameField, string>;
  // Has runs, or is ready or running on a line: keeps their bib and cannot be removed
  timed: boolean;
}

export interface ParticipantsResponse {
  participants: Participant[];
  settings: EventSettings;
  // Ignored settings and skipped CSV rows, and why
  problems: string[];
}

/** GET /api/competitions/:competition/:event/standings: the variables of the columns of the rankings, by participant */
export interface StandingsResponse {
  // The variables of the titles
  common: Record<string, number | string | boolean>;
  lines: { bib: string; vars: Record<string, number | string | boolean>; columns: Record<string, string> }[];
}

/** GET /api/competitions/:competition/:event/results */
export interface ResultsResponse {
  results: RunResult[];
}

/** GET /api/https: the HTTPS server, for the other computers of the network. */
export interface HttpsStatus {
  port: number | null;
  problem: string | null;
  urls: string[];
  caFingerprint: string | null;
}
