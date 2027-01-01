import type { CompetitionSummary } from '../shared/api.js';
import type { LineRun, LiveInstance, RunState, ServerMessage } from '../shared/messages.js';
import { closedReason, loadEventSettings } from './competitions/eventSettings.js';
import { eventDir, listCompetitions } from './competitions/folders.js';

/**
 * What the other computers of the network see: only the open competitions, those with at least one open event (see
 * closedReason: during its period, or always open; an event without a period is open). All the events of an open
 * competition are shown, so the results of those already over can still be read until its last event closes. A locked
 * competition is not open.
 */

/** A competition as the other computers get it, with its first open event: the one their pages open at first. */
export type OpenCompetition = CompetitionSummary & { openEvent: string };

export async function firstOpenEvent({ name, events, locked }: CompetitionSummary): Promise<string | null> {
    if (locked) return null;
    for (const event of events) {
        const dir = await eventDir(name, event);
        if (dir && closedReason((await loadEventSettings(dir)).settings) === null) return event;
    }
    return null;
}

export async function listOpenCompetitions(): Promise<OpenCompetition[]> {
    const competitions = await listCompetitions();
    const openEvents = await Promise.all(competitions.map(firstOpenEvent));
    return competitions.flatMap((competition, index) => {
        const openEvent = openEvents[index];
        return openEvent === null ? [] : [{ ...competition, openEvent }];
    });
}

export async function isCompetitionOpen(name: string): Promise<boolean> {
    const competition = (await listCompetitions()).find((summary) => summary.name === name);
    return competition !== undefined && (await firstOpenEvent(competition)) !== null;
}

type Shown = (competition: string) => boolean;

const shownRun = (run: RunState, shown: Shown): RunState => (run.status === 'idle' || shown(run.competition) ? run : { status: 'idle' });

const shownLines = (lines: LineRun[], shown: Shown): LineRun[] =>
    lines.map((line) => ({
        ...line,
        run: shownRun(line.run, shown),
        lastResult: line.lastResult && shown(line.lastResult.competition) ? line.lastResult : null,
    }));

export const shownInstances = (instances: LiveInstance[], shown: Shown): LiveInstance[] =>
    instances.map((instance) => ({
        ...instance,
        viewing: instance.viewing.filter((view) => shown(view.competition)),
        lines: shownLines(instance.lines, shown),
    }));

async function openNames(): Promise<Shown> {
    const names = new Set((await listOpenCompetitions()).map(({ name }) => name));
    return (competition) => names.has(competition);
}

/** What the computers are doing, without the competitions that are not open. */
export const openInstances = async (instances: LiveInstance[]) => shownInstances(instances, await openNames());

/** The messages another computer gets for a message to the pages, without what is about a competition that is not open. */
export async function messagesForOthers(message: ServerMessage): Promise<ServerMessage[]> {
    const shown = await openNames();
    switch (message.type) {
        case 'LIVE_UPDATE':
            return [{ ...message, instances: shownInstances(message.instances, shown) }];
        case 'LINES_UPDATE':
            return [{ ...message, lines: shownLines(message.lines, shown) }];
        case 'RUN_UPDATE':
            return [{ ...message, run: shownRun(message.run, shown) }];
        case 'WORK_DIR_CHANGED':
            return [{ ...message, workDir: '' }];
        default: {
            const about = 'competition' in message ? message.competition : null;
            const messages = about === null || shown(about) ? [message] : [];
            // The settings of an event may have opened or closed its competition: the pages read the list again
            return message.type === 'SETTINGS_UPDATE' || message.type === 'SYNC_UPDATE' ? [...messages, { type: 'COMPETITIONS_UPDATE' }] : messages;
        }
    }
}
