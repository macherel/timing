import fs from 'fs';
import os from 'os';
import path from 'path';
import { createLogger, errorMessage } from './logger.js';
import { errorCode } from './unknown.js';

const log = createLogger('WorkDir');

/**
 * Where the working directory comes from:
 *   argument:    the --work-dir <dir> command line argument
 *   environment: the TIMING_WORK_DIR environment variable
 *   saved:       chosen from the config page, kept in the settings file of the user (see SETTINGS_PATH)
 *   default:     the TIMING_DEFAULT_WORK_DIR environment variable (the packaged launchers: data beside them), or the
 *                directory the process was started from
 */
export type WorkDirSource = 'argument' | 'environment' | 'saved' | 'default';

/**
 * The settings of the user, outside the app folder, so they survive a restart and an update of the app (a new
 * package unpacked elsewhere, or over the old one): %APPDATA%\cfm-timing on Windows, ~/Library/Application Support
 * on macOS, $XDG_CONFIG_HOME or ~/.config elsewhere. TIMING_SETTINGS_FILE chooses another file (the tests).
 */
export const SETTINGS_PATH = path.resolve(process.env.TIMING_SETTINGS_FILE || path.join(userConfigDir(), 'cfm-timing', 'settings.json'));

/** The folder of the settings of the user (see SETTINGS_PATH): the profile of the app window goes there too. */
export function userSettingsDir(): string {
    return path.dirname(SETTINGS_PATH);
}

function userConfigDir(): string {
    if (process.platform === 'win32') return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support');
    return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

interface Settings {
    workDir?: string;
}

function readSettings(): Settings {
    try {
        const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) {
        if (errorCode(error) !== 'ENOENT') log.error(`${SETTINGS_PATH} cannot be read, ignored: ${errorMessage(error)}`);
        return {};
    }
}

/** Writes the settings to a temporary file first, so a crash never leaves a half-written file. */
function writeSettings(settings: Settings): void {
    fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true });
    const tempPath = `${SETTINGS_PATH}.tmp`;
    fs.writeFileSync(tempPath, `${JSON.stringify(settings, null, 2)}\n`);
    fs.renameSync(tempPath, SETTINGS_PATH);
}

/** The directory saved from the config page, or null. */
function savedWorkDir(): string | null {
    const dir = readSettings().workDir;
    return typeof dir === 'string' && path.isAbsolute(dir) ? dir : null;
}

const defaultDir = () => path.resolve(process.env.TIMING_DEFAULT_WORK_DIR || process.cwd());

// A saved directory not found at startup (e.g. on a USB stick that is not plugged in): the default one is used
let savedNotFound: string | null = null;

/**
 * Directory holding the runtime files (config.yaml and the competition folders), chosen in this order: the
 * --work-dir argument, TIMING_WORK_DIR, the directory saved from the config page (when it exists), then
 * TIMING_DEFAULT_WORK_DIR or the directory the process was started from. A relative path is resolved against the
 * directory the process was started from.
 */
function initialWorkDir(): { dir: string; source: WorkDirSource } {
    const argument = argValue('--work-dir');
    if (argument) return { dir: path.resolve(argument), source: 'argument' };
    if (process.env.TIMING_WORK_DIR) return { dir: path.resolve(process.env.TIMING_WORK_DIR), source: 'environment' };
    const saved = savedWorkDir();
    if (saved && fs.existsSync(saved)) return { dir: saved, source: 'saved' };
    savedNotFound = saved;
    return { dir: defaultDir(), source: 'default' };
}

let { dir: workDir, source } = initialWorkDir();

/** The working directory in use (absolute). It changes when another one is chosen from the config page. */
export function getWorkDir(): string {
    return workDir;
}

/** Absolute path of a file in the working directory. */
export function workDirPath(fileName: string): string {
    return path.join(workDir, fileName);
}

/**
 * Where the working directory comes from, and the saved directory not found at startup (null: none). A directory
 * given by --work-dir or TIMING_WORK_DIR wins over the saved one at the next start.
 */
export function workDirInfo(): { workDir: string; source: WorkDirSource; savedNotFound: string | null; settingsPath: string } {
    return { workDir, source, savedNotFound, settingsPath: SETTINGS_PATH };
}

/** Uses another working directory from now on, and saves it for the next starts. */
export function setWorkDir(dir: string): void {
    writeSettings({ ...readSettings(), workDir: dir });
    workDir = dir;
    // --work-dir and TIMING_WORK_DIR still win at the next start
    if (source !== 'argument' && source !== 'environment') source = 'saved';
    savedNotFound = null;
    log.info(`Now using ${workDir} (saved in ${SETTINGS_PATH})`);
}

/**
 * Logs the working directory in use, and an error when it is not a directory.
 * A missing directory is fine: saving from the config page creates it, and the files are picked up then.
 */
export function checkWorkDir(): void {
    if (savedNotFound) log.warn(`The directory saved in ${SETTINGS_PATH}, ${savedNotFound}, is not found: using ${workDir}.`);
    log.info(`Using ${workDir}`);
    if (!fs.existsSync(workDir)) {
        log.info(`${workDir} does not exist yet. It will be created when the configuration is saved.`);
    } else if (!fs.statSync(workDir).isDirectory()) {
        log.error(`${workDir} is not a directory.`);
    }
}

/** The value of a command line option, e.g. argValue('--port') for "--port 8080" or "--port=8080". */
export function argValue(name: string): string | undefined {
    const index = process.argv.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
    if (index < 0) return undefined;
    const arg = process.argv[index];
    return arg === name ? process.argv[index + 1] : arg.slice(name.length + 1);
}
