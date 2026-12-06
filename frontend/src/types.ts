/**
 * Messages and API payloads from the backend.
 * Keep in sync with backend/src/types/messages.ts and HardwareStatus in backend/src/services/hardwareService.ts.
 */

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

/**
 * The timed run of a line: idle, ready (waiting for a start crossing) or running (waiting for a finish crossing). In a
 * event that measures a distance, the participant is ready with the distance typed by the operator (in
 * centimetres), until it is validated, invalidated or disqualified: there is no running state.
 */
export type RunState =
  | { status: 'idle' }
  | { status: 'ready'; competition: string; event: string; participant: Participant; distanceCm?: number }
  | { status: 'running'; competition: string; event: string; participant: Participant; startedAt: string };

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
  viewing: { competition: string; event: string; line: string | null; participant: { bib: string; name: string } | null }[];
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

/** The app was closed from a page: it stops right after */
export interface ShutdownMessage {
  type: 'SHUTDOWN';
}

/** Another working directory was chosen: everything the pages show changes */
export interface WorkDirChangedMessage {
  type: 'WORK_DIR_CHANGED';
  workDir: string;
}

export type ServerMessage =
  | LiveUpdateMessage
  | SyncUpdateMessage
  | CompetitionsUpdateMessage
  | SponsorsUpdateMessage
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
  // Sync with the computers on the local network that have the same key
  sync?: { key: string | number; name?: string };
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
export type EventTypeSettings = Omit<EventSettings, 'start' | 'end' | 'access' | 'displayName'>;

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
