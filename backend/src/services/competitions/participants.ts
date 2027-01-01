import fs from 'fs';
import path from 'path';
import type { ParticipantsResponse } from '../../shared/api.js';
import type { EventSettings } from '../../shared/eventSettings.js';
import type { Participant } from '../../shared/messages.js';
import { decode, parseCsv } from '../../utils/csv.js';
import { errorMessage } from '../../utils/logger.js';
import { loadEventSettings } from './eventSettings.js';
import { isResultsFileName } from './files.js';
import { byName, eventDir } from './folders.js';

/**
 * The participants of the events, read from the CSV files of their folders:
 *
 *   <work dir>/<competition>/<event>/<any name>.csv
 *
 * Each CSV file lists participants (comma, semicolon or tab separated). With a header row, columns are found by their
 * name (see HEADER_ALIASES), e.g. the competitors export of the UDA (Unicycling Data Application):
 *   ID,LastName,FirstName,Country,Gender,Age Group
 * Without a recognised header, the columns are "bib;name" (extra columns ignored). An event can have several
 * files, e.g. one per category: they are merged. Files are read on every request, so edits are picked up without
 * restarting.
 * <competition>-<event>-results.csv in an event folder holds the timed runs, and <competition>-<event>-uda-results.csv
 * their export for the UDA (see results/): they are not participant files, nor is any file in the UDA results
 * format, whatever its name (e.g. a results file downloaded from the UDA).
 * config.yaml, optional, holds the event settings (see EventSettings).
 */

/**
 * Participants of an event, from all its CSV files, sorted by bib. Null when the event does not exist.
 */
export async function loadParticipants(competition: string, event: string): Promise<ParticipantsResponse | null> {
    const dir = await eventDir(competition, event);
    return dir ? readParticipants(dir) : null;
}

/** Participants from the CSV files of an event folder, sorted by bib (see loadParticipants). */
export async function readParticipants(dir: string): Promise<ParticipantsResponse> {
    const { settings, problems } = await loadEventSettings(dir);
    const read = await readParticipantFiles(dir);
    const participants = read.entries.map(({ bib, name, category }) => ({ bib, name, category }));
    return { participants, settings, problems: [...problems, ...read.problems] };
}

/** A participant as the UDA export sees it: also its first and last names, and every cell of its row by column name. */
export interface ExportParticipant extends Participant {
    firstName: string; // Empty when its file has a single name column
    lastName: string;
    columns: Record<string, string>; // By the name in the header row of its file (none without header)
}

/** Participants of an event folder for the UDA export, sorted by bib, with the settings of the event. */
export async function readExportParticipants(dir: string): Promise<{ participants: ExportParticipant[]; settings: EventSettings }> {
    const { settings } = await loadEventSettings(dir);
    const read = await readParticipantFiles(dir);
    const files = new Map(read.files.map((file) => [file.name, file]));
    const participants = read.entries.map(({ bib, name, category, file: fileName, row: index }) => {
        const file = files.get(fileName)!;
        const row = file.rows[index].map((cell) => cell.trim());
        const cell = (column: number | null) => (column === null ? '' : (row[column] ?? ''));
        const header = file.header ? file.rows[0].map((cell) => cell.trim()) : [];
        const columns = Object.fromEntries(header.flatMap((title, column) => (title === '' ? [] : [[title, row[column] ?? '']])));
        return { bib, name, category, firstName: titleCase(cell(file.columns.firstName)), lastName: titleCase(cell(file.columns.lastName)), columns };
    });
    return { participants, settings };
}

/** A participant CSV file of an event folder, as read (see readParticipantFiles). */
export interface ParticipantFile {
    name: string;
    // The text was valid UTF-8 (else Windows-1252), and started with a BOM
    utf8: boolean;
    bom: boolean;
    text: string;
    rows: string[][];
    columns: ParticipantColumns;
    // The columns were found by their name in the first row; else they are bib;name
    recognized: boolean;
    // The first row is a header: its bib is not a number
    header: boolean;
}

/** A participant, with the file and the row (index in its rows) it comes from. */
export interface ParticipantEntry extends Participant {
    file: string;
    row: number;
}

/**
 * The participant files of an event folder by name (UDA results files left out), with the participants they
 * list sorted by bib, and the rows skipped and why. A bib is the participant of its first valid row.
 */
export async function readParticipantFiles(dir: string): Promise<{ files: ParticipantFile[]; entries: ParticipantEntry[]; problems: string[] }> {
    const names = (await fs.promises.readdir(dir, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && path.extname(entry.name).toLowerCase() === '.csv')
        .filter((entry) => !isResultsFileName(path.basename(path.dirname(dir)), path.basename(dir), entry.name))
        .map((entry) => entry.name)
        .sort(byName);

    const files: ParticipantFile[] = [];
    const entries: ParticipantEntry[] = [];
    const problems: string[] = [];
    const fileOfBib = new Map<string, string>();

    for (const fileName of names) {
        let file: ParticipantFile;
        try {
            const buffer = await fs.promises.readFile(path.join(dir, fileName));
            const { text, utf8 } = decode(buffer);
            const rows = parseCsv(text);
            const { columns, recognized } = participantColumns(rows[0] ?? []);
            const bom = buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
            file = { name: fileName, utf8, bom, text, rows, columns, recognized, header: false };
        } catch (error) {
            problems.push(`${fileName}: cannot be read (${errorMessage(error)})`);
            continue;
        }

        if (isUdaResults(file.rows)) continue;
        files.push(file);
        file.rows.forEach((row, index) => {
            const { bib, name, category } = participantCells(row, file.columns);
            const where = `${fileName}, line ${index + 1}`;
            if (bib === '' && name === '') return;
            // Header row: first line whose bib is not a number
            if (index === 0 && !/^\d+$/.test(bib)) {
                file.header = true;
                return;
            }

            if (!/^\d+$/.test(bib)) {
                problems.push(`${where}: bib "${bib}" is not a number`);
            } else if (name === '') {
                problems.push(`${where}: bib ${bib} has no name`);
            } else if (fileOfBib.has(bib)) {
                problems.push(`${where}: bib ${bib} is already used in ${fileOfBib.get(bib)}`);
            } else {
                fileOfBib.set(bib, fileName);
                entries.push({ bib, name, category, file: fileName, row: index });
            }
        });
    }

    entries.sort((a, b) => Number(a.bib) - Number(b.bib));
    return { files, entries, problems };
}

/**
 * The bib, name and category of a row, trimmed. The name is "first name last name" (see titleCase), or the name
 * column as it is.
 */
export function participantCells(row: string[], columns: ParticipantColumns): Participant {
    const cells = row.map((cell) => cell.trim());
    const cell = (column: number | null) => (column === null ? '' : (cells[column] ?? ''));
    const name = [titleCase(cell(columns.firstName)), titleCase(cell(columns.lastName)), cell(columns.name)]
        .filter((part) => part !== '')
        .join(' ');
    return { bib: cell(columns.bib), name, category: cell(columns.category) };
}

/**
 * Whether CSV rows are results in the UDA import format (bib,status,minutes,seconds,fraction for a time,
 * bib,status,centimetres for a distance, no header, see udaResults in runService.ts), not participants.
 */
function isUdaResults(rows: string[][]): boolean {
    const lines = rows.filter((row) => row.some((cell) => cell.trim() !== ''));
    return (
        lines.length > 0 &&
        lines.every((row) => {
            const [bib, status, ...time] = row.map((cell) => cell.trim());
            return (row.length === 5 || row.length === 3) && /^\d+$/.test(bib) && /^(|DQ|DNF)$/i.test(status) && time.every((cell) => /^\d+$/.test(cell));
        })
    );
}

/** Header names of the participant columns, compared without case, accents, spaces, dashes and underscores. */
export const HEADER_ALIASES = {
    bib: ['bib', 'id', 'dossard', 'number', 'numero'],
    name: ['name', 'nom', 'fullname'],
    firstName: ['firstname', 'prenom'],
    lastName: ['lastname', 'surname', 'nomdefamille'],
    category: ['agegroup', 'category', 'categorie'],
};
export type ParticipantColumns = Record<keyof typeof HEADER_ALIASES, number | null>;

export const headerKey = (cell: string) =>
    cell.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s_-]/g, '').toLowerCase();

/**
 * A first or last name with the first letter of each word in uppercase and the others in lowercase, words being
 * separated by spaces, dashes and apostrophes: "DUVAL-ARNOUX" → "Duval-Arnoux", "o'neil" → "O'Neil".
 */
export function titleCase(text: string): string {
    return text.toLocaleLowerCase('fr').replace(/(^|[\s\-'’])(\p{L})/gu, (_, before, letter) => before + letter.toLocaleUpperCase('fr'));
}

/**
 * Where the participant columns are, from the first row of a file. Without a bib column and a name (name, or first
 * and/or last name) in that row, it is not a recognised header: bib in the first column, name in the second.
 */
export function participantColumns(firstRow: string[]): { columns: ParticipantColumns; recognized: boolean } {
    const keys = firstRow.map(headerKey);
    const find = (aliases: string[]) => {
        const index = keys.findIndex((key) => aliases.includes(key));
        return index === -1 ? null : index;
    };
    const found = Object.fromEntries(
        Object.entries(HEADER_ALIASES).map(([column, aliases]) => [column, find(aliases)])
    ) as ParticipantColumns;
    if (found.firstName !== null || found.lastName !== null) found.name = null;
    const hasName = found.name !== null || found.firstName !== null || found.lastName !== null;
    if (found.bib !== null && hasName) return { columns: found, recognized: true };
    return { columns: { bib: 0, name: 1, firstName: null, lastName: null, category: null }, recognized: false };
}
