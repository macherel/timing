import type { Participant, RunResult } from '../../shared/messages.js';
import { countsAsAttempt } from '../../shared/results.js';
import { computerName } from '../../utils/computerName.js';
import { notifyActivityChange, notifyLocalChange } from '../../utils/localChanges.js';
import { createLogger } from '../../utils/logger.js';
import { broadcastToUI } from '../../websocket/wsServer.js';
import { eventClosedReason } from '../competitions/competitionState.js';
import { loadEventSettings } from '../competitions/eventSettings.js';
import { resultsFile } from '../competitions/files.js';
import { eventDir } from '../competitions/folders.js';
import { chooseRunDuel, finalsOfEvent, finalsRunDuels, recordFinalists } from '../finals.js';
import { isLine } from '../lines.js';
import { changeResults, loadResults, saveResult, writeRows, writesDone } from '../results/eventResults.js';
import { isQualification, nowText, readRows, type ResultRow, STATUS_TEXT } from '../results/rows.js';
import { refreshDuelStarts } from './duelStarts.js';
import { stateOf, unknownLine } from './lineRuns.js';
import { getLive } from './live.js';

/** In finals, the duels decided without a run: a finalist absent is disqualified, or their opponent qualified. */

const log = createLogger('Run');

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
    const row: ResultRow = {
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
    await changeResults(async () => {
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
    const found = await changeResults(async () => {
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
