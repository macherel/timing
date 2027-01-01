import fs from 'fs';
import path from 'path';
import yaml from 'yaml';
import { writeAtomically } from '../../utils/files.js';
import { createLogger, errorMessage } from '../../utils/logger.js';
import { RESULTS_RESET_FILE } from '../competitions/files.js';
import { errorCode, objectOf } from '../../utils/unknown.js';

/** The resets of the results of an event, when its participants change. */

const log = createLogger('Results');

/** When the results of an event folder were last reset, or null when never (or the file cannot be read). */
export async function resultsResetAt(dir: string): Promise<Temporal.Instant | null> {
    let parsed: unknown;
    try {
        parsed = yaml.parse(await fs.promises.readFile(path.join(dir, RESULTS_RESET_FILE), 'utf8'));
    } catch (error) {
        if (errorCode(error) !== 'ENOENT') log.error(`${path.join(dir, RESULTS_RESET_FILE)} cannot be read: ${errorMessage(error)}`);
        return null;
    }
    try {
        return Temporal.Instant.from(String(objectOf(parsed).at));
    } catch {
        log.error(`${path.join(dir, RESULTS_RESET_FILE)}: "at" must be an ISO 8601 instant, the reset is ignored.`);
        return null;
    }
}

/** Records a reset of the results of an event folder, unless a later one is recorded already. */
export async function writeResultsReset(dir: string, at: Temporal.Instant): Promise<void> {
    const current = await resultsResetAt(dir);
    if (current && Temporal.Instant.compare(current, at) >= 0) return;
    const file = path.join(dir, RESULTS_RESET_FILE);
    await writeAtomically(file, `# Runs started before are dropped (written when the participants changed)\nat: ${at.toString()}\n`);
}
