import { EventEmitter } from 'events';

/**
 * Tells the sync service that files of an event were changed on this computer (a result saved, a status or the
 * settings changed), so peers can be asked to sync at once instead of at their next check.
 */
const emitter = new EventEmitter();

export function notifyLocalChange(competition: string, event: string): void {
    emitter.emit('change', competition, event);
}

export function onLocalChange(listener: (competition: string, event: string) => void): void {
    emitter.on('change', listener);
}

/** Tells the live service that this computer's activity changed (run state, last result, race pages shown). */
export function notifyActivityChange(): void {
    emitter.emit('activity');
}

export function onActivityChange(listener: () => void): void {
    emitter.on('activity', listener);
}
