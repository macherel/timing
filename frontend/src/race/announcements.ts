import type { Duel, DuelSide, EventSettings, Finals } from '../types';
import { currentDuels } from './finals';

/**
 * How long, in seconds, the announcement of a duel and that of its winner last, their fade out included, and the
 * animation of the podium, confetti included. The race pages wait for the end of the announcement of a duel.
 */
export interface AnimationSeconds {
  duel: number;
  winner: number;
  podium: number;
}
/** Those of an event without the settings. */
export const ANIMATION_SECONDS: AnimationSeconds = { duel: 6.5, winner: 7.5, podium: 9 };
export const MIN_ANIMATION_SECONDS = 3;
export const MAX_ANIMATION_SECONDS = 30;

export const animationSecondsOf = (settings?: Pick<EventSettings, 'duelSeconds' | 'winnerSeconds' | 'podiumSeconds'> | null): AnimationSeconds => ({
  duel: settings?.duelSeconds ?? ANIMATION_SECONDS.duel,
  winner: settings?.winnerSeconds ?? ANIMATION_SECONDS.winner,
  podium: settings?.podiumSeconds ?? ANIMATION_SECONDS.podium,
});

/**
 * What the live page of finals announces on the whole screen: a duel about to be run, once both finalists are on the
 * lines, and its winner, once it is decided.
 */
export type Announcement =
  | { kind: 'versus'; key: string; duel: Duel; sides: [DuelSide, DuelSide] }
  | { kind: 'winner'; key: string; duel: Duel; winner: DuelSide; loser: DuelSide };

/**
 * The duels formed: their two finalists are on lines (`onLines`, their bibs: selected on a race page, ready or running)
 * and have a run left. A duel is announced each time it is formed, e.g. again after one of them was let go and
 * selected again, or for a run that decides a tie (they had no run left before).
 */
export function duelsOnLines(finals: Finals, onLines: ReadonlySet<string>): Announcement[] {
  return currentDuels(finals)
    .filter((duel) => !duel.decided && duel.sides.every((side) => side.canRun && onLines.has(side.bib!)))
    .map((duel) => ({ kind: 'versus', key: `versus\n${duel.id}`, duel, sides: duel.sides }));
}

/**
 * The duels decided in `after` that were not in `before`, with their winner. Not those won without a duel: against
 * nobody (exempt, or both of the duel before disqualified), or without a run (qualified, or the other one forfeits).
 */
export function duelsJustWon(before: Finals, after: Finals): Announcement[] {
  const undecided = new Set(before.rounds.flatMap((round) => round.duels.filter((duel) => !duel.decided).map((duel) => duel.id)));
  return after.rounds.flatMap((round) =>
    round.duels.flatMap((duel): Announcement[] => {
      const winner = duel.sides.find((side) => side.bib !== null && side.bib === duel.winner);
      const loser = duel.sides.find((side) => side !== winner);
      if (!duel.decided || !undecided.has(duel.id) || !winner || !loser) return [];
      if (loser.bib === null || winner.results.length === 0) return [];
      return [{ kind: 'winner', key: `winner\n${duel.id}\n${winner.bib}`, duel, winner, loser }];
    }),
  );
}
