import type { EventSettings, Measure } from './eventSettings.js';
import type { RunResult } from './messages.js';

/** The rules of the results: which runs count, and which value is the best. */

/**
 * Milliseconds since the epoch of an ISO 8601 timestamp of the app. Its nanoseconds, which Date does not parse in every
 * browser, are cut. NaN when it is none.
 */
export function parseInstant(iso: string): number {
    return Date.parse(iso.replace(/(\.\d{3})\d+/, '$1'));
}

/**
 * Whether two results are the same run. Bib and start together identify a run, as several participants can share
 * a start.
 */
export function sameRun(a: RunResult, b: RunResult): boolean {
    return a.bib === b.bib && a.start === b.start;
}

/** Invalid runs are not the participant's fault, so they do not use up an attempt. */
export function countsAsAttempt(result: Pick<RunResult, 'status'>): boolean {
    return result.status !== 'invalid';
}

/** Whether a time beats another one: shorter, or longer for a slow race. */
export function isBetterTime(timeMs: number, than: number, best: EventSettings['best']): boolean {
    return best === 'longest' ? timeMs > than : timeMs < than;
}

/** The value a result is measured by: its distance, or its time. null when it has none (e.g. ended before the finish). */
export function valueOf(result: RunResult, measure: Measure): number | null {
    return measure === 'distance' ? result.distanceCm : result.timeMs;
}

/** Which value is the best: the longest distance, or the time the settings say. */
export function bestRule(settings: Pick<EventSettings, 'measure' | 'best'>): EventSettings['best'] {
    return settings.measure === 'distance' ? 'longest' : settings.best;
}

/**
 * The last `count` runs timed on a line of a computer, the latest start first. A run without
 * computer and line belongs to none.
 */
export function recentRunsOf(results: RunResult[], computer: string, line: string, count: number): RunResult[] {
    return results
        .filter((result) => result.computer === computer && result.line === line)
        .sort((a, b) => parseInstant(b.start) - parseInstant(a.start))
        .slice(0, count);
}

/**
 * The attempts a participant failed at a distance since they last validated it. `results`
 * are their runs, oldest first; invalid runs do not count.
 */
export function failedAt(results: RunResult[], distanceCm: number): number {
    let failed = 0;
    for (const result of results) {
        if (!countsAsAttempt(result) || result.distanceCm !== distanceCm) continue;
        failed = result.status === 'ok' ? 0 : failed + 1;
    }
    return failed;
}

/**
 * The distance (in centimetres) at which a participant failed all the attempts allowed at one distance, so is
 * eliminated, or null. A validation resets the count at its distance: a participant who
 * validates a distance goes on, but one who then fails it again `perDistance` times is eliminated. `results` are their
 * runs, oldest first; invalid runs do not count.
 */
export function eliminatedAt(results: RunResult[], perDistance: number | null | undefined): number | null {
    if (!perDistance) return null;
    const failed = new Map<number, number>();
    for (const result of results) {
        if (!countsAsAttempt(result) || result.distanceCm === null) continue;
        if (result.status === 'ok') {
            failed.delete(result.distanceCm);
            continue;
        }
        const count = (failed.get(result.distanceCm) ?? 0) + 1;
        if (count >= perDistance) return result.distanceCm;
        failed.set(result.distanceCm, count);
    }
    return null;
}

/**
 * The distance (in centimetres) a participant started and did not validate yet, so their next run must be at it, or
 * null. `results` are their runs, oldest first; invalid runs do not start a distance. The
 * distance of the last attempt, unless it is valid.
 */
export function openDistance(results: RunResult[]): number | null {
    const last = results.filter(countsAsAttempt).at(-1);
    return last === undefined || last.status === 'ok' ? null : last.distanceCm;
}

/**
 * The results without the runs beyond the attempts allowed: for each participant, the runs
 * that count as attempts after the first `attempts` ones, by start (e.g. an invalid run made valid afterwards). Their
 * best result is among the others. Unlimited attempts (null): every result.
 */
export function withinAttempts<T extends Pick<RunResult, 'bib' | 'start' | 'status'>>(results: T[], attempts: number | null): T[] {
    if (attempts === null) return results;
    const used = new Map<string, number>();
    const beyond = new Set<T>();
    for (const result of [...results].sort((a, b) => (parseInstant(a.start) || 0) - (parseInstant(b.start) || 0))) {
        if (!countsAsAttempt(result)) continue;
        const count = (used.get(result.bib) ?? 0) + 1;
        used.set(result.bib, count);
        if (count > attempts) beyond.add(result);
    }
    return results.filter((result) => !beyond.has(result));
}
