import { describe, expect, it } from 'vitest';
import { awaitedOpponents, duelJustOver, duelSide, openDuels } from '../src/race/finals';
import { duelsJustWon, duelsOnLines } from '../src/race/announcements';
import { genericFeatures, genericPortrait, genericPortraitSvg } from '../src/race/genericPortrait';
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

describe('announcements', () => {
  it('finds a duel formed once its two finalists are on lines, while both have a run left', () => {
    expect(duelsOnLines(robin(), new Set(['1']))).toEqual([]);
    const [found] = duelsOnLines(robin(), new Set(['1', '3', '9']));
    expect(found).toMatchObject({ kind: 'versus', key: 'versus\nround-robin-2', duel: { id: 'round-robin-2' } });
    // One of them had their run: not formed (formed again for a run that decides a tie, both having one left)
    expect(duelsOnLines(robin([], ['1']), new Set(['1', '3']))).toEqual([]);
  });

  it('announces the winner of a duel just decided', () => {
    expect(duelsJustWon(robin(), robin([], [], ['1', '2']))).toMatchObject([{ kind: 'winner', winner: { bib: '1' }, loser: { bib: '2' } }]);
    expect(duelsJustWon(robin([], [], ['1', '2']), robin([], [], ['1', '2']))).toEqual([]);
  });

  it('gives the same generic portrait to a bib, and different ones to different bibs', () => {
    expect(genericPortrait('12')).toBe(genericPortrait('12'));
    expect(genericPortrait('12')).toMatch(/^data:image\/svg\+xml/);
    const looks = new Set(Array.from({ length: 30 }, (_, n) => JSON.stringify(genericFeatures(String(n + 1)))));
    expect(looks.size).toBe(30);
  });

  it('writes the bib on the jersey of a generic portrait, escaped and narrowed when long', () => {
    expect(genericPortraitSvg('7')).toContain('>7</text>');
    expect(genericPortraitSvg('<A&B>')).toContain('&#60;A&#38;B&#62;');
    expect(genericPortraitSvg('1234567890')).toMatch(/textLength="74"[^>]*>123456…<\/text>/);
  });
});
