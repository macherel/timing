import fs from 'fs';
import path from 'path';
import type { EventSettings, Precision } from '../../shared/eventSettings.js';
import type { RunResult, RunStatus } from '../../shared/messages.js';
import { parseCsv } from '../../utils/csv.js';
import { resultsResetAt } from './resultsReset.js';
import { errorCode } from '../../utils/unknown.js';

/** The lines of the results file of an event, <competition>-<event>-results.csv, and the results they give. */

// Columns of the results file. The time is not stored: it is finish - start. `distance` is the distance typed by the
// operator in centimetres, in an event that measures a distance (empty otherwise). `status` is OK, INVALID or DQ. `computer`
// and `line` are the computer and the timing line of the run. `updated` is
// when the line was last changed (UTC), so the sync keeps the latest change of a line edited on two computers.
// `duel` is the duel of the run in finals (see finalsBracket.ts): the column is written only when a run has one.
// `qualified` is "yes" on a row that qualifies a finalist in their duel without a run (see qualifyFinalist): no start
// crossing nor finish, only the finals read it; INVALID once cancelled. The column is written only when a row has it.
// Columns are found by their header name: a file edited by hand can have them in another order, or leave some out.
export const COLUMNS = ['bib', 'name', 'start', 'finish', 'distance', 'status', 'computer', 'line', 'updated', 'duel', 'qualified'] as const;
export type ResultRow = Record<(typeof COLUMNS)[number], string>;

export const STATUS_TEXT: Record<RunStatus, string> = { ok: 'OK', invalid: 'INVALID', dq: 'DQ' };
export const RUN_STATUSES = Object.keys(STATUS_TEXT) as RunStatus[];

/** How a run's time is measured: its unit, and how the exact time is brought to it (see EventSettings). */
export type TimeRule = Pick<EventSettings, 'precision' | 'rounding'>;

/** How a run is measured: a time (see TimeRule), or a distance in centimetres. */
export type MeasureRule = TimeRule & Pick<EventSettings, 'measure'>;

const NANOSECONDS: Record<Precision, bigint> = {
    second: 1_000_000_000n,
    tenth: 100_000_000n,
    hundredth: 10_000_000n,
    thousandth: 1_000_000n,
};

/**
 * Time from start to finish in milliseconds, brought to the unit of the rule from the exact time (nanoseconds): e.g.
 * 12.3401 s is 12.34 truncated, 12.34 to the nearest and 12.35 up, in hundredths. null when the finish is missing or a
 * date cannot be read.
 */
export function runTimeMs(start: string, finish: string | null, rule: TimeRule): number | null {
    if (!finish) return null;
    let exact: bigint;
    try {
        exact = Temporal.Instant.from(finish).epochNanoseconds - Temporal.Instant.from(start).epochNanoseconds;
    } catch {
        return null;
    }
    const unit = NANOSECONDS[rule.precision];
    // Rounded on the absolute value, so a time is never negative because of the rounding
    const sign = exact < 0n ? -1n : 1n;
    const size = exact * sign;
    let units = size / unit;
    const rest = size % unit;
    if ((rule.rounding === 'up' && rest > 0n) || (rule.rounding === 'nearest' && 2n * rest >= unit)) units++;
    return Number((sign * units * unit) / 1_000_000n);
}

/** The distance of the results file, in centimetres. null when it is missing or not a whole number. */
export function distanceCmOf(text: string): number | null {
    const value = text.trim();
    return /^\d+$/.test(value) ? Number(value) : null;
}

/** Rows of the results file, by column name. Missing columns are empty, a missing status means OK. */
function parseRows(text: string): ResultRow[] {
    const [header = [], ...rows] = parseCsv(text);
    const columnIndex = header.map((name) => name.trim().toLowerCase());
    return rows
        .filter((row) => row.some((cell) => cell.trim() !== ''))
        .map((row) => {
            const cell = (column: (typeof COLUMNS)[number]) => row[columnIndex.indexOf(column)] ?? '';
            return {
                bib: cell('bib').trim(),
                name: cell('name'),
                start: cell('start').trim(),
                finish: cell('finish').trim(),
                distance: cell('distance').trim(),
                status: cell('status').trim() || 'OK',
                computer: cell('computer').trim(),
                line: cell('line').trim(),
                updated: cell('updated').trim(),
                duel: cell('duel').trim(),
                qualified: cell('qualified').trim().toLowerCase(),
            };
        });
}

/** Rows in the layout of the results file. */
export function resultsText(rows: ResultRow[]): string {
    const csvCell = (value: string) => (/[;"\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
    const columns = COLUMNS.filter((column) => (column !== 'duel' && column !== 'qualified') || rows.some((row) => row[column] !== ''));
    const lines = rows.map((row) => columns.map((column) => csvCell(row[column])).join(';'));
    return `${[columns.join(';'), ...lines].join('\n')}\n`;
}

export const statusOf = (row: ResultRow): RunStatus => RUN_STATUSES.find((s) => STATUS_TEXT[s] === row.status.toUpperCase()) ?? 'ok';

export const nowText = () => Temporal.Now.instant().toString({ smallestUnit: 'millisecond' });

export function toRow(result: RunResult): ResultRow {
    return {
        bib: result.bib,
        name: result.name,
        start: result.start,
        finish: result.finish ?? '',
        distance: result.distanceCm === null ? '' : String(result.distanceCm),
        status: STATUS_TEXT[result.status],
        computer: result.computer ?? '',
        line: result.line ?? '',
        updated: nowText(),
        duel: result.duel ?? '',
        qualified: '',
    };
}

/** Whether a row qualifies a finalist without a run (see qualifyFinalist): it is no run. */
export const isQualification = (row: ResultRow) => row.qualified === 'yes';

/** When a line was last changed. A line without a readable date counts as changed at its start. */
export function updatedAt(row: ResultRow): Temporal.Instant {
    for (const value of [row.updated, row.start]) {
        try {
            return Temporal.Instant.from(value);
        } catch {
            // Try the next value
        }
    }
    return Temporal.Instant.fromEpochMilliseconds(0);
}

/**
 * A row of the results file as a result, measured with the rule: its time, or its distance in centimetres.
 * null for a valid run without a time (finish missing or unreadable), or without a distance.
 */
export function toResult(row: ResultRow, rule: MeasureRule): RunResult | null {
    if (isQualification(row)) return null;
    const status = RUN_STATUSES.find((s) => STATUS_TEXT[s] === row.status.toUpperCase()) ?? 'ok';
    const finish = row.finish || null;
    const distance = rule.measure === 'distance';
    const timeMs = distance ? null : runTimeMs(row.start, finish, rule);
    const distanceCm = distance ? distanceCmOf(row.distance) : null;
    if (status === 'ok' && (distance ? distanceCm : timeMs) === null) return null;
    return { bib: row.bib, name: row.name, start: row.start, finish, timeMs, distanceCm, status, computer: row.computer || null, line: row.line || null, ...(row.duel ? { duel: row.duel } : {}) };
}

/** Rows of the results file, empty when it does not exist yet. Runs started before the last reset are left out. */
export async function readRows(file: string): Promise<ResultRow[]> {
    const reset = await resultsResetAt(path.dirname(file));
    const rows = await readAllRows(file);
    return reset ? rows.filter((row) => !startedBefore(row, reset)) : rows;
}

/** Every row of the results file, as written, empty when it does not exist yet. */
export async function readAllRows(file: string): Promise<ResultRow[]> {
    try {
        return parseRows(await fs.promises.readFile(file, 'utf8'));
    } catch (error) {
        if (errorCode(error) === 'ENOENT') return [];
        throw error;
    }
}

/** Whether a run started before an instant (a start that cannot be read counts as its last change). */
export function startedBefore(row: ResultRow, instant: Temporal.Instant): boolean {
    let start: Temporal.Instant;
    try {
        start = Temporal.Instant.from(row.start);
    } catch {
        start = updatedAt(row);
    }
    return Temporal.Instant.compare(start, instant) < 0;
}

export const rowText = (row: ResultRow) => COLUMNS.map((column) => row[column]).join('\t');
