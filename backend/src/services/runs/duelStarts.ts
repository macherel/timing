import { countsAsAttempt } from '../../shared/results.js';
import { loadEventSettings } from '../competitions/eventSettings.js';
import { eventDir } from '../competitions/folders.js';
import { lineStates, onRunChange, setRun } from './lineRuns.js';
import { getLive } from './live.js';

/** In finals, the starts that wait for the opponent: whether the participants ready on the lines of this computer can go. */

onRunChange(refreshDuelStarts);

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
