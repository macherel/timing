import type { EventSettings, Measure, RunResult } from '../types';
import { parseInstant } from '../format';
import { isBetterTime, valueOf, withinAttempts } from './results';

/** A participant in the ranking of an event. */
export interface RankingEntry {
  bib: string;
  name: string;
  // Their best valid result, null when they have none
  best: number | null;
  // The number of the attempt that first reached the best result (0 without one)
  bestAttempt: number;
  // Their runs that count (invalid ones and those beyond the attempts allowed left out)
  runs: number;
}

/**
 * The ranking of an event: the best valid result of each participant who ran, the best first, and for the same result
 * the one reached at the earliest attempt first; the participants without a valid result last, by bib (same rule as
 * the backend). Invalid runs (not the participant's fault) are left out: they are not counted and give no result. The
 * runs beyond the attempts allowed (e.g. an invalid run made valid afterwards) do not count.
 */
export function rankParticipants(
  results: RunResult[],
  { attempts, measure, best }: { attempts: number | null; measure: Measure; best: EventSettings['best'] },
): RankingEntry[] {
  const byBib = new Map<string, RankingEntry>();
  // By start, to number the attempts
  const counted = [...withinAttempts(results, attempts)].sort((a, b) => parseInstant(a.start) - parseInstant(b.start));
  for (const result of counted) {
    if (result.status === 'invalid') continue;
    const entry = byBib.get(result.bib) ?? { bib: result.bib, name: result.name, best: null, bestAttempt: 0, runs: 0 };
    entry.runs++;
    const value = valueOf(result, measure);
    if (result.status === 'ok' && value !== null && (entry.best === null || isBetterTime(value, entry.best, best))) {
      entry.best = value;
      entry.bestAttempt = entry.runs;
    }
    byBib.set(result.bib, entry);
  }
  const sign = best === 'longest' ? -1 : 1;
  return [...byBib.values()].sort(
    (a, b) =>
      Number(a.best === null) - Number(b.best === null) ||
      sign * ((a.best ?? 0) - (b.best ?? 0)) ||
      a.bestAttempt - b.bestAttempt ||
      Number(a.bib) - Number(b.bib),
  );
}

/**
 * The rank of the entry at `index` of a ranking, among the participants with a valid result: equal results reached at
 * the same attempt share a rank. Null without a valid result.
 */
export function rankAt(ranking: RankingEntry[], index: number): number | null {
  const entry = ranking[index];
  if (!entry || entry.best === null) return null;
  return ranking.findIndex((other) => other.best === entry.best && other.bestAttempt === entry.bestAttempt) + 1;
}
