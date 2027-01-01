import fs from 'fs';
import path from 'path';
import type { EventSettings } from '../../shared/eventSettings.js';
import type { Finalist, RunResult, RunStatus } from '../../shared/messages.js';
import { DISPLAY_VARIABLES, LIVE_VARIABLES, parseTemplate, templateColumns, type Value } from '../../shared/udaTemplate.js';
import { ChangeQueue, writeAtomically } from '../../utils/files.js';
import { notifyActivityChange, notifyLocalChange } from '../../utils/localChanges.js';
import { createLogger } from '../../utils/logger.js';
import { broadcastToUI } from '../../websocket/wsServer.js';
import { eventClosedReason } from '../competitions/competitionState.js';
import { listEventFiles } from '../competitions/eventFiles.js';
import { loadEventSettings } from '../competitions/eventSettings.js';
import { BACKUP_DIR, backupFileName, resultsFile, udaResultsFile, withEventPrefix } from '../competitions/files.js';
import { eventDir } from '../competitions/folders.js';
import { headerKey } from '../competitions/participants.js';
import { exportEvent, recordFinalists } from '../finals.js';
import { getLineRuns, lineStates } from '../runs/lineRuns.js';
import { resultsResetAt, writeResultsReset } from './resultsReset.js';
import {
    COLUMNS,
    nowText,
    readAllRows,
    readRows,
    type ResultRow,
    resultsText,
    rowText,
    startedBefore,
    STATUS_TEXT,
    toResult,
    toRow,
    updatedAt,
} from './rows.js';
import { participantLines } from './standings.js';
import { udaResults } from './udaExport.js';
import { errorCode } from '../../utils/unknown.js';

/**
 * The results of the events: every read and change of their results file. Each write also rewrites
 * <competition>-<event>-uda-results.csv beside it, the results in the import format of the UDA.
 * When the participants of an event change, its results are reset (see resetResults): runs started before are dropped,
 * after a backup of them (see backupResults); the results files are removed when no run is left.
 */

const log = createLogger('Results');

const changes = new ChangeQueue();

/** Changes results files (see writeRows) once the changes asked for before are made. */
export const changeResults = <T>(change: () => Promise<T>): Promise<T> => changes.run(change);

/** Once the results being written are written (before the working directory changes). */
export const writesDone = (): Promise<unknown> => changes.idle();

/** Writes the results file, then the UDA export beside it. */
export async function writeRows(file: string, rows: ResultRow[]): Promise<void> {
    const reset = await resultsResetAt(path.dirname(file));
    if (reset) {
        // Runs from before the reset are saved before they leave the file, with those not written yet (e.g. a run in
        // progress when the results were reset)
        const written = await readAllRows(file);
        const inFile = new Set(written.map(rowText));
        const all = [...written, ...rows.filter((row) => !inFile.has(rowText(row)))];
        if (all.some((row) => startedBefore(row, reset))) await backupResults(file, all, reset);
        rows = rows.filter((row) => !startedBefore(row, reset));
        if (rows.length === 0) {
            // Nothing left once saved: the results files go, until the next run
            await fs.promises.rm(file, { force: true });
            await fs.promises.rm(udaResultsFile(path.dirname(file)), { force: true });
            return;
        }
    }
    await writeAtomically(file, resultsText(rows));
    await writeUdaFile(path.dirname(file), rows);
}

async function writeUdaFile(dir: string, rows: ResultRow[]): Promise<void> {
    await writeAtomically(udaResultsFile(dir), await udaExportOf(dir, rows));
}

/** The UDA export of rows of the results file of an event folder, for its participants of the moment. */
async function udaExportOf(dir: string, rows: ResultRow[], settings?: EventSettings, problems?: string[]): Promise<string> {
    const read = await exportEvent(dir, rows, settings);
    const names = { competition: path.basename(path.dirname(dir)), event: path.basename(dir) };
    const errors: string[] = [];
    const text = udaResults(rows, read.participants, read.settings, names, errors, read.ranks, read.unranked);
    if (problems) problems.push(...errors);
    else if (errors.length > 0) log.warn(`UDA export of ${names.competition}/${names.event}: ${errors.slice(0, 5).join('; ')}`);
    return text;
}

/**
 * The variables of the templates of the columns of the rankings of the live and results pages (see participantLines),
 * for each participant of an event, with the cells of their row in their participant file, by the name of its column
 * (for col("…")); null for an unknown event. For the other computers of the network (`shownOnly`), only the cells the
 * columns of these rankings show: the file may hold others that are nobody else's business (a birth date, an e-mail…).
 */
export async function eventStandings(
    competition: string,
    event: string,
    shownOnly = false
): Promise<{ common: Record<string, Value>; lines: { bib: string; vars: Record<string, Value>; columns: Record<string, string> }[] } | null> {
    const dir = await eventDir(competition, event);
    if (!dir) return null;
    const rows = await readRows(resultsFile(dir));
    const read = await exportEvent(dir, rows);
    const { common, lines } = participantLines(rows, read.participants, read.settings, { competition, event }, read.ranks, read.unranked);
    const shownCells = shownOnly ? rankingCells(read.settings) : (_vars: Record<string, Value>, cells: Record<string, string>) => cells;
    return { common, lines: lines.map(({ bib, vars, participant }) => ({ bib, vars, columns: shownCells(vars, participant.columns) })) };
}

// The languages of the pages: the variable lang of the columns of the rankings
const PAGE_LANGUAGES = ['en', 'fr', 'de'];

/** Gives the cells of a participant that the columns of the rankings of the live and results pages read. */
function rankingCells({ liveColumns, resultsColumns }: EventSettings): (vars: Record<string, Value>, cells: Record<string, string>) => Record<string, string> {
    // The usual columns, without settings, read none
    const templates = [
        ...(liveColumns ?? []).map(({ value }) => parseTemplate(value, LIVE_VARIABLES)),
        ...(resultsColumns ?? []).map(({ value }) => parseTemplate(value, DISPLAY_VARIABLES)),
    ];
    return (vars, cells) => {
        const byKey = new Map(Object.entries(cells).map(([title, value]) => [headerKey(title), value]));
        const column = (name: string) => byKey.get(headerKey(name)) ?? '';
        const used = new Set(
            PAGE_LANGUAGES.flatMap((lang) => templates.flatMap((template) => [...templateColumns(template, { vars: { ...vars, lang }, column })])).map(headerKey),
        );
        return Object.fromEntries(Object.entries(cells).filter(([title]) => used.has(headerKey(title))));
    };
}

/**
 * The UDA export of an event with settings not saved yet (the settings page shows it while they are edited): its
 * text, and the problems of the settings and of the lines (null for an unknown event).
 */
export async function previewUdaResults(competition: string, event: string, changes: Partial<EventSettings>): Promise<{ text: string; problems: string[] } | null> {
    const dir = await eventDir(competition, event);
    if (!dir) return null;
    const { settings } = await loadEventSettings(dir);
    const merged: EventSettings = { ...settings, ...changes };
    const problems: string[] = [];
    const text = await udaExportOf(dir, await readRows(resultsFile(dir)), merged, problems);
    return { text, problems };
}

/**
 * Writes the UDA export again from the results file, e.g. when the event settings changed which time is the best.
 * Nothing is written when the event has no results file yet.
 */
export async function writeUdaResults(competition: string, event: string): Promise<void> {
    await changeResults(async () => {
        const dir = await eventDir(competition, event);
        if (!dir) return;
        const file = resultsFile(dir);
        if (!fs.existsSync(file)) return;
        await writeUdaFile(dir, await readRows(file));
    });
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A date as local YYYY-MM-DD_HH-MM-SS, valid in a file name on every system. */
function fileDate(date: Date): string {
    const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    return `${day}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

/**
 * Saves the rows of the results file, their UDA export and the participant files of the moment, to a folder of the backup folder named
 * by the date of the last change of the results (local YYYY-MM-DD_HH-MM-SS), before the runs started before the reset
 * leave it, unless every one of these is in a backup already (e.g. the one copied from the computer that reset the
 * results). A backup of that name is kept: the new one gets a -2, -3... suffix. Each file is suffixed by the name of
 * the backup, and the participant files prefixed by <competition>-<event>- as the results files, e.g.
 * CFM26-100m-men-2026-11-05_08-03-09.csv. Returns the path of the backup, or null.
 */
async function backupResults(file: string, rows: ResultRow[], reset: Temporal.Instant): Promise<string | null> {
    const dir = path.dirname(file);
    const dropped = rows.filter((row) => startedBefore(row, reset));
    const backupDir = path.join(dir, BACKUP_DIR);
    const saved = new Set<string>();
    for (const entry of await fs.promises.readdir(backupDir, { withFileTypes: true }).catch(() => [])) {
        if (!entry.isDirectory()) continue;
        for (const row of await readAllRows(path.join(backupDir, entry.name, backupFileName(path.basename(file), entry.name)))) {
            saved.add(rowText(row));
        }
    }
    if (dropped.every((row) => saved.has(rowText(row)))) return null;

    await fs.promises.mkdir(backupDir, { recursive: true });
    const modified = (await fs.promises.stat(file).catch(() => null))?.mtime ?? new Date();
    let backup = '';
    for (let n = 1; !backup; n++) {
        const candidate = path.join(backupDir, n === 1 ? fileDate(modified) : `${fileDate(modified)}-${n}`);
        try {
            await fs.promises.mkdir(candidate);
            backup = candidate;
        } catch (error) {
            if (errorCode(error) !== 'EEXIST') throw error;
        }
    }
    // Each file is suffixed by the name of the backup, its date
    const suffixed = (fileName: string) => backupFileName(fileName, path.basename(backup));
    for (const participants of (await listEventFiles(dir)).filter((f) => f.kind === 'participants')) {
        // Prefixed as the results files, e.g. CFM26-100m-men-2026-11-05_08-03-09.csv
        const name = withEventPrefix(path.basename(path.dirname(dir)), path.basename(dir), participants.name);
        await fs.promises.copyFile(path.join(dir, participants.name), path.join(backup, suffixed(name)));
    }
    await fs.promises.writeFile(path.join(backup, suffixed(path.basename(file))), resultsText(rows));
    // The UDA export of these results, for these participants
    await fs.promises.writeFile(path.join(backup, suffixed(path.basename(udaResultsFile(dir)))), await udaExportOf(dir, rows));
    log.info(`Results, their UDA export and participants saved to ${backup}`);
    return backup;
}

/**
 * Resets the results of an event, when its participants changed: runs started before now are dropped, on every
 * synced computer (see RESULTS_RESET_FILE), after a backup of them. The results file and its UDA export are removed
 * when no run is left (they come back with the next run).
 */
export async function resetResults(competition: string, event: string): Promise<void> {
    await changeResults(async () => {
        const dir = await eventDir(competition, event);
        if (!dir) return;
        await writeResultsReset(dir, Temporal.Now.instant());
        const file = resultsFile(dir);
        if (fs.existsSync(file)) await writeRows(file, await readRows(file));
        log.info(`Results of ${competition} / ${event} reset.`);
    });
    await forgetMissingResults(competition, event);
}

/**
 * Forgets the last results of the lines that are not in the results file of their event any more (dropped by a reset, or
 * the file was removed or changed by hand): the live pages would still show them.
 */
export async function forgetMissingResults(competition: string, event: string): Promise<void> {
    // Those of this moment: their run is written, or about to be, before the file is read here
    const shown = [...lineStates.values()].flatMap((state) => {
        const last = state.lastResult;
        return last && last.competition === competition && last.event === event ? [{ state, last }] : [];
    });
    if (shown.length === 0) return;
    await changeResults(async () => {
        const dir = await eventDir(competition, event);
        const rows = dir ? await readRows(resultsFile(dir)) : [];
        const missing = shown.filter(
            ({ state, last }) => state.lastResult === last && !rows.some((row) => row.bib === last.result.bib && row.start === last.result.start)
        );
        if (missing.length === 0) return;
        for (const { state } of missing) state.lastResult = null;
        broadcastToUI({ type: 'LINES_UPDATE', lines: getLineRuns() });
        notifyActivityChange();
    });
}

/**
 * Drops from the results file the runs started before its last reset, after a copy in its backup folder (when the
 * reset comes from another computer). Returns whether the file changed.
 */
export async function applyResultsReset(competition: string, event: string): Promise<boolean> {
    const changed = await changeResults(async () => {
        const dir = await eventDir(competition, event);
        if (!dir) return false;
        const file = resultsFile(dir);
        const all = await readAllRows(file);
        const rows = await readRows(file);
        if (rows.length === all.length) return false;
        await writeRows(file, rows);
        return true;
    });
    await forgetMissingResults(competition, event);
    return changed;
}

export function saveResult(competition: string, event: string, result: RunResult, finalists: Finalist[] | null): Promise<void> {
    return changeResults(async () => {
        const dir = await eventDir(competition, event);
        if (!dir) {
            log.error(`Cannot save the result of ${result.bib}: ${competition} / ${event} no longer exists.`);
            return;
        }
        const file = resultsFile(dir);
        // From its first run, the finals keep their finalists
        if (result.duel && finalists) await recordFinalists(dir, finalists);
        await writeRows(file, [...(await readRows(file)), toRow(result)]);
        log.info(`Result saved to ${file}`);
        notifyLocalChange(competition, event);
    }).catch((error) => log.error(`Cannot save the result of ${result.bib}:`, error));
}

/**
 * Changes the status of a saved run (OK, invalid or DQ). The run is identified by its bib and start instant
 * together, as several participants can share a start (e.g. started at once).
 * A run ended before the finish has no time, so it cannot become OK. Other rows are kept as they are.
 */
export async function setResultStatus(
    competition: string,
    event: string,
    bib: string,
    start: string,
    status: RunStatus
): Promise<{ result: RunResult } | { status: 404 | 409; problem: string }> {
    return changeResults(async () => {
        const dir = await eventDir(competition, event);
        if (!dir) return { status: 404 as const, problem: 'Unknown competition or event.' };

        const { settings } = await loadEventSettings(dir);
        const closed = await eventClosedReason(dir, settings);
        if (closed) return { status: 409 as const, problem: `${competition} / ${event} is closed: ${closed}.` };

        const file = resultsFile(dir);
        const rows = await readRows(file);
        const row = rows.find((r) => r.bib === bib && r.start === start);
        const current = row && toResult(row, settings);
        if (!row || !current) return { status: 404 as const, problem: 'This result is not in the results file any more.' };
        if (status === 'ok' && settings.measure === 'distance' && current.distanceCm === null) {
            return { status: 409 as const, problem: 'This run has no distance.' };
        }
        if (status === 'ok' && settings.measure === 'time' && current.timeMs === null) {
            return { status: 409 as const, problem: 'This run was ended before the finish: it has no time.' };
        }

        row.status = STATUS_TEXT[status];
        row.updated = nowText();
        await writeRows(file, rows);
        notifyLocalChange(competition, event);
        // The live pages show the last run ended on each line: keep its status right
        for (const state of lineStates.values()) {
            const last = state.lastResult;
            if (last?.competition === competition && last.event === event && last.result.bib === bib && last.result.start === start) {
                state.lastResult = { ...last, result: { ...last.result, status } };
                notifyActivityChange();
            }
        }
        const result = { ...current, status };
        log.info(`Run of ${result.bib} ${result.name} started at ${start} set to ${STATUS_TEXT[status]}.`);
        broadcastToUI({ type: 'RESULT_UPDATE', competition, event, result });
        return { result };
    });
}

/**
 * Every result of an event, oldest first, with times measured by its settings. Empty when there is no results file
 * yet.
 */
export async function loadResults(competition: string, event: string): Promise<RunResult[] | null> {
    const dir = await eventDir(competition, event);
    if (!dir) return null;
    const { settings } = await loadEventSettings(dir);
    return (await readRows(resultsFile(dir))).map((row) => toResult(row, settings)).filter((result) => result !== null);
}

/** Every line of an event's results file, as written. null when the event does not exist. */
export async function readResultRows(competition: string, event: string): Promise<ResultRow[] | null> {
    const dir = await eventDir(competition, event);
    return dir ? readRows(resultsFile(dir)) : null;
}

/**
 * Merges lines from another computer into an event's results file: a line it does not have is added, a line it
 * has (same bib and start) is replaced when the other one was changed later. Returns whether the file changed.
 * The event folder must exist.
 */
export async function mergeResultRows(competition: string, event: string, remoteRows: ResultRow[]): Promise<boolean> {
    return changeResults(async () => {
        const dir = await eventDir(competition, event);
        if (!dir) return false;
        const file = resultsFile(dir);
        const rows = await readRows(file);
        const byKey = new Map(rows.map((row, index) => [`${row.bib}\n${row.start}`, index]));
        // Runs from before the reset, from a computer that did not get it yet, are not taken back
        const reset = await resultsResetAt(dir);

        let changed = false;
        for (const sent of remoteRows) {
            const remote = Object.fromEntries(COLUMNS.map((column) => [column, String(sent[column] ?? '')])) as ResultRow;
            if (reset && startedBefore(remote, reset)) continue;
            const index = byKey.get(`${remote.bib}\n${remote.start}`);
            if (index === undefined) {
                byKey.set(`${remote.bib}\n${remote.start}`, rows.length);
                rows.push({ ...remote });
                changed = true;
            } else if (Temporal.Instant.compare(updatedAt(remote), updatedAt(rows[index])) > 0) {
                rows[index] = { ...remote };
                changed = true;
            }
        }
        if (!changed) return false;

        // Oldest run first, as when they are timed on one computer
        rows.sort((a, b) => {
            try {
                return Temporal.Instant.compare(Temporal.Instant.from(a.start), Temporal.Instant.from(b.start));
            } catch {
                return a.start.localeCompare(b.start);
            }
        });
        await writeRows(file, rows);
        return true;
    });
}
