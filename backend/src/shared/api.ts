import type { DevicesConfig, Gate, ReportPattern } from './devicesConfig.js';
import type { EventSettings, EventTypeSettings, Measure } from './eventSettings.js';
import type { Finals, LineRun, Participant, RunResult } from './messages.js';
import type { Placement, ZoneSettings, ZonesSettings } from './sponsors.js';
import type { Theme } from './theme.js';
import type { UdaColumn, Value } from './udaTemplate.js';

/** What the API answers (see openapi.yaml), for the server that writes it and the pages that read it. */

/** GET /api/competitions/:competition/:event/finals: null for an event won by its ranking */
export interface FinalsResponse {
    finals: Finals | null;
}

/** GET /api/lines: the name of this computer and its lines */
export interface LinesResponse {
    // As written in the computer column of the results file
    computer: string;
    lines: LineRun[];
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

/** GET /api/competitions/:competition/:event/portraits: the portrait of each bib that has one, by bib */
export interface PortraitsResponse {
    portraits: { bib: string; url: string }[];
}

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

/** A sponsors folder (GET /api/sponsors/…): its images and the settings of zones set in it, and those of the wider folders */
export interface SponsorFolderContent {
    images: SponsorImage[];
    // Those of the wider folders, shown with them but changed in their own folder
    inheritedImages: (SponsorImage & { scope: 'all' | 'competition' })[];
    zones: Partial<Record<Placement, Partial<ZoneSettings>>>;
    inheritedZones: ZonesSettings;
}

/** The rules of an event, shown by the race page: a text in Markdown, or a PDF */
export type Rules = { kind: 'markdown'; text: string } | { kind: 'pdf'; size: number; url: string };

/** GET /api/competitions/:competition/:event/rules: null for none */
export interface RulesResponse {
    rules: Rules | null;
}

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

/** GET /api/config */
export interface ConfigFileResponse {
    path: string;
    modifiedAt: number | null;
    // null when the file is missing or invalid
    config: DevicesConfig | null;
    problems: string[];
    // Raw text, only sent when the file exists but is invalid
    content?: string | null;
}

/** GET /api/competitions */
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
    common: Record<string, Value>;
    lines: { bib: string; vars: Record<string, Value>; columns: Record<string, string> }[];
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

/** GET /api/theme */
export interface ThemeResponse {
    theme: Theme;
    problems: string[];
}
/** The theme of a competition: its own over the general one, whether it has its own, and the general one. */
export interface CompetitionThemeResponse extends ThemeResponse {
    own: boolean;
    general: Theme;
}
