import fs from 'fs';
import path from 'path';
import yaml from 'yaml';
import type { EventSettings } from '../../shared/eventSettings.js';
import { writeAtomically } from '../../utils/files.js';
import { createLogger, errorMessage } from '../../utils/logger.js';
import { closedReason } from './eventSettings.js';
import { errorCode } from '../../utils/unknown.js';

/** What is decided for a whole competition, in the competition.yaml of its folder: whether it is locked, or published. */

const log = createLogger('Competitions');

// In the folder of a competition: whether it is locked, and whether it is published on the public mirror. Synced, so
// unlocking writes it too rather than deleting it
export const COMPETITION_FILE = 'competition.yaml';

interface CompetitionState {
    locked: boolean;
    published: boolean;
}

async function readCompetitionState(dir: string): Promise<CompetitionState> {
    try {
        const parsed = yaml.parse(await fs.promises.readFile(path.join(dir, COMPETITION_FILE), 'utf8'));
        return { locked: parsed?.locked === true, published: parsed?.published === true };
    } catch (error) {
        if (errorCode(error) === 'ENOENT') return { locked: false, published: false };
        throw error;
    }
}

/** Whether a whole competition is locked, given its folder: none of its events can be changed, whatever their settings. */
export async function isCompetitionLocked(dir: string): Promise<boolean> {
    try {
        return (await readCompetitionState(dir)).locked;
    } catch (error) {
        log.warn(`${path.join(dir, COMPETITION_FILE)} cannot be read, the competition is not locked: ${errorMessage(error)}`);
        return false;
    }
}

/** Whether a competition is published on the public mirror, given its folder. Fails when its file cannot be read. */
export const isCompetitionPublished = async (dir: string): Promise<boolean> => (await readCompetitionState(dir)).published;

/**
 * Locks or unlocks a whole competition, publishes it on the public mirror or withdraws it, given its folder. The settings
 * of its events are kept as they are.
 */
export async function saveCompetitionState(dir: string, changes: Partial<CompetitionState>): Promise<void> {
    const file = path.join(dir, COMPETITION_FILE);
    const { locked, published } = { ...(await readCompetitionState(dir).catch(() => ({ locked: false, published: false }))), ...changes };
    const content = [
        '# Written by the app. locked: whether every event of the competition is locked, whatever its own settings;',
        '# published: whether its live and results pages are shown on the public mirror',
        `locked: ${locked}`,
        `published: ${published}`,
    ];
    await writeAtomically(file, `${content.join('\n')}\n`);
}

/** Why an event cannot be changed now, given its folder: its competition is locked, or closedReason; null when it can. */
export const eventClosedReason = async (dir: string, settings: EventSettings): Promise<string | null> =>
    (await isCompetitionLocked(path.dirname(dir))) ? 'its competition is locked' : closedReason(settings);
