import type { Duel, DuelSide, Finals, FinalsRanking, FinalsRound, WaitingFor } from '../types';

export type Translate = (key: string, named: Record<string, unknown>) => string;

/**
 * The duels of the current round between two finalists (an exempt one has nobody to meet). The three of a round robin, until
 * they are all over: they are run in any order.
 */
export function currentDuels(finals: Finals): Duel[] {
  if (finals.current === null) return [];
  const duels = finals.roundRobin ? finals.rounds.flatMap((round) => round.duels) : finals.rounds[finals.current].duels;
  return duels.filter((duel) => duel.sides.every((side) => side.kind === 'finalist'));
}

/** A duel seen from one of its finalists. */
export interface OwnDuel {
  duel: Duel;
  side: DuelSide;
  opponent: DuelSide;
}

function ownDuels(finals: Finals, bib: string): OwnDuel[] {
  return currentDuels(finals).flatMap((duel) =>
    duel.sides.flatMap((side, index) => (side.bib === bib ? [{ duel, side, opponent: duel.sides[1 - index] }] : [])),
  );
}

/** The duels where a finalist has a run left now: one at most, but two at first in a round robin. */
export const openDuels = (finals: Finals, bib: string): OwnDuel[] => ownDuels(finals, bib).filter(({ side }) => side.canRun);

/**
 * The duel of a finalist in the current round, or null. In a round robin, that of their next run, as the server chooses
 * it: the one whose opponent had their run, then the one whose opponent is on another line (`onLines`, bibs), then the
 * first one (a guess: not `sure`); the last one when they have no run left.
 */
export function duelSide(finals: Finals, bib: string, onLines: ReadonlySet<string> = new Set()): (OwnDuel & { sure: boolean }) | null {
  const open = openDuels(finals, bib);
  const known = open.find(({ opponent }) => !opponent.canRun) ?? open.find(({ opponent }) => onLines.has(opponent.bib!));
  const found = known ?? open[0] ?? ownDuels(finals, bib).at(-1);
  return found ? { ...found, sure: known !== undefined || open.length <= 1 } : null;
}

/** Whether a duel of a finalist, not decided yet in the current round of `before`, is over in `after`. */
export function duelJustOver(before: Finals, after: Finals, bib: string): boolean {
  const undecided = new Set(ownDuels(before, bib).flatMap(({ duel }) => (duel.decided ? [] : [duel.id])));
  return after.rounds.some((round) => round.duels.some((duel) => undecided.has(duel.id) && duel.decided));
}

/**
 * The finalists awaited on a line: those who have a run left in a duel of a finalist taken on another line (`taken`,
 * their bibs) and are on no line themselves, with their opponent, by bib. Nobody is awaited for two finalists who are on
 * two lines already, to meet each other.
 */
export function awaitedOpponents(finals: Finals, taken: Iterable<string>): Map<string, DuelSide> {
  const bibs = new Set(taken);
  const duels = currentDuels(finals).filter((duel) => !duel.decided);
  const met = new Set(duels.filter(({ sides }) => sides.every((side) => bibs.has(side.bib!))).flatMap(({ sides }) => sides.map((side) => side.bib)));
  const awaited = new Map<string, DuelSide>();
  for (const { sides } of duels) {
    for (const [side, opponent] of [sides, [sides[1], sides[0]]]) {
      if (side.canRun && !bibs.has(side.bib!) && bibs.has(opponent.bib!) && !met.has(opponent.bib)) awaited.set(side.bib!, opponent);
    }
  }
  return awaited;
}

/**
 * The first three places of finals that are over (two are third without a small final), the best first; nobody before.
 * Without the finalists who have no place of their own (see rankedFilter).
 */
export function podiumOf(finals: Finals): FinalsRanking[] {
  if (finals.problem || finals.current !== null) return [];
  return finals.ranking.filter(({ rank, unranked }) => rank !== null && rank <= 3 && !unranked).slice(0, 4);
}

/** A step of the podium: who has the place, and the finalists without a place of their own who share it. */
export interface PodiumStep {
  rank: number;
  // null: only finalists without a place of their own are at this place
  holder: FinalsRanking | null;
  unranked: FinalsRanking[];
}

/** The steps of the podium of the live page, the best first (none when nobody has a place of their own, see podiumOf). */
export function podiumSteps(finals: Finals): PodiumStep[] {
  const holders = podiumOf(finals);
  if (holders.length === 0) return [];
  return [1, 2, 3].flatMap((rank): PodiumStep[] => {
    const unranked = finals.ranking.filter((entry) => entry.unranked && entry.rank === rank);
    const own = holders.filter((entry) => entry.rank === rank);
    if (own.length === 0) return unranked.length > 0 ? [{ rank, holder: null, unranked }] : [];
    return own.map((holder, index) => ({ rank, holder, unranked: index === 0 ? unranked : [] }));
  });
}

/** The mark after their name, on the pages and in the PDF. */
export const UNRANKED_MARK = '*';

/** The finalists without a place of their own in the ranking (see rankedFilter), by bib: marked after their name. */
export const unrankedBibs = (finals: Finals | null): ReadonlySet<string> => new Set(finals?.ranking.flatMap(({ bib, unranked }) => (unranked ? [bib] : [])));

/** The key of the clock of a finalist running in a duel. */
export const clockKey = (duel: string, bib: string) => `${duel}\n${bib}`;

/** Who a finalist ready waits for, e.g. "12 Léa", or "12 Léa / 7 Hugo" when they can meet either. */
export function waitedFor({ bib, name, or }: WaitingFor): string {
  return [{ bib, name }, ...(or ? [or] : [])].map((other) => `${other.bib} ${other.name}`).join(' / ');
}

/** The duel of a run of a finalist, by its id, or their duel in the current round. */
export function findDuel(finals: Finals, bib: string, id: string | undefined): { duel: Duel } | null {
  const duel = finals.rounds.flatMap((round) => round.duels).find((other) => other.id === id && other.sides.some((side) => side.bib === bib));
  return duel ? { duel } : duelSide(finals, bib);
}

/** The result of the opponent of a finalist in a duel that theirs compares to: in a tie, that of the same extra run. */
export function opponentValue(duel: Duel, bib: string): number | null {
  const own = duel.sides.find((side) => side.bib === bib);
  const opponent = duel.sides.find((side) => side.bib !== bib);
  return opponent?.results[duel.tieBreak ? (own?.results.length ?? 0) : 0]?.value ?? null;
}

/** The name of a round, e.g. "Semifinals"; `index` is its place among the rounds (for a duel of a round robin). */
export function roundLabel(round: FinalsRound, index: number, t: Translate): string {
  if (round.kind === 'smallFinal') return t('finals.smallFinal', {});
  if (round.kind === 'roundRobin') return t('finals.roundRobinDuel', { n: index + 1 });
  if (round.of === 2) return t('finals.final', {});
  if (round.of === 4) return t('finals.semifinals', {});
  if (round.of === 8) return t('finals.quarterfinals', {});
  if (round.of === 16) return t('finals.round16', {});
  if (round.of === 32) return t('finals.round32', {});
  return t('finals.round64', {});
}

/** The name of a duel, e.g. "Semifinal 2". */
export function duelLabel(finals: Finals, id: string, t: Translate): string {
  for (const [index, round] of finals.rounds.entries()) {
    const n = round.duels.findIndex((duel) => duel.id === id) + 1;
    if (n === 0) continue;
    if (round.kind !== 'knockout' || round.of === 2) return roundLabel(round, index, t);
    if (round.of === 4) return t('finals.semifinalN', { n });
    if (round.of === 8) return t('finals.quarterfinalN', { n });
    if (round.of === 16) return t('finals.round16N', { n });
    if (round.of === 32) return t('finals.round32N', { n });
    return t('finals.round64N', { n });
  }
  return '';
}
