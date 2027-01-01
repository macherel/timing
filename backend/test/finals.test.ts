import { describe, expect, it } from 'vitest';
import { rankedPlaces } from '../src/services/finals.js';
import { type Bracket, type BracketRules, buildBracket, seedOrder } from '../src/services/finalsBracket.js';
import type { Finalist, RunResult } from '../src/shared/messages.js';

/** Finalists with their seed as their bib. */
const finalists = (count: number, forfeits: number[] = []): Finalist[] =>
    Array.from({ length: count }, (_, index) => ({ seed: index + 1, bib: String(index + 1), name: `P${index + 1}`, category: '', forfeit: forfeits.includes(index + 1) }));

const RULES: BracketRules = { attempts: null, attemptsPerDistance: null, best: 'shortest', measure: 'time', smallFinal: false };

/** A run in a duel: its time in ms (or distance in cm), or 'dq' or 'invalid'. */
type Result = number | 'dq' | 'invalid';
const run = (duel: string, bib: number, result: Result): RunResult => ({
    bib: String(bib), name: `P${bib}`, start: '2026-11-05T10:00:00Z', finish: null, computer: null, line: null, duel,
    timeMs: typeof result === 'number' ? result : null,
    distanceCm: typeof result === 'number' ? result : null,
    status: typeof result === 'number' ? 'ok' : result,
});
const duel = (id: string, a: number, resultA: Result, b: number, resultB: Result) => [run(id, a, resultA), run(id, b, resultB)];
const pairs = (bracket: Bracket) => bracket.rounds.map((round) => round.duels.map((d) => d.sides.map((side) => side.bib ?? side.kind).join('-')));
const ranks = (bracket: Bracket) => Object.fromEntries(bracket.ranking.map(({ bib, rank }) => [bib, rank]));
const canRun = (bracket: Bracket) => bracket.rounds.flatMap((round) => round.duels.flatMap((d) => d.sides.filter((side) => side.canRun).map((side) => side.bib)));

describe('knockout', () => {
    it('pairs the first with the last, the first two apart', () => {
        expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
        expect(pairs(buildBracket(finalists(8), [], RULES))).toEqual([['1-8', '4-5', '2-7', '3-6'], ['pending-pending', 'pending-pending'], ['pending-pending']]);
        expect(pairs(buildBracket(finalists(2), [], RULES))).toEqual([['1-2']]);
    });

    it('exempts the first ones when the bracket is not full', () => {
        const bracket = buildBracket(finalists(6), [], RULES);
        expect(pairs(bracket)).toEqual([['1-empty', '4-5', '2-empty', '3-6'], ['1-pending', '2-pending'], ['pending-pending']]);
        expect(bracket.current).toBe(0);
        expect(canRun(bracket)).toEqual(['4', '5', '3', '6']);
    });

    it('opens the next round once every duel of the current one is decided', () => {
        const first = duel('semifinal-1', 1, 900, 4, 800);
        const half = buildBracket(finalists(4), first, RULES);
        expect(half.current).toBe(0);
        expect(canRun(half)).toEqual(['2', '3']);
        const next = buildBracket(finalists(4), [...first, ...duel('semifinal-2', 2, 900, 3, 'dq')], RULES);
        expect(pairs(next)[1]).toEqual(['4-2']);
        expect(canRun(next)).toEqual(['4', '2']);
        // The losers, by seed
        expect(ranks(next)).toEqual({ 1: 3, 3: 4, 2: null, 4: null });
    });

    it('runs the small final before the final, for the places 3 and 4', () => {
        const rules = { ...RULES, smallFinal: true };
        const semis = [...duel('semifinal-1', 1, 800, 4, 900), ...duel('semifinal-2', 2, 800, 3, 900)];
        const small = buildBracket(finalists(4), semis, rules);
        expect(small.rounds.map((round) => round.kind)).toEqual(['knockout', 'smallFinal', 'knockout']);
        expect(canRun(small)).toEqual(['4', '3']);
        expect(ranks(small)).toEqual({ 1: null, 2: null, 3: null, 4: null });
        const over = buildBracket(finalists(4), [...semis, ...duel('small-final', 4, 700, 3, 900), ...duel('final', 1, 900, 2, 800)], rules);
        expect(over.current).toBeNull();
        expect(ranks(over)).toEqual({ 2: 1, 1: 2, 4: 3, 3: 4 });
        expect(over.ranking.map(({ bib }) => bib)).toEqual(['2', '1', '4', '3']);
    });

    it('decides a tie by one more run each', () => {
        const tie = buildBracket(finalists(2), duel('final', 1, 800, 2, 800), RULES);
        expect(tie.rounds[0].duels[0]).toMatchObject({ decided: false, tieBreak: true });
        expect(tie.rounds[0].duels[0].sides.map((side) => side.allowed)).toEqual([2, 2]);
        const tieBreak = [...duel('final', 1, 800, 2, 800), run('final', 1, 900)];
        expect(canRun(buildBracket(finalists(2), tieBreak, RULES))).toEqual(['2']);
        expect(buildBracket(finalists(2), [...tieBreak, run('final', 2, 950)], RULES).rounds[0].duels[0].winner).toBe('1');
    });

    it('sends no one on from a duel where both are disqualified: no more run, the next opponent wins', () => {
        const runs = [...duel('semifinal-1', 1, 'dq', 4, 'dq'), ...duel('semifinal-2', 2, 800, 3, 900)];
        const bracket = buildBracket(finalists(4), runs, RULES);
        expect(bracket.rounds[0].duels[0]).toMatchObject({ decided: true, winner: null, tieBreak: false });
        expect(canRun(bracket)).toEqual([]);
        expect(pairs(bracket)[1]).toEqual(['none-2']);
        expect(bracket.rounds[1].duels[0]).toMatchObject({ decided: true, winner: '2' });
        expect(bracket.current).toBeNull();
        expect(ranks(bracket)).toEqual({ 2: 1, 3: 2, 1: 3, 4: 4 });
    });

    it('sends neither to the small final', () => {
        const runs = [...duel('semifinal-1', 1, 'dq', 4, 'dq'), ...duel('semifinal-2', 2, 800, 3, 900)];
        const bracket = buildBracket(finalists(4), runs, { ...RULES, smallFinal: true });
        expect(pairs(bracket)).toEqual([['1-4', '2-3'], ['none-3'], ['none-2']]);
        expect(bracket.current).toBeNull();
        expect(ranks(bracket)).toEqual({ 2: 1, 3: 2, 1: 3, 4: 4 });
    });

    it('keeps the best of several attempts, and ignores invalid runs and those of another duel', () => {
        const runs = [run('final', 1, 900), run('final', 1, 'invalid'), run('final', 2, 850), run('final', 2, 'dq'), run('semifinal-1', 1, 100)];
        const rules = { ...RULES, attempts: 2 };
        expect(canRun(buildBracket(finalists(2), runs, rules))).toEqual(['1']);
        expect(buildBracket(finalists(2), [...runs, run('final', 1, 840)], rules).rounds[0].duels[0].winner).toBe('1');
    });

    it('follows the rule of the best result', () => {
        const runs = duel('final', 1, 800, 2, 900);
        expect(buildBracket(finalists(2), runs, { ...RULES, best: 'longest' }).rounds[0].duels[0].winner).toBe('2');
        expect(buildBracket(finalists(2), runs, { ...RULES, measure: 'distance' }).rounds[0].duels[0].winner).toBe('2');
    });

    it('ends a duel at a distance once both failed all their attempts at one distance', () => {
        const rules: BracketRules = { ...RULES, measure: 'distance', attemptsPerDistance: 1 };
        const runs = [run('final', 1, 200), run('final', 1, 210), run('final', 2, 200)];
        const failed = (bib: number, distance: number): RunResult => ({ ...run('final', bib, distance), status: 'dq' });
        expect(canRun(buildBracket(finalists(2), [...runs, failed(1, 220)], rules))).toEqual(['2']);
        expect(buildBracket(finalists(2), [...runs, failed(1, 220), failed(2, 210)], rules).rounds[0].duels[0].winner).toBe('1');
    });

    it('makes a finalist who forfeits lose the duels not decided yet only', () => {
        const first = duel('semifinal-1', 1, 800, 4, 900);
        const bracket = buildBracket(finalists(4, [1, 3]), first, RULES);
        expect(pairs(bracket)[1]).toEqual(['1-2']);
        expect(bracket.current).toBeNull();
        expect(ranks(bracket)).toEqual({ 2: 1, 1: 2, 3: 3, 4: 4 });
    });

    it('places everyone when both forfeit', () => {
        const bracket = buildBracket(finalists(4, [1, 4]), duel('semifinal-2', 2, 800, 3, 900), { ...RULES, smallFinal: true });
        expect(Object.values(ranks(bracket)).sort()).toEqual([1, 2, 3, 4]);
        expect(ranks(bracket)[2]).toBe(1);
    });
});

describe('round robin of three finalists', () => {
    const play = (...results: [Result, Result][]) =>
        buildBracket(finalists(3), [[2, 3], [1, 3], [1, 2]].flatMap(([a, b], index) => (results[index] ? duel(`round-robin-${index + 1}`, a, results[index][0], b, results[index][1]) : [])), RULES);

    it('has each meet the others, in any order', () => {
        const bracket = play();
        expect(bracket.roundRobin).toBe(true);
        expect(pairs(bracket)).toEqual([['2-3'], ['1-3'], ['1-2']]);
        expect(canRun(bracket)).toEqual(['2', '3', '1', '3', '1', '2']);
        // The last duel first: the two others are left
        const last = buildBracket(finalists(3), duel('round-robin-3', 1, 800, 2, 900), RULES);
        expect(canRun(last)).toEqual(['2', '3', '1', '3']);
        expect(last.current).toBe(0);
        expect(Object.values(ranks(last))).toEqual([null, null, null]);
        expect(Object.values(ranks(bracket))).toEqual([null, null, null]);
    });

    it('ranks by duels won', () => {
        expect(ranks(play([900, 800], [900, 800], [900, 800]))).toEqual({ 3: 1, 2: 2, 1: 3 });
    });

    it('ranks by duels with a valid result when each won one', () => {
        // 2 beats 3, 3 beats 1 who failed, 1 beats 2: 1 has one valid result only, although the fastest
        expect(ranks(play([900, 950], ['dq', 990], [100, 900]))).toEqual({ 2: 1, 3: 2, 1: 3 });
    });

    it('then by the average of the results', () => {
        // Averages: 1 is 850, 2 is 900, 3 is 825
        expect(ranks(play([850, 900], [900, 750], [800, 950]))).toEqual({ 3: 1, 1: 2, 2: 3 });
    });

    it('goes on after a duel without winner', () => {
        const bracket = play(['dq', 'dq'], [800, 900], [800, 900]);
        expect(bracket.current).toBeNull();
        expect(ranks(bracket)).toEqual({ 1: 1, 2: 2, 3: 3 });
    });
});

describe('places of a part of the finalists (rankedFilter)', () => {
    const entry = (bib: string, rank: number | null) => ({ bib, name: `Rider ${bib}`, rank });
    const foreigners = new Set(['2', '5']);
    const isRanked = (bib: string) => !foreigners.has(bib);

    it('gives the others the place of the next one behind who has one', () => {
        const ranking = [entry('1', 1), entry('2', 2), entry('3', 3), entry('4', 4), entry('5', 5)];
        // After the one whose place they share
        expect(rankedPlaces(ranking, isRanked)).toEqual([
            entry('1', 1),
            entry('3', 2),
            { ...entry('2', 2), unranked: true },
            entry('4', 3),
            // Nobody behind: the place after the last one
            { ...entry('5', 4), unranked: true },
        ]);
    });

    it('counts those not placed yet before those placed', () => {
        // The semifinalists still running, then the losers of the quarterfinals
        const ranking = [entry('1', null), entry('2', null), entry('3', null), entry('6', null), entry('5', 5), entry('4', 6), entry('7', 7)];
        expect(rankedPlaces(ranking, isRanked).map(({ bib, rank }) => [bib, rank])).toEqual([['1', null], ['2', null], ['3', null], ['6', null], ['4', 4], ['5', 4], ['7', 5]]);
    });

    it('keeps the ranking when all have a place of their own', () => {
        const ranking = [entry('1', 1), entry('3', 2)];
        expect(rankedPlaces(ranking, isRanked)).toBe(ranking);
    });
});
