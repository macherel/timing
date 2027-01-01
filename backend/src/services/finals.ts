import fs from 'fs';
import path from 'path';
import yaml from 'yaml';
import type { ParticipantsResponse } from '../shared/api.js';
import { type EventSettings, passesFinalsFilter } from '../shared/eventSettings.js';
import type { Finalist, Finals, FinalsRanking, RunResult } from '../shared/messages.js';
import { writeAtomically } from '../utils/files.js';
import { createLogger, errorMessage } from '../utils/logger.js';
import { loadEventSettings } from './competitions/eventSettings.js';
import { FINALS_FILE, resultsFile } from './competitions/files.js';
import { eventDir } from './competitions/folders.js';
import { type ExportParticipant, loadParticipants, readExportParticipants } from './competitions/participants.js';
import { buildBracket } from './finalsBracket.js';
import { resultsResetAt } from './results/resultsReset.js';
import { isQualification, readRows, type ResultRow, toResult } from './results/rows.js';
import { participantLines } from './results/standings.js';
import { errorCode } from '../utils/unknown.js';

/**
 * Finals: an event (format: finals) whose participants are the first ones of the ranking of another event of its
 * competition, its source. They meet in duels (see finalsBracket.ts).
 *
 * Until the first run, the finalists follow the ranking of the source, among its participants who pass the filter
 * (finalsFilter, e.g. a category that ends with F): those set aside (finalsExcluded) are replaced by the next ones. The first run writes them to finals.yaml, so a result of the source corrected afterwards does not mix
 * the duels up: a finalist set aside then forfeits. Starting the finals over resets their results (see resetResults),
 * which also drops these finalists: those written before the reset are ignored. The file is kept, since a file removed
 * here would come back from a synced computer.
 */

const log = createLogger('Finals');

/** The finalists written with the first run of the finals, or null when they have not started. */
async function readFinalists(dir: string): Promise<Omit<Finalist, 'forfeit'>[] | null> {
    const file = path.join(dir, FINALS_FILE);
    try {
        const parsed = yaml.parse(await fs.promises.readFile(file, 'utf8'));
        const at = Temporal.Instant.from(String(parsed?.at));
        const reset = await resultsResetAt(dir);
        if (reset && Temporal.Instant.compare(at, reset) < 0) return null;
        const finalists = (parsed.finalists as Record<string, unknown>[]).map((entry, index) => ({
            seed: index + 1,
            bib: String(entry.bib),
            name: String(entry.name ?? ''),
            category: String(entry.category ?? ''),
        }));
        return finalists.length >= 2 ? finalists : null;
    } catch (error) {
        if (errorCode(error) !== 'ENOENT') log.error(`${file} cannot be read: ${errorMessage(error)}`);
        return null;
    }
}

/** Writes the finalists of an event, with the first run of its finals: nothing when they are written already. */
export async function recordFinalists(dir: string, finalists: Finalist[]): Promise<void> {
    if (await readFinalists(dir)) return;
    const file = path.join(dir, FINALS_FILE);
    const content = { at: Temporal.Now.instant().toString(), finalists: finalists.map(({ bib, name, category }) => ({ bib, name, category })) };
    await writeAtomically(file, `# The finalists, by rank, written with the first run of the finals\n${yaml.stringify(content)}`);
}

/** The source of finals: its folder and settings, or why it gives no finalist. */
async function readSource(dir: string, settings: EventSettings): Promise<{ dir: string; settings: EventSettings } | { problem: Finals['problem'] }> {
    if (settings.finalsSource === null) return { problem: 'noSource' };
    const source = await eventDir(path.basename(path.dirname(dir)), settings.finalsSource);
    if (!source) return { problem: 'unknownSource' };
    const { settings: sourceSettings } = await loadEventSettings(source);
    return source === dir || sourceSettings.format === 'finals' ? { problem: 'sourceIsFinals' } : { dir: source, settings: sourceSettings };
}

/** The participants of finals: from their source, with the problem when there is no bracket. */
async function readFinals(dir: string, settings: EventSettings) {
    const source = await readSource(dir, settings);
    const { participants } = 'problem' in source ? { participants: [] } : await readExportParticipants(source.dir);
    const byBib = new Map(participants.map((participant) => [participant.bib, participant]));
    const excluded = new Set(settings.finalsExcluded);
    const written = await readFinalists(dir);
    if (written) {
        const finalists: Finalist[] = written.map((finalist) => ({ ...finalist, forfeit: excluded.has(finalist.bib) }));
        return { finalists, byBib, started: true, problem: null };
    }
    if ('problem' in source) return { finalists: [], byBib, started: false, problem: source.problem };

    const names = { competition: path.basename(path.dirname(dir)), event: path.basename(source.dir) };
    const finalists = participantLines(await readRows(resultsFile(source.dir)), participants, source.settings, names)
        .lines.filter(({ bib, vars, participant }) => typeof vars.rank === 'number' && !excluded.has(bib) && passesFinalsFilter(settings.finalsFilter, participant))
        .sort((a, b) => Number(a.vars.rank) - Number(b.vars.rank) || Number(a.bib) - Number(b.bib))
        .slice(0, settings.finalists)
        .map(({ bib, participant }, index): Finalist => ({ seed: index + 1, bib, name: participant.name, category: participant.category, forfeit: false }));
    return { finalists, byBib, started: false, problem: finalists.length < 2 ? ('notEnough' as const) : null };
}

/** The finals of an event folder, with the rows of its results file (read unless given). */
export async function finalsOfEvent(dir: string, settings: EventSettings, rows?: ResultRow[]): Promise<Finals> {
    return bracketOf(await readFinals(dir, settings), settings, rows ?? (await readRows(resultsFile(dir))));
}

/**
 * The ranking of finals with the places of the finalists who pass rankedFilter: those before them that do not pass it
 * are left out (e.g. a national ranking, with foreigners among the finalists). One who does not pass it shares the place
 * of the next one behind who does: ex aequo, listed after them. Those not placed yet are before those placed.
 */
export function rankedPlaces(ranking: FinalsRanking[], isRanked: (bib: string) => boolean): FinalsRanking[] {
    const ranked = ranking.filter(({ bib }) => isRanked(bib));
    if (ranked.length === ranking.length) return ranking;
    const placed = ranking.map((entry) => {
        const unranked = isRanked(entry.bib) ? {} : { unranked: true };
        if (entry.rank === null) return { ...entry, ...unranked };
        const before = ranked.filter((other) => other.bib !== entry.bib && (other.rank === null || other.rank < entry.rank!)).length;
        return { ...entry, rank: before + 1, ...unranked };
    });
    // Those not placed yet first, as they were; then by place, the one who has it before those who share it (a sort
    // keeps the order of the equal ones)
    return placed.sort((a, b) => {
        if (a.rank === null || b.rank === null) return (a.rank === null ? 0 : 1) - (b.rank === null ? 0 : 1);
        return a.rank - b.rank || Number(a.unranked ?? false) - Number(b.unranked ?? false);
    });
}

function bracketOf({ finalists, byBib, started, problem }: Awaited<ReturnType<typeof readFinals>>, settings: EventSettings, rows: ResultRow[]): Finals {
    const base = { source: settings.finalsSource, problem, started, finalists };
    if (problem) return { ...base, roundRobin: false, rounds: [], current: null, ranking: [] };
    const start = (run: RunResult) => {
        try {
            return Temporal.Instant.from(run.start).epochMilliseconds;
        } catch {
            return 0;
        }
    };
    const runs = rows.flatMap((row) => toResult(row, settings) ?? []).sort((a, b) => start(a) - start(b));
    // The last qualification of each duel, those cancelled (INVALID) left out
    const qualified = new Map(
        rows
            .filter((row) => isQualification(row) && row.duel !== '' && row.status.toUpperCase() === 'OK')
            .sort((a, b) => a.start.localeCompare(b.start))
            .map((row) => [row.duel, row.bib] as const)
    );
    const bracket = buildBracket(finalists, runs, { ...settings, qualified });
    const { rankedFilter } = settings;
    if (!rankedFilter) return { ...base, ...bracket };
    // A finalist no longer in the files of the source: by their category, written with the finalists
    const isRanked = (bib: string) => {
        const finalist = finalists.find((other) => other.bib === bib);
        return passesFinalsFilter(rankedFilter, byBib.get(bib) ?? { category: finalist?.category ?? '', columns: {} });
    };
    return { ...base, ...bracket, ranking: rankedPlaces(bracket.ranking, isRanked) };
}

/** The finals of an event, null when it is won by its ranking; undefined when it does not exist. */
export async function loadFinals(competition: string, event: string): Promise<Finals | null | undefined> {
    const dir = await eventDir(competition, event);
    if (!dir) return undefined;
    const { settings } = await loadEventSettings(dir);
    return settings.format === 'finals' ? finalsOfEvent(dir, settings) : null;
}

/** A duel where a finalist has a run left. */
export interface FinalsRunDuel {
    duel: string;
    allowed: number | null;
    tieBreak: boolean;
    opponent: { bib: string; name: string };
    // Whether the opponent has a run left in it too
    opponentRuns: boolean;
}

/** The duels where a finalist has a run left now: one at most, but two at first in a round robin, run in any order. */
export function finalsRunDuels(finals: Finals, bib: string): FinalsRunDuel[] {
    const open = finals.current === null ? [] : finals.roundRobin ? finals.rounds : [finals.rounds[finals.current]];
    return open.flatMap((round) => round.duels).flatMap((duel) => {
        const side = duel.sides.find((candidate) => candidate.canRun && candidate.bib === bib);
        const other = duel.sides.find((candidate) => candidate !== side);
        if (!side || !other) return [];
        return [{ duel: duel.id, allowed: side.allowed, tieBreak: duel.tieBreak, opponent: { bib: other.bib!, name: other.name }, opponentRuns: other.canRun }];
    });
}

/**
 * The duel of the next run of a finalist, or null: the one asked for; else the one whose opponent had their run, then
 * the one whose opponent is on a line (`isOnLine`), then the first one.
 */
export function chooseRunDuel(duels: FinalsRunDuel[], asked: unknown, isOnLine: (bib: string) => boolean): FinalsRunDuel | null {
    if (typeof asked === 'string') return duels.find(({ duel }) => duel === asked) ?? null;
    return duels.find((duel) => !duel.opponentRuns) ?? duels.find((duel) => isOnLine(duel.opponent.bib)) ?? duels[0] ?? null;
}

/**
 * What the UDA export and the rankings of an event are written from: its participants and settings (`settings` instead
 * of those saved, when given). For finals: the finalists, as in the participant files of the source, their places known
 * so far (`unranked`: those without a place of their own, see rankedFilter), and no limit of attempts (it is for each
 * duel).
 */
export async function exportEvent(
    dir: string,
    rows: ResultRow[],
    settings?: EventSettings,
): Promise<{ participants: ExportParticipant[]; settings: EventSettings; ranks: Map<string, number> | null; unranked: ReadonlySet<string> }> {
    const used = settings ?? (await loadEventSettings(dir)).settings;
    if (used.format !== 'finals') return { participants: (await readExportParticipants(dir)).participants, settings: used, ranks: null, unranked: new Set() };
    const read = await readFinals(dir, used);
    const finals = bracketOf(read, used, rows);
    return {
        participants: read.finalists.map(
            ({ bib, name, category }) => read.byBib.get(bib) ?? { bib, name, category, firstName: '', lastName: '', columns: {} },
        ),
        settings: { ...used, attempts: null },
        ranks: new Map(finals.ranking.flatMap(({ bib, rank }) => (rank === null ? [] : [[bib, rank] as const]))),
        unranked: new Set(finals.ranking.flatMap(({ bib, unranked }) => (unranked ? [bib] : []))),
    };
}

/** The participants of an event (see loadParticipants): the finalists for finals. Null when it does not exist. */
export async function loadEventParticipants(competition: string, event: string): Promise<ParticipantsResponse | null> {
    const list = await loadParticipants(competition, event);
    if (list?.settings.format !== 'finals') return list;
    const dir = (await eventDir(competition, event))!;
    const { finalists } = await readFinals(dir, list.settings);
    return {
        ...list,
        participants: finalists.map(({ bib, name, category }) => ({ bib, name, category })).sort((a, b) => Number(a.bib) - Number(b.bib)),
    };
}

/**
 * Why settings cannot be saved for an event, or null: the source of finals is another event of the competition, won by
 * its ranking, and neither it nor the number of finalists changes once the finals started.
 */
export async function finalsSettingsProblem(competition: string, event: string, dir: string, settings: EventSettings): Promise<string | null> {
    if (settings.format !== 'finals') return null;
    const { settings: current } = await loadEventSettings(dir);
    if ((settings.finalsSource !== current.finalsSource || settings.finalists !== current.finalists) && (await readFinalists(dir))) {
        return `The finals of ${competition} / ${event} have started: start them over to change their finalists.`;
    }
    // A source removed since it was chosen does not prevent the other settings from being saved
    if (current.format === 'finals' && settings.finalsSource === current.finalsSource) return null;
    const source = await readSource(dir, settings);
    if ('problem' in source && source.problem === 'unknownSource') return `finalsSource: unknown event ${settings.finalsSource}`;
    if ('problem' in source && source.problem === 'sourceIsFinals') return 'finalsSource must be another event, won by its ranking';
    return null;
}
