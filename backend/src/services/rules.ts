import fs from 'fs';
import path from 'path';

/**
 * The rules of an event, which the race pages show: a text in Markdown (rules.md) or a PDF (rules.pdf), in the event
 * folder, synced like its other files. An empty file is no rules: removing them, or writing one kind, empties the
 * other file rather than deleting it, so the synced computers get the change (a removed file would come back from them).
 * When both have content (e.g. each written on a computer before they synced), the newest one counts.
 */

export const RULES_MARKDOWN_FILE = 'rules.md';
export const RULES_PDF_FILE = 'rules.pdf';
// The size limit of each one
export const MAX_RULES_BYTES = 20 * 1024 * 1024;

export type Rules = { kind: 'markdown'; text: string; mtimeMs: number } | { kind: 'pdf'; size: number; mtimeMs: number };

export class RulesError extends Error {
    constructor(
        readonly status: number,
        message: string
    ) {
        super(message);
    }
}

/** Whether a file name of an event folder is one of its rules (synced, whatever their case). */
export const isRulesFileName = (name: string) => [RULES_MARKDOWN_FILE, RULES_PDF_FILE].includes(name.toLowerCase());

async function statOf(file: string): Promise<fs.Stats | null> {
    const stats = await fs.promises.stat(file).catch(() => null);
    return stats?.isFile() && stats.size > 0 ? stats : null;
}

/** The rules of an event folder, or null when it has none. */
export async function readRules(dir: string): Promise<Rules | null> {
    const markdown = await statOf(path.join(dir, RULES_MARKDOWN_FILE));
    const pdf = await statOf(path.join(dir, RULES_PDF_FILE));
    if (pdf && (!markdown || pdf.mtimeMs > markdown.mtimeMs)) return { kind: 'pdf', size: pdf.size, mtimeMs: pdf.mtimeMs };
    if (!markdown) return null;
    const text = await fs.promises.readFile(path.join(dir, RULES_MARKDOWN_FILE), 'utf8');
    return text.trim() ? { kind: 'markdown', text, mtimeMs: markdown.mtimeMs } : null;
}

/** The PDF of the rules of an event folder, when they are one. */
export async function rulesPdfPath(dir: string): Promise<string | null> {
    return (await readRules(dir))?.kind === 'pdf' ? path.join(dir, RULES_PDF_FILE) : null;
}

/** Writes a file through a temporary one, so a reader never gets half of it. */
async function writeAtomically(file: string, content: string | Buffer): Promise<void> {
    const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
    await fs.promises.writeFile(temporary, content);
    await fs.promises.rename(temporary, file);
}

/** Empties a file of the rules, when it has content. */
async function empty(dir: string, name: string): Promise<void> {
    if (await statOf(path.join(dir, name))) await writeAtomically(path.join(dir, name), '');
}

/** Sets the rules of an event folder to a text in Markdown (empty: no rules). */
export async function saveRulesMarkdown(dir: string, text: unknown): Promise<void> {
    if (typeof text !== 'string') throw new RulesError(422, 'The rules must be a text.');
    if (Buffer.byteLength(text) > MAX_RULES_BYTES) throw new RulesError(413, `The rules are larger than ${MAX_RULES_BYTES / 1024 / 1024} MB.`);
    await writeAtomically(path.join(dir, RULES_MARKDOWN_FILE), text.trim() ? text : '');
    await empty(dir, RULES_PDF_FILE);
}

/** Sets the rules of an event folder to a PDF. */
export async function saveRulesPdf(dir: string, content: Buffer): Promise<void> {
    if (content.length > MAX_RULES_BYTES) throw new RulesError(413, `The PDF is larger than ${MAX_RULES_BYTES / 1024 / 1024} MB.`);
    if (!content.subarray(0, 1024).includes('%PDF-')) throw new RulesError(422, 'The rules must be a PDF file.');
    await writeAtomically(path.join(dir, RULES_PDF_FILE), content);
    await empty(dir, RULES_MARKDOWN_FILE);
}

/** Gives a folder a copy of the rules of another one, instead of its own. False, changing nothing, when that one has none. */
export async function copyRules(from: string, to: string): Promise<boolean> {
    const rules = await readRules(from);
    if (!rules) return false;
    if (rules.kind === 'markdown') await saveRulesMarkdown(to, rules.text);
    else await saveRulesPdf(to, await fs.promises.readFile(path.join(from, RULES_PDF_FILE)));
    return true;
}

/** Removes the rules of an event folder. */
export async function deleteRules(dir: string): Promise<void> {
    await empty(dir, RULES_MARKDOWN_FILE);
    await empty(dir, RULES_PDF_FILE);
}
