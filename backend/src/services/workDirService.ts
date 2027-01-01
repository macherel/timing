import fs from 'fs';
import path from 'path';
import { HttpError } from '../utils/httpError.js';
import { createLogger, errorMessage } from '../utils/logger.js';
import { getWorkDir, setWorkDir, workDirInfo } from '../utils/workDir.js';
import { broadcastToUI } from '../websocket/wsServer.js';
import { useWorkDirConfig } from './hardwareService.js';
import { writesDone } from './results/eventResults.js';
import { forgetLines, isAnyRunActive } from './runs/lineRuns.js';
import { errorCode } from '../utils/unknown.js';

const log = createLogger('WorkDir');

/** The working directory, where it comes from, and whether it holds a config.yaml. */
export function getWorkDirStatus() {
    const info = workDirInfo();
    return { ...info, hasConfig: fs.existsSync(path.join(info.workDir, 'config.yaml')) };
}

/**
 * Uses another working directory: its config.yaml (lines, devices, sync, administration password) and its
 * competitions, at once and at the next starts (see setWorkDir). Refused while a participant is ready or running on a
 * line, as their run belongs to the current directory. A missing directory is created when `create` is true.
 * The port of the server is still the one read at startup.
 */
export async function changeWorkDir(requested: unknown, create: unknown): Promise<ReturnType<typeof getWorkDirStatus>> {
    if (typeof requested !== 'string' || requested.trim() === '') throw new HttpError(400, 'The directory is missing.');
    const dir = requested.trim();
    if (!path.isAbsolute(dir)) throw new HttpError(400, `${dir} is not an absolute path.`);
    const target = path.resolve(dir);
    if (isAnyRunActive()) throw new HttpError(409, 'A participant is ready or running on a line.', 'runActive');

    if (!fs.existsSync(target)) {
        if (create !== true) throw new HttpError(404, `${target} does not exist.`, 'notFound');
        try {
            await fs.promises.mkdir(target, { recursive: true });
        } catch (error) {
            throw new HttpError(400, `${target} cannot be created: ${errorMessage(error)}`);
        }
    }
    if (!fs.statSync(target).isDirectory()) throw new HttpError(400, `${target} is not a directory.`);
    try {
        await fs.promises.access(target, fs.constants.R_OK | fs.constants.W_OK);
    } catch {
        throw new HttpError(400, `${target} cannot be written.`);
    }

    // The results being written go to the current directory
    await writesDone();
    const previous = getWorkDir();
    try {
        setWorkDir(target);
    } catch (error) {
        throw new HttpError(500, `The directory cannot be saved: ${errorMessage(error)}`);
    }
    if (target !== previous) {
        log.info(`Working directory changed from ${previous} to ${target}.`);
        forgetLines();
        await useWorkDirConfig();
        broadcastToUI({ type: 'WORK_DIR_CHANGED', workDir: target });
    }
    return getWorkDirStatus();
}

/**
 * The subdirectories of a directory (the working directory when none is given), to choose a working directory: its
 * parent (null at the root), its subdirectories (hidden ones left out), whether it holds a config.yaml, and the
 * drives on Windows.
 */
export async function browseDirectory(requested: unknown) {
    const dir = path.resolve(typeof requested === 'string' && requested.trim() !== '' ? requested.trim() : getWorkDir());
    let entries: fs.Dirent[];
    try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (error) {
        throw new HttpError(errorCode(error) === 'ENOENT' ? 404 : 400, `${dir} cannot be read: ${errorMessage(error)}`, errorCode(error) === 'ENOENT' ? 'notFound' : undefined);
    }
    const parent = path.dirname(dir);
    return {
        path: dir,
        parent: parent === dir ? null : parent,
        directories: entries
            .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
            .map((entry) => entry.name)
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
        hasConfig: entries.some((entry) => entry.isFile() && entry.name === 'config.yaml'),
        roots: process.platform === 'win32' ? windowsDrives() : ['/'],
    };
}

/**
 * Creates the folder `name` in the directory `parent` (absolute), to choose it as the working directory. Returns its
 * path. 409 when it already exists.
 */
export async function createDirectory(parent: unknown, name: unknown): Promise<string> {
    if (typeof parent !== 'string' || !path.isAbsolute(parent.trim())) throw new HttpError(400, 'The parent directory must be an absolute path.');
    const folder = typeof name === 'string' ? name.trim() : '';
    if (folder === '' || folder === '.' || folder === '..' || /[\\/:*?"<>|\x00-\x1f]/.test(folder)) {
        throw new HttpError(400, `"${folder}" is not a valid folder name.`);
    }
    const dir = path.join(path.resolve(parent.trim()), folder);
    try {
        await fs.promises.mkdir(dir);
    } catch (error) {
        if (errorCode(error) === 'EEXIST') throw new HttpError(409, `${dir} already exists.`);
        throw new HttpError(errorCode(error) === 'ENOENT' ? 404 : 400, `${dir} cannot be created: ${errorMessage(error)}`, errorCode(error) === 'ENOENT' ? 'notFound' : undefined);
    }
    log.info(`${dir} created.`);
    return dir;
}

function windowsDrives(): string[] {
    return [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => `${letter}:\\`).filter((drive) => fs.existsSync(drive));
}
