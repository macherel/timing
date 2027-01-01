import type { Activity, LiveInstance } from '../../shared/messages.js';
import { computerName } from '../../utils/computerName.js';
import { broadcastToUI, getViewing } from '../../websocket/wsServer.js';
import { getLineRuns } from './lineRuns.js';

/** What this computer and those synced with it are doing, as the live pages show it. */

// Identifies this process in announcements, so it ignores its own and tells peers apart on one computer
export const INSTANCE_ID = crypto.randomUUID();

/** A synced computer (see syncService.ts), with what it is doing. */
export interface LivePeer {
    id: string;
    name: string;
    // Its clock minus this clock, measured at the last sync. The latest change wins, so clocks must roughly agree
    clockOffsetMs: number | null;
    // Null until it says so
    activity: Activity | null;
}

let peers: ReadonlyMap<string, LivePeer> = new Map();

/** Gives the synced computers, kept up to date by the sync. */
export function followPeers(synced: ReadonlyMap<string, LivePeer>): void {
    peers = synced;
}

/** What this computer is doing: what its race pages show, and its lines. */
export function localActivity(): Activity {
    const viewing = getViewing();
    // With the manual lines open on a race page but not used yet: the live pages show who is selected on them
    return { viewing, lines: getLineRuns(viewing.flatMap(({ line }) => line ?? [])) };
}

/**
 * The synced computer and its line where a participant of an event is ready or running, as its last activity says,
 * or null. A participant runs on one line at a time: the race page does not let them get ready on another.
 */
export function peerRunOf(competition: string, event: string, bib: string): { computer: string; line: string; status: 'ready' | 'running' } | null {
    for (const peer of peers.values()) {
        for (const { line, run } of peer.activity?.lines ?? []) {
            if (run.status !== 'idle' && run.competition === competition && run.event === event && run.participant?.bib === bib) {
                return { computer: peer.name, line, status: run.status };
            }
        }
    }
    return null;
}

/** This computer and the synced ones, with what they are doing. */
export function getLive(): LiveInstance[] {
    const self: LiveInstance = { id: INSTANCE_ID, name: computerName(), self: true, clockOffsetMs: 0, ...localActivity() };
    const others = [...peers.values()]
        .filter((peer) => peer.activity)
        .map((peer) => ({ id: peer.id, name: peer.name, self: false, clockOffsetMs: peer.clockOffsetMs ?? 0, ...peer.activity! }));
    return [self, ...others];
}

/** Tells the live pages. */
export function broadcastLive(): void {
    broadcastToUI({ type: 'LIVE_UPDATE', instances: getLive() });
}
