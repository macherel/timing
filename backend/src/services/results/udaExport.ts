import { DEFAULT_SETTINGS, type EventSettings } from '../../shared/eventSettings.js';
import {
    compareValues,
    csvCell,
    DEFAULT_SEPARATOR,
    DEFAULT_SORT,
    defaultColumns,
    HEADER_VARIABLES,
    LINE_VARIABLES,
    parseSort,
    parseTemplate,
    renderTemplate,
    TemplateError,
    type UdaColumn,
    udaColumnsProblems,
} from '../../shared/udaTemplate.js';
import { type ExportParticipant, headerKey } from '../competitions/participants.js';
import type { ResultRow } from './rows.js';
import { participantLines } from './standings.js';

/** The text of the UDA export of an event. */

/**
 * The UDA export: one line per participant (of the list, and any other bib with runs), CRLF line ends, written from
 * the columns of the event (see udaTemplate.ts), separated by udaSeparator (a value holding it is quoted, as in
 * CSV), after a header line of their titles when udaHeader is set, in the order of udaSort (by bib unless set, then
 * by bib).
 * The status of a participant is OK (their best counted run, the shortest time, or the longest for a slow race or a
 * distance), DQ (no OK run, at least one DQ), DNF (no valid run: only INVALID runs, or a valid one without time) or
 * DNS (no run). The time is measured with the precision and rounding of the event: minutes, seconds and fraction
 * (in the unit of the precision: tenths, hundredths or thousandths, 0 in seconds), units (the whole time in that
 * unit) and timeMs; a distance is in centimetres. They are 0 without an OK run. The rank (1 for the best, the same for
 * a tie) is among the OK participants, and categoryRank among those of their category: empty without an OK run. For
 * the same result, the participant who reached it at an earlier attempt (OK and DQ runs counted) ranks first.
 * runs, okRuns and attempts count the runs of the participant (all, OK, OK and DQ), bestRun and bestAttempt number the
 * run of their best result among their runs and among their attempts (by start; empty without an OK run).
 * Without columns, the import format of the UDA (see defaultColumns), comma separated:
 *   time:      bib,,minutes,seconds,fraction   e.g. "98,,1,13,23" for 1:13.23
 *              bib,DQ,0,0,0  and  bib,DNF,0,0,0 (DNS too)
 *   distance:  bib,,centimetres  e.g. "98,,345" for 3.45 m;  bib,DQ,0  and  bib,DNF,0
 * With a limit of attempts, only the first ones of each participant count (see withinAttempts).
 * An expression that cannot be evaluated writes #ERROR: its problem, with the column and the bib, is added to
 * `problems`.
 */
export function udaResults(
    rows: ResultRow[],
    participants: (string | ExportParticipant)[],
    settings: Pick<EventSettings, 'measure' | 'best' | 'precision' | 'rounding'> &
        Partial<Pick<EventSettings, 'attempts' | 'udaHeader' | 'udaColumns' | 'udaSeparator' | 'udaSort'>> = DEFAULT_SETTINGS,
    names: { competition: string; event: string } = { competition: '', event: '' },
    problems: string[] = [],
    ranks: Map<string, number> | null = null,
    unranked: ReadonlySet<string> = new Set()
): string {
    const { measure } = settings;
    const { common, lines } = participantLines(rows, participants, settings, names, ranks, unranked);
    const separator = settings.udaSeparator ?? DEFAULT_SEPARATOR;

    const sort = templateOr(() => parseSort(settings.udaSort ?? DEFAULT_SORT), () => parseSort(DEFAULT_SORT), 'udaSort', problems);
    lines.sort(
        (a, b) =>
            sort.reduce((order, key) => order || compareValues(a.vars[key.name], b.vars[key.name], key.descending), 0) ||
            Number(a.bib) - Number(b.bib) ||
            a.bib.localeCompare(b.bib)
    );

    const columns = templateOr(
        () => {
            const wrong = settings.udaColumns ? udaColumnsProblems(settings.udaColumns) : [];
            if (wrong.length > 0) throw new TemplateError(wrong.join('; '));
            return parseColumns(settings.udaColumns ?? defaultColumns(measure));
        },
        () => parseColumns(defaultColumns(measure)),
        'udaColumns',
        problems
    );
    // A line of cells, each quoted when needed
    const join = (cells: string[]) => cells.map((cell) => csvCell(cell, separator)).join(separator);
    const text: string[] = [];
    if (settings.udaHeader) {
        text.push(
            join(
                columns.map((column, index) => {
                    const errors: TemplateError[] = [];
                    const cell = renderTemplate(column.title, { vars: common }, errors);
                    problems.push(...errors.map((error) => `column ${index + 1} title: ${error.message}`));
                    return cell;
                })
            )
        );
    }
    for (const { bib, vars, participant } of lines) {
        const cells = new Map(Object.entries(participant.columns).map(([title, value]) => [headerKey(title), value]));
        const scope = { vars, column: (name: string) => cells.get(headerKey(name)) ?? '' };
        text.push(
            join(
                columns.map((column, index) => {
                    const errors: TemplateError[] = [];
                    const cell = renderTemplate(column.value, scope, errors);
                    problems.push(...errors.map((error) => `column ${index + 1}, bib ${bib}: ${error.message}`));
                    return cell;
                })
            )
        );
    }
    return text.map((line) => `${line}\r\n`).join('');
}

/** The templates of columns, parsed (they were checked). */
export const parseColumns = (columns: UdaColumn[]) =>
    columns.map(({ title, value }) => ({ title: parseTemplate(title, HEADER_VARIABLES), value: parseTemplate(value, LINE_VARIABLES) }));

/** A template parsed, or its fallback when it is wrong (the settings were checked: it should not happen). */
export function templateOr<T, F>(parse: () => T, fallback: () => F, setting: string, problems: string[]): T | F {
    try {
        return parse();
    } catch (error) {
        if (!(error instanceof TemplateError)) throw error;
        problems.push(`${setting}: ${error.message}`);
        return fallback();
    }
}
