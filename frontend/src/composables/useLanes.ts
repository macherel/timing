import { computed, type Ref } from 'vue';
import { countsAsAttempt, eliminatedAt, sameRun } from '@shared/results';
import { interruptedSince } from '../mirrorLink';
import { findDuel, openDuels } from '../race/finals';
import { competitionName, event } from '../selection';
import type { EventSettings, Finals, LineRun, LiveInstance, RunResult, WaitingFor } from '../types';

/** Whether something is about the selected event. */
export const isHere = (item: { competition: string; event: string } | null | undefined) =>
  !!item && item.competition === competitionName.value && item.event === event.value;

// A line of a computer, shown as a card
export interface Lane {
  key: string;
  instance: LiveInstance;
  line: LineRun;
}

export type CardState =
  | { kind: 'running'; bib: string; name: string; startedAt: string; duel?: string }
  | { kind: 'ready'; bib: string; name: string; distanceCm: number | null; duel?: string; waitingFor?: WaitingFor }
  | { kind: 'selected'; bib: string; name: string }
  | { kind: 'finished'; result: RunResult }
  | { kind: 'waiting' };

/** The lines on which the selected event is run, each shown as a card of the live page, and what each card shows. */
export function useLanes({
  instances,
  finals,
  settings,
  results,
  startedDuelBibs,
}: {
  instances: Ref<LiveInstance[]>;
  finals: Ref<Finals | null>;
  settings: Ref<EventSettings>;
  results: Ref<RunResult[]>;
  // The finalists whose duel is formed on the lines (see useAnnouncements)
  startedDuelBibs: Ref<ReadonlySet<string>>;
}) {
  // The lines that a race page shows with this event, or that are timing a run in it: this computer first
  // On the public mirror cut from the competition, nobody: a run may have ended since, and its clock would go on for ever
  const onTrack = computed(() =>
    (interruptedSince.value ? [] : [...instances.value])
      .sort((a, b) => Number(b.self) - Number(a.self) || a.name.localeCompare(b.name))
      .flatMap((instance) =>
        instance.lines
          .filter(
            (line) =>
              (line.run.status !== 'idle' && isHere(line.run)) ||
              instance.viewing.some((view) => isHere(view) && view.line === line.line),
          )
          .map((line): Lane => ({ key: `${instance.id}\n${line.line}`, instance, line })),
      ),
  );

  /**
   * The participant a line shows before or during their run: running, ready, or selected on its race page, unless they
   * have no attempt left (they cannot run again). Not the one of its last result, which stays while they are selected
   * (e.g. just after their run). In finals, one selected shows only once their duel is formed on the lines (see
   * startedDuelBibs), or allowed to start without their opponent: until then, the live page shows what it did.
   */
  function laneParticipant({ instance, line }: Lane): { bib: string; name: string } | null {
    const { run, lastResult } = line;
    if ((run.status === 'running' || run.status === 'ready') && isHere(run)) return run.participant;
    const selected = instance.viewing.find(
      (view) => isHere(view) && view.line === line.line && view.participant && !noAttemptLeft(view.participant.bib),
    )?.participant;
    const last = lastResult && isHere(lastResult) ? lastResult : null;
    if (!selected || selected.bib === last?.result.bib) return null;
    return !finals.value || finals.value.problem || selected.alone || startedDuelBibs.value.has(selected.bib) ? selected : null;
  }

  function cardState(lane: Lane): CardState {
    const { run, lastResult } = lane.line;
    if (run.status === 'running' && isHere(run)) {
      return { kind: 'running', bib: run.participant.bib, name: run.participant.name, startedAt: run.startedAt, duel: run.duel };
    }
    if (run.status === 'ready' && isHere(run)) {
      return { kind: 'ready', bib: run.participant.bib, name: run.participant.name, distanceCm: run.distanceCm ?? null, duel: run.duel, waitingFor: run.waitingFor };
    }
    const selected = laneParticipant(lane);
    if (selected) return { kind: 'selected', bib: selected.bib, name: selected.name };
    const last = lastResult && isHere(lastResult) ? lastResult : null;
    if (last && finals.value && !finals.value.problem) {
      // In finals, the result of a duel goes once a finalist of another one shows on another line (the next duel
      // starts), or had a run since (e.g. allowed to start without their opponent)
      const duel = findDuel(finals.value, last.result.bib, last.result.duel)?.duel;
      const inDuel = (bib: string) => bib === last.result.bib || !!duel?.sides.some((side) => side.bib === bib);
      const next = onTrack.value.some((other) => {
        if (other.key === lane.key) return false;
        const participant = laneParticipant(other);
        if (participant !== null) return !inDuel(participant.bib);
        const theirs = other.line.lastResult;
        return !!theirs && isHere(theirs) && !inDuel(theirs.result.bib) && Date.parse(theirs.endedAt) > Date.parse(last.endedAt);
      });
      if (next) return { kind: 'waiting' };
    }
    if (last) {
      // The saved result, so a status changed since (DQ, invalid, valid again) shows here too
      return { kind: 'finished', result: results.value.find((r) => sameRun(r, last.result)) ?? last.result };
    }
    return { kind: 'waiting' };
  }

  /** Whether a participant used all the attempts of the event, or is eliminated (same rule as the race page). */
  function noAttemptLeft(bib: string): boolean {
    if (finals.value) return openDuels(finals.value, bib).length === 0;
    const runs = results.value.filter((result) => result.bib === bib);
    if (settings.value.attempts !== null && runs.filter(countsAsAttempt).length >= settings.value.attempts) return true;
    return settings.value.measure === 'distance' && eliminatedAt(runs, settings.value.attemptsPerDistance) !== null;
  }

  // The participants on the lines, selected or not yet done
  const onLines = computed(
    () => new Set(onTrack.value.map(cardState).flatMap((state) => (state.kind === 'selected' || state.kind === 'ready' || state.kind === 'running' ? [state.bib] : []))),
  );

  return { onTrack, cardState, onLines };
}
