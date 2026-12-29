import { describe, expect, it } from 'vitest';
import { awaitedOpponents, duelJustOver, duelSide, openDuels, podiumOf, podiumSteps } from '../src/race/finals';
import { duelsJustWon, duelsOnLines } from '../src/race/announcements';
import { genericPortrait, genericPortraitSvg, PORTRAIT_STYLES, portraitStyleOf } from '../src/race/genericPortrait';
import type { Duel, DuelSide, Finals } from '../src/types';

const side = (bib: string, canRun: boolean): DuelSide => ({ kind: 'finalist', seed: 1, bib, name: `P${bib}`, forfeit: false, canRun, allowed: 1, results: [] });
/** The round robin of 1, 2 and 3: duels 2-3, 1-3, 1-2, with the bibs that had their run in each. */
const robin = (...done: string[][]): Finals => {
  const duels = [['2', '3'], ['1', '3'], ['1', '2']].map(([a, b], index): Duel => {
    const ran = done[index] ?? [];
    const decided = ran.length === 2;
    const sideOf = (bib: string): DuelSide => ({ ...side(bib, !ran.includes(bib)), results: ran.includes(bib) ? [{ value: 900, dq: false }] : [] });
    return { id: `round-robin-${index + 1}`, sides: [sideOf(a), sideOf(b)], decided, winner: decided ? a : null, tieBreak: false };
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

describe('podium', () => {
  const over = () => robin(['2', '3'], ['1', '3'], ['1', '2']);
  const place = (bib: string, rank: number | null, unranked?: boolean) => ({ bib, name: `P${bib}`, rank, unranked });

  it('has the first three places once the finals are over, not before', () => {
    const ranking = [place('3', 1), place('1', 2), place('2', 3)];
    expect(podiumOf({ ...over(), ranking }).map(({ bib }) => bib)).toEqual(['3', '1', '2']);
    expect(podiumOf({ ...robin(['2', '3']), ranking })).toEqual([]);
  });

  it('leaves out those without a place of their own', () => {
    expect(podiumOf({ ...over(), ranking: [place('3', 1), place('1', 2), place('2', 2, true)] }).map(({ bib }) => bib)).toEqual(['3', '1']);
  });
});

describe('podium steps', () => {
  const place = (bib: string, rank: number, unranked?: boolean) => ({ bib, name: `P${bib}`, rank, unranked });
  const steps = (...ranking: ReturnType<typeof place>[]) =>
    podiumSteps({ ...robin(['2', '3'], ['1', '3'], ['1', '2']), ranking }).map(({ rank, holder, unranked }) => [rank, holder?.bib ?? null, unranked.map(({ bib }) => bib)]);

  it('puts those without a place of their own at the place they share, on no step past the third', () => {
    expect(steps(place('1', 1), place('9', 1, true), place('2', 2), place('3', 3), place('4', 4), place('8', 4, true))).toEqual([[1, '1', ['9']], [2, '2', []], [3, '3', []]]);
  });

  it('keeps a step for them when nobody has its place, and two thirds apart', () => {
    expect(steps(place('1', 1), place('2', 2), place('9', 3, true))).toEqual([[1, '1', []], [2, '2', []], [3, null, ['9']]]);
    expect(steps(place('1', 1), place('2', 2), place('3', 3), place('4', 3), place('9', 3, true))).toEqual([[1, '1', []], [2, '2', []], [3, '3', ['9']], [3, '4', []]]);
    expect(steps(place('9', 1, true))).toEqual([]);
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

  it('announces no winner without a duel: against nobody, or without a run', () => {
    const before = robin();
    const after = robin([], [], ['1', '2']);
    const duel = after.rounds[2].duels[0];
    duel.sides[1] = { ...duel.sides[1], kind: 'none', bib: null, name: '', results: [] };
    expect(duelsJustWon(before, after)).toEqual([]);
    const qualified = robin([], [], ['1', '2']);
    qualified.rounds[2].duels[0].sides[0].results = [];
    expect(duelsJustWon(before, qualified)).toEqual([]);
  });

  // The drawing of a portrait without its bib
  const look = (svg: string) => svg.replace(/<text[^>]*>[^<]*<\/text>/, '');

  it('gives the same generic portrait to a bib in a competition, and different ones to different bibs', () => {
    expect(genericPortrait('12', 'Cup 2026')).toBe(genericPortrait('12', 'Cup 2026'));
    expect(genericPortrait('12', 'Cup 2026')).toMatch(/^data:image\/svg\+xml/);
    for (const style of PORTRAIT_STYLES) {
      const looks = new Set(Array.from({ length: 30 }, (_, n) => look(genericPortraitSvg(String(n + 1), 'Cup 2026', style))));
      expect(looks.size, style).toBeGreaterThanOrEqual(28);
    }
  });

  it('gives a bib another generic portrait in another competition', () => {
    for (const style of PORTRAIT_STYLES) {
      const changed = ['1', '2', '3', '4', '5'].filter((bib) => look(genericPortraitSvg(bib, 'Cup 2026', style)) !== look(genericPortraitSvg(bib, 'Cup 2027', style)));
      expect(changed.length, style).toBeGreaterThanOrEqual(4);
    }
  });

  it('draws each style differently, the default one for an unknown style', () => {
    expect(new Set(PORTRAIT_STYLES.map((style) => genericPortraitSvg('12', 'Cup', style))).size).toBe(PORTRAIT_STYLES.length);
    expect(portraitStyleOf('robot')).toBe('robot');
    expect(portraitStyleOf('cartoon')).toBe('creature');
    expect(portraitStyleOf(undefined)).toBe('creature');
    expect(genericPortraitSvg('12', 'Cup', 'cartoon' as never)).toBe(genericPortraitSvg('12', 'Cup', 'creature'));
  });

  it('writes the bib on the jersey of a generic portrait, escaped and narrowed when long', () => {
    for (const style of PORTRAIT_STYLES) {
      expect(genericPortraitSvg('7', 'Cup', style)).toContain('>7</text>');
      expect(genericPortraitSvg('<A&B>', 'Cup', style)).toContain('&#60;A&#38;B&#62;');
      expect(genericPortraitSvg('1234567890', 'Cup', style)).toMatch(/textLength="74"[^>]*>123456…<\/text>/);
    }
  });
});
