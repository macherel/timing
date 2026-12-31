import fs from 'fs';
import path from 'path';
import type { Finalist, Gate, LastResult, LineRun, RunResult, RunState, RunStatus } from '../types/messages.js';
import { getLines, isLine, isLineEnabled, isLineReady, isManualLine, MANUAL_LINE, onLinesChange } from './lines.js';
import { broadcastToUI } from '../websocket/wsServer.js';
import { createLogger } from '../utils/logger.js';
import { isUsbScanInProgress, waitForUsbScan } from './hardware/usbHid.js';
import { notifyActivityChange, notifyLocalChange } from '../utils/localChanges.js';
import { computerName } from '../utils/computerName.js';
import { listEventFiles } from './eventFiles.js';
import { getLive } from './syncService.js';
import { exportEvent, chooseRunDuel, finalsOfEvent, finalsRunDuels, recordFinalists } from './finals.js';
import {
    DEFAULT_SETTINGS,
    eventClosedReason,
    eventDir,
    loadEventSettings,
    parseCsv,
    BACKUP_DIR,
    backupFileName,
    withEventPrefix,
    headerKey,
    resultsFile,
    resultsResetAt,
    udaResultsFile,
    writeResultsReset,
    type EventSettings,
    type ExportParticipant,
    type Participant,
    type Precision,
} from './competitionService.js';

import {
    compareValues,
    DEFAULT_SEPARATOR,
    DEFAULT_SORT,
    csvCell,
    defaultColumns,
    DISPLAY_VARIABLES,
    HEADER_VARIABLES,
    LINE_VARIABLES,
    LIVE_VARIABLES,
    parseSort,
    parseTemplate,
    renderTemplate,
    templateColumns,
    TemplateError,
    udaColumnsProblems,
    type UdaColumn,
    type Value,
} from './udaTemplate.js';

const log = createLogger('Run');

/**
 * Timed runs, one at a time on each line (see lines.ts):
 *   idle → ready (a participant is announced) → running (first start crossing of the line) → idle (first finish
 *   crossing of the line, the result is appended to <competition>/<event>/<competition>-<event>-results.csv) or idle
 *   (cancelled, nothing saved).
 * In an event that measures a distance, there is no crossing, and its runs are on the manual line:
 *   idle → ready (a participant is announced with the distance typed by the operator) → idle (the operator says
 *   whether the distance is valid, invalid or disqualified: the result is saved) or idle (cancelled, nothing saved).
 * Each write of the results file also rewrites <competition>-<event>-uda-results.csv beside it, the results in the
 * import format of the UDA.
 * When the participants of an event change, its results are reset (see resetResults): runs started before are
 * dropped, after a backup of them (see backupResults); the results files are removed when no run is left.
 */

interface LineState {
    run: RunState;
    // The last run ended on the line, shown on the live pages until the next participant is ready on it
    lastResult: LastResult | null;
    // The last result dropped when a participant got ready on the line: shown again if their run is cancelled
    hiddenResult: LastResult | null;
    // How the run in progress is measured, from the settings of its event when the participant got ready
    timeRule: MeasureRule;
    // When the participant got ready: the start of a distance run, as there is no start crossing
    readyAt: string | null;
    // In finals, the finalists when the participant got ready: written with the first run (see recordFinalists)
    finalists: Finalist[] | null;
    // In finals that measure a time, the opponents the participant ready can meet (two at first in a round robin): the
    // one of their duel is that of run.duel. null otherwise
    opponents: Opponents | null;
}

interface Opponents {
    // Whether the opponent must be ready too before the run can start (the setting waitForOpponent)
    required: boolean;
    duels: { duel: string; bib: string; name: string }[];
    // The computer and line where the opponent was last seen ready or running in the duel
    lane: { instance: string; line: string } | null;
    // Whether they had their run in the duel: nobody to wait for any more
    finished: boolean;
}

const lineStates = new Map<string, LineState>();

function stateOf(line: string): LineState {
    let state = lineStates.get(line);
    if (!state) {
        state = { run: { status: 'idle' }, lastResult: null, hiddenResult: null, timeRule: DEFAULT_SETTINGS, readyAt: null, finalists: null, opponents: null };
        lineStates.set(line, state);
    }
    return state;
}

// A line removed from config.yaml loses its run: no crossing can reach it any more. The pages are told about the
// lines and whether they are ready
onLinesChange(() => {
    const lines = getLines();
    for (const [line, state] of lineStates) {
        if (lines.includes(line) || isManualLine(line)) continue;
        if (state.run.status !== 'idle') {
            log.warn(`Line "${line}" is no longer in config.yaml: the run of ${state.run.participant.bib} ${state.run.participant.name} is dropped.`);
        }
        lineStates.delete(line);
    }
    broadcastToUI({ type: 'LINES_UPDATE', lines: getLineRuns() });
    notifyActivityChange();
});

/**
 * The lines listed: those of config.yaml, then the manual lines, "Manuel" and the others that have a run or a last
 * result (a tab of the race page uses a manual line before it is listed), or are among `open`.
 */
function listedLines(open: string[] = []): string[] {
    const used = [...lineStates].filter(([, state]) => state.run.status !== 'idle' || state.lastResult !== null).map(([line]) => line);
    const manual = [...new Set([...used, ...open])]
        .filter((line) => line !== MANUAL_LINE && isManualLine(line))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return [...getLines(), ...manual];
}

/**
 * Every line with its run and last result, in the order of config.yaml, then the manual lines: those used, and those of
 * `open` (the lines the race pages show, for the live pages).
 */
export function getLineRuns(open: string[] = []): LineRun[] {
    return listedLines(open).map((line) => {
        const { run, lastResult } = stateOf(line);
        return { line, enabled: isLineEnabled(line), ready: isLineReady(line), manual: isManualLine(line), run, lastResult };
    });
}

/** The run of a line, null for an unknown line. */
export function getRunState(line: string): RunState | null {
    return isLine(line) ? stateOf(line).run : null;
}

/** Whether a participant is ready or running on a line: a crossing can come at any time. */
export function isAnyRunActive(): boolean {
    return [...lineStates.values()].some((state) => state.run.status !== 'idle');
}

function setRun(line: string, next: RunState): void {
    const listed = listedLines().includes(line);
    const state = stateOf(line);
    state.run = next;
    if (next.status === 'ready' && state.lastResult) {
        state.hiddenResult = state.lastResult;
        state.lastResult = null;
    }
    // A manual line used, or left without run nor last result: the pages get the list of the lines
    if (listed !== listedLines().includes(line)) broadcastToUI({ type: 'LINES_UPDATE', lines: getLineRuns() });
    broadcastToUI({ type: 'RUN_UPDATE', line, run: next });
    notifyActivityChange();
    refreshDuelStarts();
}

/**
 * In finals, whether the participants ready here can start, worked out each time a line of this computer or of a synced
 * one changes: their opponent is ready or running too, or had their run meanwhile. An opponent who is no longer ready, or
 * whose run was cancelled or invalid, is waited for again.
 * In a round robin, whose duels are run in any order, a participant ready without opponent joins the duel with the other
 * finalist once that one is ready.
 */
export function refreshDuelStarts(): void {
    for (const [line, { run, opponents, readyAt }] of lineStates) {
        const current = run.status === 'ready' ? opponents?.duels.find(({ duel }) => duel === run.duel) : undefined;
        if (run.status !== 'ready' || !opponents || !current) continue;
        const lanes = getLive().flatMap((instance) => instance.lines.map((lane) => ({ instance: instance.id, ...lane })));
        const laneOf = (bib: string) =>
            lanes.find(
                ({ run: other }) =>
                    other.status !== 'idle' && other.competition === run.competition && other.event === run.event && other.participant.bib === bib
            );
        // In this duel, or still waiting for anyone: they will join it
        const meets = ({ duel, bib }: { duel: string; bib: string }) => {
            const other = laneOf(bib)?.run;
            return other !== undefined && other.status !== 'idle' && (other.duel === duel || (other.status === 'ready' && other.waitingFor?.or !== undefined));
        };
        const { waitingFor, ...free } = run;

        if (!opponents.finished && !opponents.lane && !meets(current)) {
            const next = opponents.duels.find((other) => other !== current && meets(other));
            if (next) {
                // Its change of run works this out again, for the new duel
                setRun(line, { ...free, duel: next.duel, ...(opponents.required ? { waitingFor: { bib: next.bib, name: next.name, or: { bib: current.bib, name: current.name } } } : {}) });
                return;
            }
        }

        const lane = laneOf(current.bib);
        const active = lane && lane.run.status !== 'idle' && lane.run.duel === current.duel ? lane : null;
        if (active) {
            opponents.lane = { instance: active.instance, line: active.line };
        } else if (opponents.lane) {
            // The last result of a line is dropped when a participant gets ready on it: this one is of the run just ended
            const { instance, line: at } = opponents.lane;
            const last = lanes.find((other) => other.instance === instance && other.line === at)?.lastResult?.result;
            opponents.finished = last?.bib === current.bib && last.duel === current.duel && countsAsAttempt(last);
            opponents.lane = null;
        } else if (!opponents.finished && readyAt) {
            // Disqualified without a run (absent) since this one got ready, on any line: nobody to wait for any more
            opponents.finished = lanes.some(
                ({ lastResult: last }) =>
                    last?.competition === run.competition &&
                    last.event === run.event &&
                    last.result.bib === current.bib &&
                    last.result.duel === current.duel &&
                    countsAsAttempt(last.result) &&
                    Date.parse(last.endedAt) >= Date.parse(readyAt)
            );
        }
        const waits = opponents.required && !active && !opponents.finished;
        if (waits === (waitingFor !== undefined)) continue;
        const or = opponents.duels.find((other) => other !== current);
        setRun(line, waits ? { ...free, waitingFor: { bib: current.bib, name: current.name, ...(or ? { or: { bib: or.bib, name: or.name } } : {}) } } : free);
        return;
    }
}

/** Lets the participants ready in an event start without their opponent, when its settings do not ask for it any more. */
export async function releaseDuelStarts(competition: string, event: string): Promise<void> {
    const dir = await eventDir(competition, event);
    if (!dir || (await loadEventSettings(dir)).settings.waitForOpponent) return;
    for (const [line, state] of lineStates) {
        const { run } = state;
        if (run.status !== 'ready' || run.competition !== competition || run.event !== event) continue;
        if (state.opponents) state.opponents.required = false;
        const { waitingFor, ...free } = run;
        if (waitingFor) setRun(line, free);
    }
}

const unknownLine = (line: string) => `Unknown line "${line}".`;

/**
 * Announces that a participant is ready on a line: its next start crossing starts their run. In an event that
 * measures a distance, `distance` is the distance typed by the operator, in centimetres: the run then waits for the
 * operator to say whether it is valid (see validateRun and voidRun). `unlock` lets the participant change distance,
 * exceptionally, without validating the one they started. `duel` is the duel of the run in a round robin, when the
 * participant has two to run (see chooseRunDuel). `alone`: in finals, the operator allows the participant to start
 * without waiting for their opponent.
 */
export async function prepareRun(
    line: string,
    competition: string,
    event: string,
    participant: Participant,
    distance?: unknown,
    unlock = false,
    duel?: unknown,
    alone = false
): Promise<string | null> {
    if (!isLine(line)) return unknownLine(line);
    if (stateOf(line).run.status === 'running') return `A run is in progress on ${line}. Cancel it first.`;
    const dir = await eventDir(competition, event);
    if (!dir) return 'Unknown competition or event.';

    const { settings } = await loadEventSettings(dir);
    const closed = await eventClosedReason(dir, settings);
    if (closed) return `${competition} / ${event} is closed: ${closed}.`;
    // The events timed by hand, and those measuring a distance, run on the manual line, and only them
    if (settings.measure === 'distance' && !isManualLine(line)) {
        return `${competition} / ${event} measures a distance: its runs are on a manual line ("${MANUAL_LINE}").`;
    }
    if (settings.measure === 'time' && settings.trigger === 'keyboard' && !isManualLine(line)) {
        return `${competition} / ${event} is timed by hand: its runs are on a manual line ("${MANUAL_LINE}").`;
    }
    if (settings.measure === 'time' && settings.trigger === 'gates' && isManualLine(line)) {
        return `${competition} / ${event} is timed by the gates: the manual lines ("${MANUAL_LINE}") are for the events timed by hand and the distances.`;
    }
    let distanceCm: number | undefined;
    if (settings.measure === 'distance') {
        const typed = toDistanceCm(distance);
        if (typeof typed === 'string') return typed;
        if (settings.minDistance !== null && typed < settings.minDistance) {
            return `The distance must be at least ${settings.minDistance} cm.`;
        }
        distanceCm = typed;
    }
    // A run just ended counts in the duels once it is written
    if (settings.format === 'finals') await writesDone();
    // In finals, only a participant of the current round can run, and the attempts are those of their duel
    const finals = settings.format === 'finals' ? await finalsOfEvent(dir, settings) : null;
    const duels = finals ? finalsRunDuels(finals, participant.bib) : [];
    const onLine = new Set(
        getLive().flatMap(({ lines }) => lines.flatMap(({ run }) => (run.status !== 'idle' && run.competition === competition && run.event === event ? [run.participant.bib] : [])))
    );
    const finalsRun = chooseRunDuel(duels, duel, (bib) => onLine.has(bib));
    if (finals && duels.length > 0 && !finalsRun) return `${participant.bib} ${participant.name} has no run left in the duel ${duel}.`;
    if (finals && !finalsRun) return `${participant.bib} ${participant.name} has no run left in the current round of the finals.`;
    const attempts = finalsRun ? finalsRun.allowed : settings.attempts;
    // A run that decides a tie is apart from the others: at any distance
    const perDistance = settings.measure === 'distance' && !finalsRun?.tieBreak ? settings.attemptsPerDistance : null;
    let opponents: Opponents | null = null;
    if (attempts !== null || settings.measure === 'distance') {
        const results = (await loadResults(competition, event)) ?? [];
        const used = results.filter(
            (result) => result.bib === participant.bib && countsAsAttempt(result) && (!finalsRun || result.duel === finalsRun.duel)
        );
        if (attempts !== null && used.length >= attempts) return `${participant.bib} ${participant.name} has used all ${attempts} attempt(s).`;
        if (finalsRun && settings.measure === 'time') {
            // An opponent who had this run already (e.g. it is run again after an invalid one) is not waited for
            const theirs = results.filter((result) => result.bib === finalsRun.opponent.bib && result.duel === finalsRun.duel && countsAsAttempt(result));
            opponents = {
                required: settings.waitForOpponent && !alone,
                duels: duels.filter((other) => other === finalsRun || other.opponentRuns).map((other) => ({ duel: other.duel, ...other.opponent })),
                lane: null,
                finished: !finalsRun.opponentRuns || theirs.length > used.length,
            };
        }
        const at = perDistance === null ? null : eliminatedAt(used, perDistance);
        if (at !== null) return `${participant.bib} ${participant.name} is eliminated: ${perDistance} attempt(s) at ${at} cm.`;
        const open = finalsRun?.tieBreak ? null : openDistance(used);
        if (settings.measure === 'distance' && !settings.allowDistanceChange && !unlock && open !== null && distanceCm !== open) {
            return `${participant.bib} ${participant.name} must validate ${open} cm before changing distance.`;
        }
    }

    // Once ready, a start crossing can come at any time, and a USB scan would delay its timestamp (it blocks the competition
    // loop on Windows). No scan starts during a run (see hardwareService), so wait for the one running, if any. The
    // checks and the change of state happen in the same tick, so no scan can start in between.
    while (isUsbScanInProgress()) await waitForUsbScan();
    if (!isLine(line)) return unknownLine(line);
    // A crossing may have started another participant's run meanwhile
    if (stateOf(line).run.status === 'running') return `A run is in progress on ${line}. Cancel it first.`;
    const elsewhere = getLineRuns().find(
        (other) =>
            other.line !== line &&
            other.run.status !== 'idle' &&
            other.run.competition === competition &&
            other.run.event === event &&
            other.run.participant.bib === participant.bib
    );
    if (elsewhere) return `${participant.bib} ${participant.name} is already ${elsewhere.run.status} on ${elsewhere.line}.`;

    const state = stateOf(line);
    state.timeRule = settings;
    state.readyAt = Temporal.Now.instant().toString();
    state.finalists = finals?.finalists ?? null;
    state.opponents = opponents;
    const ofDuel = finalsRun ? { duel: finalsRun.duel } : {};
    if (distanceCm === undefined) {
        setRun(line, { status: 'ready', competition, event, participant, ...ofDuel });
        log.info(`${participant.bib} ${participant.name} is ready on ${line} (${competition} / ${event}).`);
    } else {
        setRun(line, { status: 'ready', competition, event, participant, distanceCm, ...ofDuel });
        log.info(`${participant.bib} ${participant.name} is ready on ${line} (${competition} / ${event}) with ${distanceCm} cm.`);
    }
    return null;
}

// Longest distance accepted, in centimetres (1000 m)
const MAX_DISTANCE_CM = 100_000;

/**
 * A distance typed by the operator, in centimetres; or why it cannot be one: it must be a whole number above 0 and
 * below 1000 m (e.g. 345 for 3.45 m).
 */
export function toDistanceCm(centimetres: unknown): number | string {
    if (typeof centimetres !== 'number' || !Number.isFinite(centimetres)) return 'The distance (in centimetres) is missing.';
    if (!Number.isInteger(centimetres)) return 'The distance must be a whole number of centimetres.';
    if (centimetres <= 0 || centimetres >= MAX_DISTANCE_CM) return 'The distance must be above 0 and below 100000 cm.';
    return centimetres;
}

/** The distance of the results file, in centimetres. null when it is missing or not a whole number. */
function distanceCmOf(text: string): number | null {
    const value = text.trim();
    return /^\d+$/.test(value) ? Number(value) : null;
}

/**
 * The distance (in centimetres) at which a participant failed all the attempts allowed at one distance, so is
 * eliminated, or null. A validation resets the count at its distance: a participant who validates a distance, even at
 * the last attempt, goes on, but one who then fails it again `perDistance` times is eliminated. `results` are their runs
 * that count as attempts, oldest first.
 */
export function eliminatedAt(results: RunResult[], perDistance: number): number | null {
    const failed = new Map<number, number>();
    for (const { distanceCm, status } of results) {
        if (distanceCm === null) continue;
        if (status === 'ok') {
            failed.delete(distanceCm);
            continue;
        }
        const count = (failed.get(distanceCm) ?? 0) + 1;
        if (count >= perDistance) return distanceCm;
        failed.set(distanceCm, count);
    }
    return null;
}

/**
 * The distance (in centimetres) a participant started and did not validate yet, so their next run must be at it, or
 * null. `results` are their runs that count as attempts, oldest first: the distance of the last one, unless it is valid.
 */
export function openDistance(results: RunResult[]): number | null {
    const last = results.at(-1);
    return last === undefined || last.status === 'ok' ? null : last.distanceCm;
}

/**
 * The results without the runs beyond the attempts allowed: for each participant, the runs that count as attempts after
 * the first `attempts` ones, by start (e.g. an invalid run made valid afterwards, once the participant had their other
 * attempts). Their best result is among the others. Unlimited attempts (null): every result.
 */
export function withinAttempts<T extends Pick<RunResult, 'bib' | 'start' | 'status'>>(results: T[], attempts: number | null): T[] {
    if (attempts === null) return results;
    const instant = (result: T) => {
        try {
            return Temporal.Instant.from(result.start).epochNanoseconds;
        } catch {
            return 0n;
        }
    };
    const used = new Map<string, number>();
    const beyond = new Set<T>();
    for (const result of [...results].sort((a, b) => (instant(a) < instant(b) ? -1 : instant(a) > instant(b) ? 1 : 0))) {
        if (!countsAsAttempt(result)) continue;
        const count = (used.get(result.bib) ?? 0) + 1;
        used.set(result.bib, count);
        if (count > attempts) beyond.add(result);
    }
    return results.filter((result) => !beyond.has(result));
}

/** Invalid runs are not the participant's fault, so they do not use up an attempt. */
export function countsAsAttempt(result: Pick<RunResult, 'status'>): boolean {
    return result.status !== 'invalid';
}

/** Forgets the runs in progress and the last results, as when the app starts (simulated gates only, see api.ts). */
export function resetRuns(): void {
    for (const line of getLines()) {
        stateOf(line).lastResult = null;
        stateOf(line).hiddenResult = null;
        setRun(line, { status: 'idle' });
    }
}

/** Once the results being written are written (before the working directory changes). */
export function writesDone(): Promise<unknown> {
    return writeQueue;
}

/** Forgets every line, its run and last result: they belong to the competitions of another working directory. */
export function forgetLines(): void {
    lineStates.clear();
    broadcastToUI({ type: 'LINES_UPDATE', lines: getLineRuns() });
    notifyActivityChange();
}

/** Abandons the run of a line, nothing is saved. Returns a problem for an unknown line. */
export function cancelRun(line: string): string | null {
    if (!isLine(line)) return unknownLine(line);
    const { run } = stateOf(line);
    if (run.status === 'idle') return null;
    log.info(`Run of ${run.participant.bib} ${run.participant.name} on ${line} cancelled.`);
    // The last result of the line comes back, unless it is not in the results file any more
    const state = stateOf(line);
    if (!state.lastResult && state.hiddenResult) state.lastResult = state.hiddenResult;
    state.hiddenResult = null;
    setRun(line, { status: 'idle' });
    if (state.lastResult) void forgetMissingResults(state.lastResult.competition, state.lastResult.event);
    return null;
}

/**
 * Called for every crossing of a gate of a line. `instant` is when the HID report was received.
 */
export function onCrossing(line: string, gate: Gate, deviceName: string, instant: Temporal.Instant): void {
    if (!isLine(line)) return;
    const { run, timeRule } = stateOf(line);
    // A distance is typed by the operator: no crossing starts or ends its run
    if (run.status !== 'idle' && timeRule.measure === 'distance') return;
    if (run.status === 'ready' && gate === 'start') {
        if (run.waitingFor) {
            log.warn(`Start ignored on ${line}: ${run.waitingFor.bib} ${run.waitingFor.name}, the opponent of ${run.participant.bib} ${run.participant.name}, is not ready.`);
            return;
        }
        log.info(`Start of ${run.participant.bib} ${run.participant.name} on ${line} ("${deviceName}").`);
        setRun(line, { ...run, status: 'running', startedAt: instant.toString() });
    } else if (run.status === 'running' && gate === 'finish') {
        const finish = instant.toString();
        const timeMs = runTimeMs(run.startedAt, finish, timeRule)!;
        log.info(`Finish of ${run.participant.bib} ${run.participant.name} on ${line} ("${deviceName}"): ${formatSeconds(timeMs)} s`);
        endRun(line, { finish, timeMs, distanceCm: null, status: 'ok' });
    }
}

/** The distance a participant is ready with on a line, waiting for the operator to say whether it is valid. */
function distanceToValidate(run: RunState): number | null {
    return run.status === 'ready' && run.distanceCm !== undefined ? run.distanceCm : null;
}

/**
 * Saves the distance a participant is ready with as valid (an event that measures a distance). Returns a problem
 * when no distance waits on the line.
 */
export function validateRun(line: string): string | null {
    if (!isLine(line)) return unknownLine(line);
    const { run } = stateOf(line);
    const distanceCm = distanceToValidate(run);
    if (run.status !== 'ready' || distanceCm === null) return `No distance to validate on ${line}.`;
    log.info(`Distance of ${run.participant.bib} ${run.participant.name} on ${line} validated: ${distanceCm} cm`);
    endRun(line, { finish: Temporal.Now.instant().toString(), timeMs: null, distanceCm, status: 'ok' });
    return null;
}

/**
 * Ends the run of a line now, without waiting for the finish, and saves it as invalid or DQ (no finish, no time). For a
 * distance, the distance waiting on the line is saved with this status (it can be made valid later).
 * Returns a problem when no run is in progress on the line.
 */
export function voidRun(line: string, status: 'invalid' | 'dq'): string | null {
    if (!isLine(line)) return unknownLine(line);
    const { run } = stateOf(line);
    const distanceCm = distanceToValidate(run);
    if (run.status !== 'running' && distanceCm === null) return `No run in progress on ${line}.`;
    if (run.status === 'idle') return null;
    log.info(`Run of ${run.participant.bib} ${run.participant.name} on ${line} ${status === 'dq' ? 'disqualified' : 'invalidated'}.`);
    if (distanceCm === null) endRun(line, { finish: null, timeMs: null, distanceCm: null, status });
    else endRun(line, { finish: Temporal.Now.instant().toString(), timeMs: null, distanceCm, status });
    return null;
}

/**
 * Saves a run disqualified (DQ) for a finalist who did not run it, e.g. absent at their start: no start crossing, no
 * finish. Only in finals: it is their run in their duel (the one asked for, else as for prepareRun), so their opponent
 * no longer waits for them. Only while nobody is ready or running on the line, which
 * shows it as its last result. Returns a problem when it cannot be saved.
 */
export async function disqualifyAbsent(line: string, competition: string, event: string, participant: Participant, duel?: unknown): Promise<string | null> {
    if (!isLine(line)) return unknownLine(line);
    if (stateOf(line).run.status !== 'idle') return `A participant is ready or running on ${line}.`;
    const dir = await eventDir(competition, event);
    if (!dir) return 'Unknown competition or event.';
    const { settings } = await loadEventSettings(dir);
    if (settings.format !== 'finals') return `${competition} / ${event} is not finals: only a finalist can be absent.`;
    const closed = await eventClosedReason(dir, settings);
    if (closed) return `${competition} / ${event} is closed: ${closed}.`;
    await writesDone();
    const finals = await finalsOfEvent(dir, settings);
    const duels = finalsRunDuels(finals, participant.bib);
    const onLine = new Set(
        getLive().flatMap(({ lines }) => lines.flatMap(({ run }) => (run.status !== 'idle' && run.competition === competition && run.event === event ? [run.participant.bib] : [])))
    );
    if (onLine.has(participant.bib)) return `${participant.bib} ${participant.name} is ready or running on a line.`;
    const finalsRun = chooseRunDuel(duels, duel, (bib) => onLine.has(bib));
    if (!finalsRun) return `${participant.bib} ${participant.name} has no run left in the current round of the finals.`;
    const attempts = finalsRun.allowed;
    if (attempts !== null) {
        const used = ((await loadResults(competition, event)) ?? []).filter(
            (result) => result.bib === participant.bib && countsAsAttempt(result) && result.duel === finalsRun.duel
        );
        if (used.length >= attempts) return `${participant.bib} ${participant.name} has used all ${attempts} attempt(s).`;
    }
    const result: RunResult = {
        bib: participant.bib,
        name: participant.name,
        start: Temporal.Now.instant().toString(),
        finish: null,
        timeMs: null,
        distanceCm: null,
        status: 'dq',
        computer: computerName(),
        line,
        duel: finalsRun.duel,
    };
    log.info(`${participant.bib} ${participant.name} disqualified without a run on ${line} (${competition} / ${event}).`);
    stateOf(line).lastResult = { competition, event, result, endedAt: new Date().toISOString() };
    stateOf(line).hiddenResult = null;
    notifyActivityChange();
    await saveResult(competition, event, result, finals.finalists);
    broadcastToUI({ type: 'RUN_RESULT', line, competition, event, result });
    refreshDuelStarts();
    return null;
}

/**
 * Qualifies a finalist in their duel without a run, e.g. when their opponent does not show up: they win it at once,
 * whatever the runs (a row of the results file with `qualified`, see COLUMNS). Only for a duel not decided yet of the
 * current round, while none of its finalists is ready or running. `line`: where it is done from, written in the row.
 * Returns the HTTP status and why when it cannot be done.
 */
export async function qualifyFinalist(competition: string, event: string, duelId: string, bib: string, line: string | null): Promise<{ status: 404 | 409; problem: string } | null> {
    const dir = await eventDir(competition, event);
    if (!dir) return { status: 404, problem: 'Unknown competition or event.' };
    const { settings } = await loadEventSettings(dir);
    if (settings.format !== 'finals') return { status: 404, problem: `${competition} / ${event} is not finals.` };
    const closed = await eventClosedReason(dir, settings);
    if (closed) return { status: 409, problem: `${competition} / ${event} is closed: ${closed}.` };
    await writesDone();
    const finals = await finalsOfEvent(dir, settings);
    const duel = finals.rounds.flatMap((round) => round.duels).find((candidate) => candidate.id === duelId);
    const side = duel?.sides.find((candidate) => candidate.kind === 'finalist' && candidate.bib === bib);
    if (!duel || !side) return { status: 404, problem: `${bib} is not a finalist of the duel ${duelId}.` };
    if (duel.decided || !duel.sides.some((other) => other.canRun)) return { status: 409, problem: `The duel ${duelId} is decided, or not of the current round.` };
    const onLine = getLive().some(({ lines }) =>
        lines.some(({ run }) => run.status !== 'idle' && run.competition === competition && run.event === event && duel.sides.some((other) => other.bib === run.participant.bib))
    );
    if (onLine) return { status: 409, problem: `A finalist of the duel ${duelId} is ready or running.` };

    const now = nowText();
    const row: Row = {
        bib,
        name: side.name,
        start: Temporal.Now.instant().toString(),
        finish: '',
        distance: '',
        status: 'OK',
        computer: computerName(),
        line: line ?? '',
        updated: now,
        duel: duelId,
        qualified: 'yes',
    };
    await enqueueWrite(async () => {
        const file = resultsFile(dir);
        // From its first change, the finals keep their finalists
        await recordFinalists(dir, finals.finalists);
        await writeRows(file, [...(await readRows(file)), row]);
    });
    log.info(`${bib} ${side.name} qualified without a run in the duel ${duelId} (${competition} / ${event}).`);
    notifyLocalChange(competition, event);
    broadcastToUI({ type: 'SYNC_UPDATE', competition, event });
    return null;
}

/** Cancels the qualification without a run in a duel (see qualifyFinalist): its finalists run it again. */
export async function cancelQualification(competition: string, event: string, duelId: string): Promise<{ status: 404 | 409; problem: string } | null> {
    const dir = await eventDir(competition, event);
    if (!dir) return { status: 404, problem: 'Unknown competition or event.' };
    const { settings } = await loadEventSettings(dir);
    const closed = await eventClosedReason(dir, settings);
    if (closed) return { status: 409, problem: `${competition} / ${event} is closed: ${closed}.` };
    const found = await enqueueWrite(async () => {
        const file = resultsFile(dir);
        const rows = await readRows(file);
        const qualifications = rows.filter((row) => isQualification(row) && row.duel === duelId && row.status.toUpperCase() === 'OK');
        if (qualifications.length === 0) return false;
        const now = nowText();
        for (const row of qualifications) Object.assign(row, { status: STATUS_TEXT.invalid, updated: now });
        await writeRows(file, rows);
        return true;
    });
    if (!found) return { status: 404, problem: `Nobody is qualified without a run in the duel ${duelId}.` };
    log.info(`Qualification without a run in the duel ${duelId} cancelled (${competition} / ${event}).`);
    notifyLocalChange(competition, event);
    broadcastToUI({ type: 'SYNC_UPDATE', competition, event });
    return null;
}

function endRun(line: string, outcome: Pick<RunResult, 'finish' | 'timeMs' | 'distanceCm' | 'status'>): void {
    const state = stateOf(line);
    const { run } = state;
    // A run starts at its start crossing, a distance when the participant got ready with it
    if (run.status === 'idle' || (run.status === 'ready' && distanceToValidate(run) === null)) return;
    const start = run.status === 'running' ? run.startedAt : (state.readyAt ?? Temporal.Now.instant().toString());
    const { competition, event, participant } = run;
    const result: RunResult = {
        bib: participant.bib,
        name: participant.name,
        start,
        ...outcome,
        computer: computerName(),
        line,
        ...(run.duel ? { duel: run.duel } : {}),
    };
    state.lastResult = { competition, event, result, endedAt: new Date().toISOString() };
    state.hiddenResult = null;
    setRun(line, { status: 'idle' });
    // Announced once saved: the pages that reload the results on this message (the live page) then get it
    saveResult(competition, event, result, state.finalists).finally(() => broadcastToUI({ type: 'RUN_RESULT', line, competition, event, result }));
}

/** Seconds with millisecond precision, e.g. "12.345". */
function formatSeconds(timeMs: number): string {
    return (timeMs / 1000).toFixed(3);
}

// Columns of the results file. The time is not stored: it is finish - start. `distance` is the distance typed by the
// operator in centimetres, in an event that measures a distance (empty otherwise). `status` is OK, INVALID or DQ. `computer`
// and `line` are the computer and the timing line of the run (empty for runs saved before these columns). `updated` is
// when the line was last changed (UTC), so the sync keeps the latest change of a line edited on two computers.
// `duel` is the duel of the run in finals (see finalsBracket.ts): the column is written only when a run has one.
// `qualified` is "yes" on a row that qualifies a finalist in their duel without a run (see qualifyFinalist): no start
// crossing nor finish, only the finals read it; INVALID once cancelled. The column is written only when a row has it.
// Columns are found by their header name, so files with older layouts (with a time column, without distance, status,
// computer, line or updated) are read too, and are rewritten in this layout on their next write.
const COLUMNS = ['bib', 'name', 'start', 'finish', 'distance', 'status', 'computer', 'line', 'updated', 'duel', 'qualified'] as const;
export type ResultRow = Record<(typeof COLUMNS)[number], string>;
type Row = ResultRow;

const STATUS_TEXT: Record<RunStatus, string> = { ok: 'OK', invalid: 'INVALID', dq: 'DQ' };
export const RUN_STATUSES = Object.keys(STATUS_TEXT) as RunStatus[];

// Writes go one after the other, so two changes never interleave in the file
let writeQueue: Promise<unknown> = Promise.resolve();

function enqueueWrite<T>(write: () => Promise<T>): Promise<T> {
    const next = writeQueue.then(write);
    writeQueue = next.catch(() => undefined);
    return next;
}

/** How a run's time is measured: its unit, and how the exact time is brought to it (see EventSettings). */
export type TimeRule = Pick<EventSettings, 'precision' | 'rounding'>;

/** How a run is measured: a time (see TimeRule), or a distance in centimetres. */
export type MeasureRule = TimeRule & Pick<EventSettings, 'measure'>;

const NANOSECONDS: Record<Precision, bigint> = {
    second: 1_000_000_000n,
    tenth: 100_000_000n,
    hundredth: 10_000_000n,
    thousandth: 1_000_000n,
};

/**
 * Time from start to finish in milliseconds, brought to the unit of the rule from the exact time (nanoseconds): e.g.
 * 12.3401 s is 12.34 truncated, 12.34 to the nearest and 12.35 up, in hundredths. null when the finish is missing or a
 * date cannot be read.
 */
export function runTimeMs(start: string, finish: string | null, rule: TimeRule): number | null {
    if (!finish) return null;
    let exact: bigint;
    try {
        exact = Temporal.Instant.from(finish).epochNanoseconds - Temporal.Instant.from(start).epochNanoseconds;
    } catch {
        return null;
    }
    const unit = NANOSECONDS[rule.precision];
    // Rounded on the absolute value, so a time is never negative because of the rounding
    const sign = exact < 0n ? -1n : 1n;
    const size = exact * sign;
    let units = size / unit;
    const rest = size % unit;
    if ((rule.rounding === 'up' && rest > 0n) || (rule.rounding === 'nearest' && 2n * rest >= unit)) units++;
    return Number((sign * units * unit) / 1_000_000n);
}

/** Rows of the results file, by column name. Missing columns are empty, a missing status means OK. */
function parseRows(text: string): Row[] {
    const [header = [], ...rows] = parseCsv(text);
    const columnIndex = header.map((name) => name.trim().toLowerCase());
    return rows
        .filter((row) => row.some((cell) => cell.trim() !== ''))
        .map((row) => {
            const cell = (column: (typeof COLUMNS)[number]) => row[columnIndex.indexOf(column)] ?? '';
            return {
                bib: cell('bib').trim(),
                name: cell('name'),
                start: cell('start').trim(),
                finish: cell('finish').trim(),
                distance: cell('distance').trim(),
                status: cell('status').trim() || 'OK',
                computer: cell('computer').trim(),
                line: cell('line').trim(),
                updated: cell('updated').trim(),
                duel: cell('duel').trim(),
                qualified: cell('qualified').trim().toLowerCase(),
            };
        });
}

/**
 * Writes the results file, then the UDA export beside it. Each goes through a temporary file, so a peer or the page never
 * reads a half-written file.
 */
async function writeRows(file: string, rows: Row[]): Promise<void> {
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

/** Rows in the layout of the results file. */
function resultsText(rows: Row[]): string {
    const csvCell = (value: string) => (/[;"\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
    const columns = COLUMNS.filter((column) => (column !== 'duel' && column !== 'qualified') || rows.some((row) => row[column] !== ''));
    const lines = rows.map((row) => columns.map((column) => csvCell(row[column])).join(';'));
    return `${[columns.join(';'), ...lines].join('\n')}\n`;
}

async function writeUdaFile(dir: string, rows: Row[]): Promise<void> {
    await writeAtomically(udaResultsFile(dir), await udaExportOf(dir, rows));
}

/** The UDA export of rows of the results file of an event folder, for its participants of the moment. */
async function udaExportOf(dir: string, rows: Row[], settings?: EventSettings, problems?: string[]): Promise<string> {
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
    await enqueueWrite(async () => {
        const dir = await eventDir(competition, event);
        if (!dir) return;
        const file = resultsFile(dir);
        if (!fs.existsSync(file)) return;
        await writeUdaFile(dir, await readRows(file));
    });
}

async function writeAtomically(file: string, content: string): Promise<void> {
    const tempFile = path.join(path.dirname(file), `.${path.basename(file)}.tmp`);
    await fs.promises.writeFile(tempFile, content, 'utf8');
    await fs.promises.rename(tempFile, file);
}

/**
 * The UDA export: one line per participant (of the list, and any other bib with runs), CRLF line ends, written from
 * the columns of the event (see udaTemplate.ts), separated by udaSeparator (a value holding it is quoted, as in
 * CSV), after a header line of their titles when udaHeader is set, in the order of udaSort (by bib unless set, then
 * by bib).
 * The status of a participant is OK (their best counted run, the shortest time, or the longest for a slow race or a
 * distance), DQ (no OK run, at least one DQ), DNF (no valid run: only INVALID runs, or a valid one without time) or
 * DNS (no run). The time is measured with the precision and rounding of the event: minutes, seconds and fraction
 * (in the unit of the precision: tenths, hundredths or thousandths, 0 in seconds), units (the whole time in that
 * unit) and timeMs; a distance is in centimetres. They are 0 without an OK run. The rank (1 for the best, the same for
 * a tie) is among the OK participants, and categoryRank among those of their category: empty without an OK run. For
 * the same result, the participant who reached it at an earlier attempt (OK and DQ runs counted) ranks first.
 * runs, okRuns and attempts count the runs of the participant (all, OK, OK and DQ), bestRun and bestAttempt number the
 * run of their best result among their runs and among their attempts (by start; empty without an OK run).
 * Without columns, the import format of the UDA (see defaultColumns), comma separated:
 *   time:      bib,,minutes,seconds,fraction   e.g. "98,,1,13,23" for 1:13.23
 *              bib,DQ,0,0,0  and  bib,DNF,0,0,0 (DNS too)
 *   distance:  bib,,centimetres  e.g. "98,,345" for 3.45 m;  bib,DQ,0  and  bib,DNF,0
 * With a limit of attempts, only the first ones of each participant count (see withinAttempts).
 * An expression that cannot be evaluated writes #ERROR: its problem, with the column and the bib, is added to
 * `problems`.
 */
export function udaResults(
    rows: Row[],
    participants: (string | ExportParticipant)[],
    settings: Pick<EventSettings, 'measure' | 'best' | 'precision' | 'rounding'> &
        Partial<Pick<EventSettings, 'attempts' | 'udaHeader' | 'udaColumns' | 'udaSeparator' | 'udaSort'>> = DEFAULT_SETTINGS,
    names: { competition: string; event: string } = { competition: '', event: '' },
    problems: string[] = [],
    ranks: Map<string, number> | null = null,
    unranked: ReadonlySet<string> = new Set()
): string {
    const { measure } = settings;
    const { common, lines } = participantLines(rows, participants, settings, names, ranks, unranked);
    const separator = settings.udaSeparator ?? DEFAULT_SEPARATOR;

    const sort = templateOr(() => parseSort(settings.udaSort ?? DEFAULT_SORT), () => parseSort(DEFAULT_SORT), 'udaSort', problems);
    lines.sort(
        (a, b) =>
            sort.reduce((order, key) => order || compareValues(a.vars[key.name], b.vars[key.name], key.descending), 0) ||
            Number(a.bib) - Number(b.bib) ||
            a.bib.localeCompare(b.bib)
    );

    const columns = templateOr(
        () => {
            const wrong = settings.udaColumns ? udaColumnsProblems(settings.udaColumns) : [];
            if (wrong.length > 0) throw new TemplateError(wrong.join('; '));
            return parseColumns(settings.udaColumns ?? defaultColumns(measure));
        },
        () => parseColumns(defaultColumns(measure)),
        'udaColumns',
        problems
    );
    // A line of cells, each quoted when needed
    const join = (cells: string[]) => cells.map((cell) => csvCell(cell, separator)).join(separator);
    const text: string[] = [];
    if (settings.udaHeader) {
        text.push(
            join(
                columns.map((column, index) => {
                    const errors: TemplateError[] = [];
                    const cell = renderTemplate(column.title, { vars: common }, errors);
                    problems.push(...errors.map((error) => `column ${index + 1} title: ${error.message}`));
                    return cell;
                })
            )
        );
    }
    for (const { bib, vars, participant } of lines) {
        const cells = new Map(Object.entries(participant.columns).map(([title, value]) => [headerKey(title), value]));
        const scope = { vars, column: (name: string) => cells.get(headerKey(name)) ?? '' };
        text.push(
            join(
                columns.map((column, index) => {
                    const errors: TemplateError[] = [];
                    const cell = renderTemplate(column.value, scope, errors);
                    problems.push(...errors.map((error) => `column ${index + 1}, bib ${bib}: ${error.message}`));
                    return cell;
                })
            )
        );
    }
    return text.map((line) => `${line}\r\n`).join('');
}

/**
 * The variables of the templates of the UDA export (see udaResults) for each participant of the list, and any other
 * bib with runs, by bib: also those of the header (common). In finals, `ranks` are the places known so far, by bib: the
 * rank is then the place, not that of the best result. Those `unranked` (see rankedFilter) share the place of the next
 * one behind, and are left out of the places in a category too.
 */
export function participantLines(
    rows: Row[],
    participants: (string | ExportParticipant)[],
    settings: Pick<EventSettings, 'measure' | 'best' | 'precision' | 'rounding'> & Partial<Pick<EventSettings, 'attempts'>>,
    names: { competition: string; event: string },
    ranks: Map<string, number> | null = null,
    unranked: ReadonlySet<string> = new Set()
): { common: Record<string, Value>; lines: { bib: string; vars: Record<string, Value>; participant: ExportParticipant }[] } {
    const { measure, precision, rounding } = settings;
    const best = measure === 'distance' ? 'longest' : settings.best;
    const listed = participants.map((p) => (typeof p === 'string' ? exportParticipant(p, '') : p));
    const byBib = new Map(listed.map((p) => [p.bib, p]));
    // Each bib with its best counted run: undefined without a run, null with no valid one
    const bestOf = new Map<string, RunResult | null | undefined>(listed.map((p) => [p.bib, undefined]));
    // The runs of each bib, by start
    const runsOf = new Map<string, Row[]>();
    rows = rows.filter((row) => !isQualification(row));
    for (const row of rows) {
        runsOf.set(row.bib, [...(runsOf.get(row.bib) ?? []), row]);
        if (!byBib.has(row.bib)) byBib.set(row.bib, exportParticipant(row.bib, row.name));
        if (!bestOf.has(row.bib)) bestOf.set(row.bib, undefined);
    }
    for (const runs of runsOf.values()) runs.sort((a, b) => startMs(a) - startMs(b));
    const results = rows.map((row) => ({ row, result: toResult(row, { measure, precision, rounding }) }));
    const rowOf = new Map(results.flatMap(({ row, result }) => (result ? [[result, row] as const] : [])));
    // A result of null (valid without a time) is kept as it is: it gives no time
    const counted = new Set(withinAttempts(results.flatMap(({ result }) => (result ? [result] : [])), settings.attempts ?? null));
    // The attempts counted of each bib (OK and DQ), by start
    const attemptsOf = new Map<string, RunResult[]>();
    for (const result of counted) if (countsAsAttempt(result)) attemptsOf.set(result.bib, [...(attemptsOf.get(result.bib) ?? []), result]);
    for (const attempts of attemptsOf.values()) attempts.sort((a, b) => startMs(rowOf.get(a)!) - startMs(rowOf.get(b)!));
    for (const { row, result } of results) {
        if (result && !counted.has(result)) continue;
        const current = bestOf.get(row.bib);
        if (!result || result.status === 'invalid') {
            if (current === undefined) bestOf.set(row.bib, null);
            continue;
        }
        if (!current || isBetter(result, current, best)) bestOf.set(row.bib, result);
    }

    const perSecond = UNITS_PER_SECOND[precision];
    const unitsOf = (result: RunResult) => Math.round((result.timeMs! * perSecond) / 1000);
    // The value ranked: the time in units of the precision, or the distance
    const valueOf = (result: RunResult) => (measure === 'distance' ? result.distanceCm! : unitsOf(result));
    // The best result when it is OK (its time or distance known), else null
    const okResult = (result: RunResult | null | undefined): RunResult | null =>
        result && result.status === 'ok' && (measure === 'distance' ? result.distanceCm !== null : result.timeMs !== null) ? result : null;
    const okResults = [...bestOf].flatMap(([bib, result]) => {
        const ok = okResult(result);
        if (!ok) return [];
        const value = valueOf(ok);
        // The number of the attempt that first reached the best result, which breaks a tie: the earliest ranks first
        const attempt = 1 + (attemptsOf.get(bib) ?? []).findIndex((other) => okResult(other) && valueOf(other) === value);
        return [{ bib, value, attempt, category: byBib.get(bib)!.category }];
    });
    type Ranked = { value: number; attempt: number };
    // Better: a better result, or the same one reached at an earlier attempt
    const better = (a: Ranked, b: Ranked) =>
        a.value === b.value ? a.attempt < b.attempt : best === 'longest' ? a.value > b.value : a.value < b.value;
    const rankOf = (entry: Ranked, among: Ranked[]) => 1 + among.filter((other) => better(other, entry)).length;
    // In finals: the place, and how many of the category are placed before
    const finalsRank = (bib: string): Value => ranks?.get(bib) ?? '';
    const finalsCategoryRank = (bib: string, category: string): Value => {
        const place = ranks?.get(bib);
        if (ranks === null || place === undefined) return '';
        return 1 + [...ranks].filter(([other, rank]) => rank < place && !unranked.has(other) && byBib.get(other)?.category === category).length;
    };
    const common = { competition: names.competition, event: names.event, measure, count: bestOf.size };
    const lines = [...bestOf].map(([bib, result]) => {
        const participant = byBib.get(bib)!;
        const ok = okResult(result);
        const status = ok ? 'OK' : result === undefined ? 'DNS' : result?.status === 'dq' ? 'DQ' : 'DNF';
        const units = ok && measure === 'time' ? unitsOf(ok) : 0;
        const vars: Record<string, Value> = {
            ...common,
            bib,
            name: participant.name,
            firstName: participant.firstName,
            lastName: participant.lastName,
            category: participant.category,
            status,
            ...runNumbers(runsOf.get(bib) ?? [], ok ? rowOf.get(ok)! : null),
            rank: ranks ? finalsRank(bib) : ok ? rankOf(okResults.find((other) => other.bib === bib)!, okResults) : '',
            categoryRank: ranks ? finalsCategoryRank(bib, participant.category) : ok ? rankOf(okResults.find((other) => other.bib === bib)!, okResults.filter((other) => other.category === participant.category)) : '',
            timeMs: ok && measure === 'time' ? Math.round((units * 1000) / perSecond) : 0,
            units,
            minutes: Math.floor(units / (60 * perSecond)),
            seconds: Math.floor(units / perSecond) % 60,
            fraction: units % perSecond,
            distance: ok && measure === 'distance' ? ok.distanceCm! : 0,
        };
        return { bib, vars, participant };
    });
    return { common, lines };
}

/** The templates of columns, parsed (they were checked). */
const parseColumns = (columns: UdaColumn[]) =>
    columns.map(({ title, value }) => ({ title: parseTemplate(title, HEADER_VARIABLES), value: parseTemplate(value, LINE_VARIABLES) }));

/** When a run started, in milliseconds (its last change when its start cannot be read), to sort runs. */
function startMs(row: Row): number {
    try {
        return Temporal.Instant.from(row.start).epochMilliseconds;
    } catch {
        return updatedAt(row).epochMilliseconds;
    }
}

const statusOf = (row: Row): RunStatus => RUN_STATUSES.find((s) => STATUS_TEXT[s] === row.status.toUpperCase()) ?? 'ok';

/**
 * The counts of the runs of a participant (sorted by start) for the UDA export: runs (all of them), okRuns, attempts
 * (OK and DQ: the runs that use an attempt), and the number of the run of their best result (null: not OK) among all
 * their runs (bestRun) and among their attempts (bestAttempt), empty without it.
 */
function runNumbers(runs: Row[], best: Row | null): Record<'runs' | 'okRuns' | 'attempts' | 'bestRun' | 'bestAttempt', Value> {
    const index = best ? runs.indexOf(best) : -1;
    const isAttempt = (row: Row) => countsAsAttempt({ status: statusOf(row) });
    return {
        runs: runs.length,
        okRuns: runs.filter((row) => statusOf(row) === 'ok').length,
        attempts: runs.filter(isAttempt).length,
        bestRun: index === -1 ? '' : index + 1,
        bestAttempt: index === -1 ? '' : runs.slice(0, index + 1).filter(isAttempt).length,
    };
}

/** A participant known by their bib only (no participant file, or a bib with runs that is not in it). */
const exportParticipant = (bib: string, name: string): ExportParticipant => ({ bib, name, category: '', firstName: '', lastName: '', columns: {} });

/** A template parsed, or its fallback when it is wrong (the settings were checked: it should not happen). */
function templateOr<T, F>(parse: () => T, fallback: () => F, setting: string, problems: string[]): T | F {
    try {
        return parse();
    } catch (error) {
        if (!(error instanceof TemplateError)) throw error;
        problems.push(`${setting}: ${error.message}`);
        return fallback();
    }
}

// Units of a precision in a second: the fraction of the UDA export is in this unit
const UNITS_PER_SECOND: Record<Precision, number> = { second: 1, tenth: 10, hundredth: 100, thousandth: 1000 };

/**
 * An OK run beats a DQ; between OK runs, the shorter time wins (the longer one for a slow race), the longer distance for
 * a distance.
 */
function isBetter(result: RunResult, than: RunResult, best: EventSettings['best']): boolean {
    if (result.status !== than.status) return result.status === 'ok';
    if (result.status !== 'ok') return false;
    const value = result.distanceCm ?? result.timeMs!;
    const other = than.distanceCm ?? than.timeMs!;
    return best === 'longest' ? value > other : value < other;
}

const nowText = () => Temporal.Now.instant().toString({ smallestUnit: 'millisecond' });

function toRow(result: RunResult): Row {
    return {
        bib: result.bib,
        name: result.name,
        start: result.start,
        finish: result.finish ?? '',
        distance: result.distanceCm === null ? '' : String(result.distanceCm),
        status: STATUS_TEXT[result.status],
        computer: result.computer ?? '',
        line: result.line ?? '',
        updated: nowText(),
        duel: result.duel ?? '',
        qualified: '',
    };
}

/** Whether a row qualifies a finalist without a run (see qualifyFinalist): it is no run. */
export const isQualification = (row: Row) => row.qualified === 'yes';

/** When a line was last changed. Lines written before the updated column count as changed at their start. */
function updatedAt(row: Row): Temporal.Instant {
    for (const value of [row.updated, row.start]) {
        try {
            return Temporal.Instant.from(value);
        } catch {
            // Try the next value
        }
    }
    return Temporal.Instant.fromEpochMilliseconds(0);
}

/**
 * A row of the results file as a result, measured with the rule: its time, or its distance in centimetres.
 * null for a valid run without a time (finish missing or unreadable), or without a distance.
 */
export function toResult(row: Row, rule: MeasureRule): RunResult | null {
    if (isQualification(row)) return null;
    const status = RUN_STATUSES.find((s) => STATUS_TEXT[s] === row.status.toUpperCase()) ?? 'ok';
    const finish = row.finish || null;
    const distance = rule.measure === 'distance';
    const timeMs = distance ? null : runTimeMs(row.start, finish, rule);
    const distanceCm = distance ? distanceCmOf(row.distance) : null;
    if (status === 'ok' && (distance ? distanceCm : timeMs) === null) return null;
    return { bib: row.bib, name: row.name, start: row.start, finish, timeMs, distanceCm, status, computer: row.computer || null, line: row.line || null, ...(row.duel ? { duel: row.duel } : {}) };
}

/** Rows of the results file, empty when it does not exist yet. Runs started before the last reset are left out. */
export async function readRows(file: string): Promise<Row[]> {
    const reset = await resultsResetAt(path.dirname(file));
    const rows = await readAllRows(file);
    return reset ? rows.filter((row) => !startedBefore(row, reset)) : rows;
}

/** Every row of the results file, as written, empty when it does not exist yet. */
async function readAllRows(file: string): Promise<Row[]> {
    try {
        return parseRows(await fs.promises.readFile(file, 'utf8'));
    } catch (error: any) {
        if (error.code === 'ENOENT') return [];
        throw error;
    }
}

/** Whether a run started before an instant (a start that cannot be read counts as its last change). */
function startedBefore(row: Row, instant: Temporal.Instant): boolean {
    let start: Temporal.Instant;
    try {
        start = Temporal.Instant.from(row.start);
    } catch {
        start = updatedAt(row);
    }
    return Temporal.Instant.compare(start, instant) < 0;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A date as local YYYY-MM-DD_HH-MM-SS, valid in a file name on every system. */
function fileDate(date: Date): string {
    const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    return `${day}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

const rowText = (row: Row) => COLUMNS.map((column) => row[column]).join('\t');

/**
 * Saves the rows of the results file, their UDA export and the participant files of the moment, to a folder of the backup folder named
 * by the date of the last change of the results (local YYYY-MM-DD_HH-MM-SS), before the runs started before the reset
 * leave it, unless every one of these is in a backup already (e.g. the one copied from the computer that reset the
 * results). A backup of that name is kept: the new one gets a -2, -3... suffix. Each file is suffixed by the name of
 * the backup, and the participant files prefixed by <competition>-<event>- as the results files, e.g.
 * CFM26-100m-men-2026-11-05_08-03-09.csv. Returns the path of the backup, or null.
 */
async function backupResults(file: string, rows: Row[], reset: Temporal.Instant): Promise<string | null> {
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
        } catch (error: any) {
            if (error.code !== 'EEXIST') throw error;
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
    await enqueueWrite(async () => {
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
    await enqueueWrite(async () => {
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
    const changed = await enqueueWrite(async () => {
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

function saveResult(competition: string, event: string, result: RunResult, finalists: Finalist[] | null): Promise<void> {
    return enqueueWrite(async () => {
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
    return enqueueWrite(async () => {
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

// ---------------------------------------------------------------------------
// Sync with other computers (see syncService.ts)
// ---------------------------------------------------------------------------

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
    return enqueueWrite(async () => {
        const dir = await eventDir(competition, event);
        if (!dir) return false;
        const file = resultsFile(dir);
        const rows = await readRows(file);
        const byKey = new Map(rows.map((row, index) => [`${row.bib}\n${row.start}`, index]));
        // Runs from before the reset, from a computer that did not get it yet, are not taken back
        const reset = await resultsResetAt(dir);

        let changed = false;
        for (const sent of remoteRows) {
            // A computer of an older version leaves out the columns it does not know
            const remote = Object.fromEntries(COLUMNS.map((column) => [column, String(sent[column] ?? '')])) as Row;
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
