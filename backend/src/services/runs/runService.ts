import type { Gate } from '../../shared/devicesConfig.js';
import { isManualLine, MANUAL_LINE } from '../../shared/manualLines.js';
import type { Participant, RunResult, RunState } from '../../shared/messages.js';
import { countsAsAttempt, eliminatedAt, openDistance } from '../../shared/results.js';
import { computerName } from '../../utils/computerName.js';
import { createLogger } from '../../utils/logger.js';
import { broadcastToUI } from '../../websocket/wsServer.js';
import { eventClosedReason } from '../competitions/competitionState.js';
import { loadEventSettings } from '../competitions/eventSettings.js';
import { eventDir } from '../competitions/folders.js';
import { chooseRunDuel, finalsOfEvent, finalsRunDuels } from '../finals.js';
import { isUsbScanInProgress, waitForUsbScan } from '../hardware/usbHid.js';
import { isLine } from '../lines.js';
import { forgetMissingResults, loadResults, saveResult, writesDone } from '../results/eventResults.js';
import { runTimeMs } from '../results/rows.js';
import { getLineRuns, type Opponents, setRun, stateOf, unknownLine } from './lineRuns.js';
import { getLive } from './live.js';
// Each change of run also works out which starts wait for their opponent
import './duelStarts.js';

const log = createLogger('Run');

/**
 * The steps of the timed runs, one at a time on each line (see lines.ts):
 *   idle → ready (a participant is announced) → running (first start crossing of the line) → idle (first finish
 *   crossing of the line, the result is appended to <competition>/<event>/<competition>-<event>-results.csv) or idle
 *   (cancelled, nothing saved).
 * In an event that measures a distance, there is no crossing, and its runs are on the manual line:
 *   idle → ready (a participant is announced with the distance typed by the operator) → idle (the operator says
 *   whether the distance is valid, invalid or disqualified: the result is saved) or idle (cancelled, nothing saved).
 */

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
export function formatSeconds(timeMs: number): string {
    return (timeMs / 1000).toFixed(3);
}
