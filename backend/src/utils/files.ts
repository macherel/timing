import fs from 'fs';
import path from 'path';

/**
 * Writes a file through a temporary one beside it, hidden, so that nobody (a page, a synced computer, the app after a
 * crash) ever reads it half written.
 */
export async function writeAtomically(file: string, content: string | Uint8Array): Promise<void> {
    const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
    await fs.promises.writeFile(temporary, content);
    await fs.promises.rename(temporary, file);
}

/** Runs changes of a file one after the other, so that none reads it while another writes it. */
export class ChangeQueue {
    private last: Promise<unknown> = Promise.resolve();

    run<T>(change: () => Promise<T>): Promise<T> {
        const next = this.last.then(change);
        this.last = next.catch(() => undefined);
        return next;
    }

    /** Once the changes asked for until now are made. */
    idle(): Promise<unknown> {
        return this.last;
    }
}
