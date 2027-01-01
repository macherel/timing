import type { Duel, DuelSide, Finalist, FinalsRanking, FinalsRound, RunResult } from '../shared/messages.js';
import { countsAsAttempt, eliminatedAt } from '../shared/results.js';

/**
 * The bracket of the finals of an event (see finals.ts), worked out from its finalists and their runs: it is never
 * written, so a result corrected afterwards changes the duels that depend on it.
 *
 * Knockout: the first finalist meets the last one, the second the one before the last, and so on, placed so that the
 * first two can only meet in the final. When the number of finalists is not a power of two, the first ones are exempt
 * from the first round. The losers of the semifinals can meet in a small final, before the final.
 * Three finalists: a round robin, each meets the two others, in any order.
 *
 * A run belongs to a duel by its `duel`, written with it in the results file.
 */

export interface BracketRules {
    // Runs of each finalist in a duel, the best one counts. null: only limited by attemptsPerDistance
    attempts: number | null;
    // For a distance: a finalist who failed as many times at one distance has finished their duel
    attemptsPerDistance: number | null;
    best: 'shortest' | 'longest';
    measure: 'time' | 'distance';
    smallFinal: boolean;
    // The finalist qualified without a run in a duel, by id of the duel (see qualifyFinalist)
    qualified?: ReadonlyMap<string, string>;
}

export interface Bracket {
    roundRobin: boolean;
    rounds: FinalsRound[];
    current: number | null;
    ranking: FinalsRanking[];
}

/**
 * Who is on a side of a duel: a finalist, the winner (or loser) of a duel not decided yet, nobody (the other one is
 * exempt), or nobody from a duel decided without winner (both disqualified, or both forfeit).
 */
type Slot = Finalist | 'pending' | 'empty' | 'none';

/** The seeds of a bracket of `size` places (a power of two), from top to bottom: 1-8, 4-5, 2-7, 3-6 for 8. */
export function seedOrder(size: number): number[] {
    let order = [1];
    while (order.length < size) order = order.flatMap((seed) => [seed, order.length * 2 + 1 - seed]);
    return order;
}

const valueOf = (run: RunResult, rules: BracketRules) => (run.status !== 'ok' ? null : rules.measure === 'distance' ? run.distanceCm : run.timeMs);
const beats = (a: number, b: number, rules: BracketRules) => (rules.best === 'longest' || rules.measure === 'distance' ? a > b : a < b);

/** The result of a finalist in a duel: their best valid one, null when none is valid. */
function bestOf(runs: RunResult[], rules: BracketRules): number | null {
    return runs
        .map((run) => valueOf(run, rules))
        .reduce((best, value) => (value !== null && (best === null || beats(value, best, rules)) ? value : best), null);
}

/** The runs of a finalist in a duel (those that count as attempts): the planned ones, then those that decide a tie. */
function splitRuns(runs: RunResult[], rules: BracketRules): { planned: RunResult[]; done: boolean; extra: RunResult[] } {
    const isDone = (planned: RunResult[]) =>
        (rules.attempts !== null && planned.length >= rules.attempts) ||
        (rules.attemptsPerDistance !== null && eliminatedAt(planned, rules.attemptsPerDistance) !== null);
    const planned: RunResult[] = [];
    while (planned.length < runs.length && !isDone(planned)) planned.push(runs[planned.length]);
    return { planned, done: isDone(planned), extra: runs.slice(planned.length) };
}

const isFinalist = (slot: Slot): slot is Finalist => typeof slot !== 'string';

function sideOf(slot: Slot): DuelSide {
    const base = { results: [], canRun: false, allowed: null };
    if (!isFinalist(slot)) return { ...base, kind: slot, seed: null, bib: null, name: '', forfeit: false };
    return { ...base, kind: 'finalist', seed: slot.seed, bib: slot.bib, name: slot.name, forfeit: slot.forfeit };
}

/**
 * A duel, from the runs of the event. It is decided once both finalists had their runs: the best valid result wins,
 * and a finalist without a valid result loses. A tie (the same result) is decided by one more run each, as many times
 * as needed. A duel without any valid result (both disqualified) has no winner: no one goes on from it.
 * A finalist who forfeits loses a duel that is not decided; one without opponent wins it. A finalist qualified in it
 * without a run wins it, whatever the runs.
 */
function playDuel(id: string, slots: [Slot, Slot], runs: RunResult[], rules: BracketRules): Duel {
    const sides = slots.map(sideOf) as [DuelSide, DuelSide];
    const duel: Duel = { id, sides, decided: false, winner: null, tieBreak: false };
    const [a, b] = slots;
    if (a === 'pending' || b === 'pending') return duel;
    const decide = (winner: Slot | null): Duel => {
        for (const side of sides) side.canRun = false;
        return { ...duel, decided: true, winner: winner && isFinalist(winner) ? winner.bib : null, tieBreak: false };
    };
    if (!isFinalist(a) || !isFinalist(b)) return decide(isFinalist(a) ? a : b);
    const qualified = rules.qualified?.get(id);
    if (qualified === a.bib || qualified === b.bib) {
        const decided = decide(qualified === a.bib ? a : b);
        decided.sides[qualified === a.bib ? 0 : 1].qualified = true;
        return decided;
    }

    const [runsA, runsB] = [a, b].map((finalist) =>
        splitRuns(runs.filter((run) => run.duel === id && run.bib === finalist.bib && countsAsAttempt(run)), rules),
    );
    const show = (side: DuelSide, shown: RunResult[]) => side.results.push({ value: bestOf(shown, rules), dq: bestOf(shown, rules) === null });
    if (runsA.planned.length > 0) show(sides[0], runsA.planned);
    if (runsB.planned.length > 0) show(sides[1], runsB.planned);
    const planned: [number | null, number | null] = [bestOf(runsA.planned, rules), bestOf(runsB.planned, rules)];

    const winnerOf = (valueA: number | null, valueB: number | null): Finalist | null => {
        if (valueA === valueB) return null;
        if (valueA === null) return b;
        if (valueB === null) return a;
        return beats(valueA, valueB, rules) ? a : b;
    };
    /** Waits for the runs missing, unless a finalist forfeits. */
    const wait = (missing: [boolean, boolean], allowed: [number | null, number | null], tieBreak: boolean): Duel => {
        if (a.forfeit || b.forfeit) return decide(a.forfeit ? (b.forfeit ? null : b) : a);
        sides.forEach((side, index) => {
            side.canRun = missing[index];
            side.allowed = allowed[index];
        });
        return { ...duel, tieBreak };
    };

    if (!runsA.done || !runsB.done) return wait([!runsA.done, !runsB.done], [rules.attempts, rules.attempts], false);
    const winner = winnerOf(...planned);
    if (winner) return decide(winner);
    if (planned[0] === null) return decide(null);
    for (let n = 0; ; n++) {
        const [extraA, extraB] = [runsA.extra[n], runsB.extra[n]];
        if (extraA) show(sides[0], [extraA]);
        if (extraB) show(sides[1], [extraB]);
        if (!extraA || !extraB) return wait([!extraA, !extraB], [runsA.planned.length + n + 1, runsB.planned.length + n + 1], true);
        const decided = winnerOf(valueOf(extraA, rules), valueOf(extraB, rules));
        if (decided) return decide(decided);
    }
}

/** The bracket of finalists (at least two, by seed), with the runs of the event, oldest first. */
export function buildBracket(finalists: Finalist[], runs: RunResult[], asked: BracketRules): Bracket {
    // A duel must end: one run each unless the settings say otherwise
    const perDistance = asked.measure === 'distance' ? asked.attemptsPerDistance : null;
    const rules = { ...asked, attemptsPerDistance: perDistance, attempts: asked.attempts ?? (perDistance === null ? 1 : null) };
    const bracket = finalists.length === 3 ? roundRobin(finalists, runs, rules) : knockout(finalists, runs, rules);
    const current = bracket.rounds.findIndex((round) => round.duels.some((duel) => !duel.decided));
    // Only the duels of the current round can be run; those of a round robin, in any order
    bracket.rounds.forEach((round, index) => {
        if (index !== current && !bracket.roundRobin) for (const duel of round.duels) for (const side of duel.sides) side.canRun = false;
    });
    return { ...bracket, current: current === -1 ? null : current };
}

function knockout(finalists: Finalist[], runs: RunResult[], rules: BracketRules): Omit<Bracket, 'current'> {
    const size = 2 ** Math.ceil(Math.log2(finalists.length));
    const byBib = new Map(finalists.map((finalist) => [finalist.bib, finalist]));
    const rounds: FinalsRound[] = [];
    const ranks = new Map<string, number>();
    // The places not given yet: the losers of a round take the last ones, by seed
    let places = finalists.length;
    const place = (losers: Finalist[]) => {
        for (const loser of [...losers].sort((a, b) => b.seed - a.seed)) ranks.set(loser.bib, places--);
    };
    // Both disqualified: neither goes on, to the small final either
    const bothDisqualified = (duel: Duel) => duel.decided && duel.winner === null && duel.sides.every((side) => side.kind === 'finalist' && !side.forfeit);
    const losersOf = (duel: Duel) =>
        duel.decided ? duel.sides.flatMap((side) => (side.bib !== null && side.bib !== duel.winner ? [byBib.get(side.bib)!] : [])) : [];
    const winnerOf = (duel: Duel): Slot => (!duel.decided ? 'pending' : duel.winner === null ? 'none' : byBib.get(duel.winner)!);
    // The places of the losers of a round are known once it is over, and those of the rounds before it
    let placing = true;
    const placeRound = (duels: Duel[], losers: Finalist[]) => {
        placing = placing && duels.every((duel) => duel.decided);
        if (!placing) return;
        // Those disqualified both in their duel after those who lost theirs
        const disqualified = new Set(duels.filter((duel) => bothDisqualified(duel)).flatMap((duel) => duel.sides.map((side) => side.bib)));
        place(losers.filter((loser) => disqualified.has(loser.bib)));
        place(losers.filter((loser) => !disqualified.has(loser.bib)));
    };

    let slots: Slot[] = seedOrder(size).map((seed) => finalists[seed - 1] ?? 'empty');
    for (let of = size; of >= 2; of /= 2) {
        const pairs = Array.from({ length: of / 2 }, (_, index) => [slots[2 * index], slots[2 * index + 1]] as [Slot, Slot]);
        const duels = pairs.map((pair, index) => playDuel(of === 2 ? 'final' : `${ROUND_IDS[of] ?? `round-of-${of}`}-${index + 1}`, pair, runs, rules));
        slots = duels.map(winnerOf);
        if (of === 4 && rules.smallFinal) {
            rounds.push({ kind: 'knockout', of, duels });
            // Both forfeit in a semifinal: the first of them by seed keeps the place in the small final; both
            // disqualified: none of them
            const losers = duels.map((duel) => losersOf(duel).sort((a, b) => a.seed - b.seed));
            const toSmallFinal = (index: number) => !bothDisqualified(duels[index]);
            placeRound(duels, losers.flatMap((list, index) => list.slice(toSmallFinal(index) ? 1 : 0)));
            const third = playDuel(
                'small-final',
                duels.map((duel, index): Slot => (!duel.decided ? 'pending' : toSmallFinal(index) ? (losers[index][0] ?? 'empty') : 'none')) as [Slot, Slot],
                runs,
                rules,
            );
            rounds.push({ kind: 'smallFinal', of: 2, duels: [third] });
            placeRound([third], losersOf(third));
            if (placing && third.winner !== null) place([byBib.get(third.winner)!]);
        } else {
            rounds.push({ kind: 'knockout', of, duels });
            placeRound(duels, duels.flatMap(losersOf));
            if (of === 2 && placing && duels[0].winner !== null) place([byBib.get(duels[0].winner)!]);
        }
    }
    const ranking = finalists
        .map(({ bib, name, seed }) => ({ bib, name, seed, rank: ranks.get(bib) ?? null }))
        .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || a.seed - b.seed)
        .map(({ bib, name, rank }) => ({ bib, name, rank }));
    return { roundRobin: false, rounds, ranking };
}

const ROUND_IDS: Record<number, string> = { 8: 'quarterfinal', 4: 'semifinal' };

/**
 * Three finalists, three duels, in any order: the last one listed is between the first two. The ranking: the duels won,
 * then (e.g. one each) the duels finished with a valid result, then the average of these results, then the seed.
 */
function roundRobin(finalists: Finalist[], runs: RunResult[], rules: BracketRules): Omit<Bracket, 'current'> {
    const [first, second, third] = finalists;
    const pairs: [Slot, Slot][] = [[second, third], [first, third], [first, second]];
    const duels = pairs.map((pair, index) => playDuel(`round-robin-${index + 1}`, pair, runs, rules));
    const over = duels.every((duel) => duel.decided);
    const standings = finalists.map((finalist) => {
        // Their result in each duel: the best of its planned runs (those that decide a tie are left out)
        const values = duels.flatMap((duel) => duel.sides.flatMap((side) => (side.bib === finalist.bib ? [side.results[0]?.value ?? null] : [])));
        const valid = values.filter((value) => value !== null);
        return {
            finalist,
            wins: duels.filter((duel) => duel.winner === finalist.bib).length,
            valid: valid.length,
            average: valid.length === 0 ? null : valid.reduce((sum, value) => sum + value, 0) / valid.length,
        };
    });
    standings.sort((a, b) => {
        if (a.wins !== b.wins) return b.wins - a.wins;
        if (a.valid !== b.valid) return b.valid - a.valid;
        if (a.average !== b.average && a.average !== null && b.average !== null) return beats(a.average, b.average, rules) ? -1 : 1;
        return a.finalist.seed - b.finalist.seed;
    });
    return {
        roundRobin: true,
        rounds: duels.map((duel) => ({ kind: 'roundRobin', of: 3, duels: [duel] })),
        ranking: standings.map(({ finalist, wins, valid, average }, index) => ({
            bib: finalist.bib,
            name: finalist.name,
            rank: over ? index + 1 : null,
            wins,
            valid,
            average,
        })),
    };
}
