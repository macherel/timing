import type { EventSettings, Precision } from '../../shared/eventSettings.js';
import type { RunResult } from '../../shared/messages.js';
import { countsAsAttempt, withinAttempts } from '../../shared/results.js';
import type { Value } from '../../shared/udaTemplate.js';
import type { ExportParticipant } from '../competitions/participants.js';
import { isQualification, type ResultRow, statusOf, toResult, updatedAt } from './rows.js';

/** What the rankings and the UDA export of an event are made from. */

/**
 * The variables of the templates of the UDA export (see udaResults) for each participant of the list, and any other
 * bib with runs, by bib: also those of the header (common). In finals, `ranks` are the places known so far, by bib: the
 * rank is then the place, not that of the best result. Those `unranked` (see rankedFilter) share the place of the next
 * one behind, and are left out of the places in a category too.
 */
export function participantLines(
    rows: ResultRow[],
    participants: (string | ExportParticipant)[],
    settings: Pick<EventSettings, 'measure' | 'best' | 'precision' | 'rounding'> & Partial<Pick<EventSettings, 'attempts'>>,
    names: { competition: string; event: string },
    ranks: Map<string, number> | null = null,
    unranked: ReadonlySet<string> = new Set()
): { common: Record<string, Value>; lines: { bib: string; vars: Record<string, Value>; participant: ExportParticipant }[] } {
    const { measure, precision, rounding } = settings;
    const best = measure === 'distance' ? 'longest' : settings.best;
    const listed = participants.map((p) => (typeof p === 'string' ? exportParticipant(p, '') : p));
    const byBib = new Map(listed.map((p) => [p.bib, p]));
    // Each bib with its best counted run: undefined without a run, null with no valid one
    const bestOf = new Map<string, RunResult | null | undefined>(listed.map((p) => [p.bib, undefined]));
    // The runs of each bib, by start
    const runsOf = new Map<string, ResultRow[]>();
    rows = rows.filter((row) => !isQualification(row));
    for (const row of rows) {
        runsOf.set(row.bib, [...(runsOf.get(row.bib) ?? []), row]);
        if (!byBib.has(row.bib)) byBib.set(row.bib, exportParticipant(row.bib, row.name));
        if (!bestOf.has(row.bib)) bestOf.set(row.bib, undefined);
    }
    for (const runs of runsOf.values()) runs.sort((a, b) => startMs(a) - startMs(b));
    const results = rows.map((row) => ({ row, result: toResult(row, { measure, precision, rounding }) }));
    const rowOf = new Map(results.flatMap(({ row, result }) => (result ? [[result, row] as const] : [])));
    // A result of null (valid without a time) is kept as it is: it gives no time
    const counted = new Set(withinAttempts(results.flatMap(({ result }) => (result ? [result] : [])), settings.attempts ?? null));
    // The attempts counted of each bib (OK and DQ), by start
    const attemptsOf = new Map<string, RunResult[]>();
    for (const result of counted) if (countsAsAttempt(result)) attemptsOf.set(result.bib, [...(attemptsOf.get(result.bib) ?? []), result]);
    for (const attempts of attemptsOf.values()) attempts.sort((a, b) => startMs(rowOf.get(a)!) - startMs(rowOf.get(b)!));
    for (const { row, result } of results) {
        if (result && !counted.has(result)) continue;
        const current = bestOf.get(row.bib);
        if (!result || result.status === 'invalid') {
            if (current === undefined) bestOf.set(row.bib, null);
            continue;
        }
        if (!current || isBetter(result, current, best)) bestOf.set(row.bib, result);
    }

    const perSecond = UNITS_PER_SECOND[precision];
    const unitsOf = (result: RunResult) => Math.round((result.timeMs! * perSecond) / 1000);
    // The value ranked: the time in units of the precision, or the distance
    const valueOf = (result: RunResult) => (measure === 'distance' ? result.distanceCm! : unitsOf(result));
    // The best result when it is OK (its time or distance known), else null
    const okResult = (result: RunResult | null | undefined): RunResult | null =>
        result && result.status === 'ok' && (measure === 'distance' ? result.distanceCm !== null : result.timeMs !== null) ? result : null;
    const okResults = [...bestOf].flatMap(([bib, result]) => {
        const ok = okResult(result);
        if (!ok) return [];
        const value = valueOf(ok);
        // The number of the attempt that first reached the best result, which breaks a tie: the earliest ranks first
        const attempt = 1 + (attemptsOf.get(bib) ?? []).findIndex((other) => okResult(other) && valueOf(other) === value);
        return [{ bib, value, attempt, category: byBib.get(bib)!.category }];
    });
    type Ranked = { value: number; attempt: number };
    // Better: a better result, or the same one reached at an earlier attempt
    const better = (a: Ranked, b: Ranked) =>
        a.value === b.value ? a.attempt < b.attempt : best === 'longest' ? a.value > b.value : a.value < b.value;
    const rankOf = (entry: Ranked, among: Ranked[]) => 1 + among.filter((other) => better(other, entry)).length;
    // In finals: the place, and how many of the category are placed before
    const finalsRank = (bib: string): Value => ranks?.get(bib) ?? '';
    const finalsCategoryRank = (bib: string, category: string): Value => {
        const place = ranks?.get(bib);
        if (ranks === null || place === undefined) return '';
        return 1 + [...ranks].filter(([other, rank]) => rank < place && !unranked.has(other) && byBib.get(other)?.category === category).length;
    };
    const common = { competition: names.competition, event: names.event, measure, count: bestOf.size };
    const lines = [...bestOf].map(([bib, result]) => {
        const participant = byBib.get(bib)!;
        const ok = okResult(result);
        const status = ok ? 'OK' : result === undefined ? 'DNS' : result?.status === 'dq' ? 'DQ' : 'DNF';
        const units = ok && measure === 'time' ? unitsOf(ok) : 0;
        const vars: Record<string, Value> = {
            ...common,
            bib,
            name: participant.name,
            firstName: participant.firstName,
            lastName: participant.lastName,
            category: participant.category,
            status,
            ...runNumbers(runsOf.get(bib) ?? [], ok ? rowOf.get(ok)! : null),
            rank: ranks ? finalsRank(bib) : ok ? rankOf(okResults.find((other) => other.bib === bib)!, okResults) : '',
            categoryRank: ranks ? finalsCategoryRank(bib, participant.category) : ok ? rankOf(okResults.find((other) => other.bib === bib)!, okResults.filter((other) => other.category === participant.category)) : '',
            timeMs: ok && measure === 'time' ? Math.round((units * 1000) / perSecond) : 0,
            units,
            minutes: Math.floor(units / (60 * perSecond)),
            seconds: Math.floor(units / perSecond) % 60,
            fraction: units % perSecond,
            distance: ok && measure === 'distance' ? ok.distanceCm! : 0,
        };
        return { bib, vars, participant };
    });
    return { common, lines };
}

/** When a run started, in milliseconds (its last change when its start cannot be read), to sort runs. */
export function startMs(row: ResultRow): number {
    try {
        return Temporal.Instant.from(row.start).epochMilliseconds;
    } catch {
        return updatedAt(row).epochMilliseconds;
    }
}

/**
 * The counts of the runs of a participant (sorted by start) for the UDA export: runs (all of them), okRuns, attempts
 * (OK and DQ: the runs that use an attempt), and the number of the run of their best result (null: not OK) among all
 * their runs (bestRun) and among their attempts (bestAttempt), empty without it.
 */
export function runNumbers(runs: ResultRow[], best: ResultRow | null): Record<'runs' | 'okRuns' | 'attempts' | 'bestRun' | 'bestAttempt', Value> {
    const index = best ? runs.indexOf(best) : -1;
    const isAttempt = (row: ResultRow) => countsAsAttempt({ status: statusOf(row) });
    return {
        runs: runs.length,
        okRuns: runs.filter((row) => statusOf(row) === 'ok').length,
        attempts: runs.filter(isAttempt).length,
        bestRun: index === -1 ? '' : index + 1,
        bestAttempt: index === -1 ? '' : runs.slice(0, index + 1).filter(isAttempt).length,
    };
}

/** A participant known by their bib only (no participant file, or a bib with runs that is not in it). */
export const exportParticipant = (bib: string, name: string): ExportParticipant => ({ bib, name, category: '', firstName: '', lastName: '', columns: {} });

// Units of a precision in a second: the fraction of the UDA export is in this unit
const UNITS_PER_SECOND: Record<Precision, number> = { second: 1, tenth: 10, hundredth: 100, thousandth: 1000 };

/**
 * An OK run beats a DQ; between OK runs, the shorter time wins (the longer one for a slow race), the longer distance for
 * a distance.
 */
export function isBetter(result: RunResult, than: RunResult, best: EventSettings['best']): boolean {
    if (result.status !== than.status) return result.status === 'ok';
    if (result.status !== 'ok') return false;
    const value = result.distanceCm ?? result.timeMs!;
    const other = than.distanceCm ?? than.timeMs!;
    return best === 'longest' ? value > other : value < other;
}
