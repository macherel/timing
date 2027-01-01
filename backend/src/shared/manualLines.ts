/**
 * The names of the manual lines, those of the events timed by hand and of the distances (see services/lines.ts).
 */

// Name of the first manual line, written in the line column of its results. No line of config.yaml can have the name
// of a manual line
export const MANUAL_LINE = 'Manuel';
// How many manual lines a computer can have at most: as many tabs of the race page timing at once
export const MAX_MANUAL_LINES = 9;

/** The name of the nth manual line (from 1): "Manuel", "Manuel 2"… */
export function manualLineName(n: number): string {
    return n === 1 ? MANUAL_LINE : `${MANUAL_LINE} ${n}`;
}

/** Whether a line is a manual line, started and finished with the space bar of the race page. */
export function isManualLine(name: string): boolean {
    if (name === MANUAL_LINE) return true;
    const n = name.startsWith(`${MANUAL_LINE} `) ? Number(name.slice(MANUAL_LINE.length + 1)) : NaN;
    return Number.isInteger(n) && n >= 2 && n <= MAX_MANUAL_LINES && name === manualLineName(n);
}
