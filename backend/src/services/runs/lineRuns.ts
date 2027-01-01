import { DEFAULT_SETTINGS } from '../../shared/eventSettings.js';
import { isManualLine, MANUAL_LINE } from '../../shared/manualLines.js';
import type { Finalist, LastResult, LineRun, RunState } from '../../shared/messages.js';
import { notifyActivityChange } from '../../utils/localChanges.js';
import { createLogger } from '../../utils/logger.js';
import { broadcastToUI } from '../../websocket/wsServer.js';
import { getLines, isLine, isLineEnabled, isLineReady, onLinesChange } from '../lines.js';
import type { MeasureRule } from '../results/rows.js';

/** The run of each line of this computer, and whether it can start; the pages are told about each change. */

const log = createLogger('Run');

export interface LineState {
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

export interface Opponents {
    // Whether the opponent must be ready too before the run can start (the setting waitForOpponent)
    required: boolean;
    duels: { duel: string; bib: string; name: string }[];
    // The computer and line where the opponent was last seen ready or running in the duel
    lane: { instance: string; line: string } | null;
    // Whether they had their run in the duel: nobody to wait for any more
    finished: boolean;
}

export const unknownLine = (line: string) => `Unknown line "${line}".`;

export const lineStates = new Map<string, LineState>();

export function stateOf(line: string): LineState {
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

// Hears every change of run of a line (see duelStarts.ts)
let runChanged = (): void => {};
export function onRunChange(listener: () => void): void {
    runChanged = listener;
}

export function setRun(line: string, next: RunState): void {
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
    runChanged();
}

/** Forgets the runs in progress and the last results, as when the app starts (simulated gates only, see api.ts). */
export function resetRuns(): void {
    for (const line of getLines()) {
        stateOf(line).lastResult = null;
        stateOf(line).hiddenResult = null;
        setRun(line, { status: 'idle' });
    }
}

/** Forgets every line, its run and last result: they belong to the competitions of another working directory. */
export function forgetLines(): void {
    lineStates.clear();
    broadcastToUI({ type: 'LINES_UPDATE', lines: getLineRuns() });
    notifyActivityChange();
}
