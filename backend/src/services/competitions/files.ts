import path from 'path';

/** The files of the folder of an event (<work dir>/<competition>/<event>): their names and paths. */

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
export const isSponsorsDir = (name: string) => name.toLowerCase() === SPONSORS_DIR;

/** Name of a file in a backup folder: suffixed by the name of the backup (its date), e.g. men-2026-11-05_08-03-09.csv. */
export function backupFileName(name: string, backup: string): string {
    const extension = path.extname(name);
    return `${path.basename(name, extension)}-${backup}${extension}`;
}

/** Whether a file of an event folder is written by the app (its results or their UDA export), case ignored. */
export function isResultsFileName(competition: string, event: string, name: string): boolean {
    return [resultsFileName(competition, event), udaResultsFileName(competition, event)].some((fileName) => fileName.toLowerCase() === name.toLowerCase());
}
