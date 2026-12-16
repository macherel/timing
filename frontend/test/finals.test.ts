import { describe, expect, it } from 'vitest';
import { awaitedOpponents, duelJustOver, duelSide, openDuels } from '../src/race/finals';
import type { Duel, DuelSide, Finals } from '../src/types';

const side = (bib: string, canRun: boolean): DuelSide => ({ kind: 'finalist', seed: 1, bib, name: `P${bib}`, forfeit: false, canRun, allowed: 1, results: [] });
/** The round robin of 1, 2 and 3: duels 2-3, 1-3, 1-2, with the bibs that had their run in each. */
const robin = (...done: string[][]): Finals => {
  const duels = [['2', '3'], ['1', '3'], ['1', '2']].map(([a, b], index): Duel => {
    const ran = done[index] ?? [];
    const decided = ran.length === 2;
    return { id: `round-robin-${index + 1}`, sides: [side(a, !ran.includes(a)), side(b, !ran.includes(b))], decided, winner: decided ? a : null, tieBreak: false };
  });
  const current = duels.findIndex((duel) => !duel.decided);
  return {
    source: '100m', problem: null, started: true, finalists: [], roundRobin: true, ranking: [],
    rounds: duels.map((duel) => ({ kind: 'roundRobin', of: 3, duels: [duel] })), current: current < 0 ? null : current,
  };
};
const awaited = (finals: Finals, ...taken: string[]) => [...awaitedOpponents(finals, taken).keys()].sort();

describe('round robin', () => {
  it('gives the duels a finalist has left, and the likely next one', () => {
    expect(openDuels(robin(), '1').map(({ duel, opponent }) => [duel.id, opponent.bib])).toEqual([['round-robin-2', '3'], ['round-robin-3', '2']]);
    expect(duelSide(robin(), '1')).toMatchObject({ duel: { id: 'round-robin-2' }, sure: false });
    expect(duelSide(robin(), '1', new Set(['2']))).toMatchObject({ duel: { id: 'round-robin-3' }, sure: true });
    // 2 had their run against 1: that duel first
    expect(duelSide(robin([], [], ['2']), '1', new Set(['3']))).toMatchObject({ duel: { id: 'round-robin-3' }, sure: true });
    expect(openDuels(robin([], ['1', '3'], ['1', '2']), '1')).toEqual([]);
  });

  it('awaits both possible opponents, and nobody for two who meet', () => {
    expect(awaited(robin(), '1')).toEqual(['2', '3']);
    expect(awaited(robin(), '1', '2')).toEqual([]);
    expect(awaited(robin([], ['1', '3']), '1')).toEqual(['2']);
  });

  it('sees any duel of a finalist get over', () => {
    expect(duelJustOver(robin([], [], ['2']), robin([], [], ['1', '2']), '1')).toBe(true);
    expect(duelJustOver(robin([], [], ['2']), robin([], [], ['1', '2']), '3')).toBe(false);
  });
});
