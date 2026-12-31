import { createLogger } from './logger.js';

const log = createLogger('Shutdown');

type Handler = () => void | Promise<void>;

let handler: Handler | null = null;
let stopping = false;

/** Sets what stops the app (the server, see timingServer.ts, or the mirror). Without it, as in the tests, nothing stops. */
export function onShutdown(stop: Handler): void {
    handler = stop;
}

/** Stops the app, once: on Ctrl+C, or from the menu of the pages (POST /api/shutdown). */
export async function shutdown(reason: string): Promise<void> {
    if (stopping) return;
    stopping = true;
    log.info(`${reason}, shutting down...`);
    try {
        await handler?.();
    } finally {
        stopping = handler !== null;
    }
}
