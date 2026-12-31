import { createLogger } from './logger.js';
import { argValue } from './workDir.js';

const log = createLogger('Server');

export const DEFAULT_PORT = 3001;

export const isPort = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 65535;

/** The HTTP port asked for when the app starts: the --port <n> argument, then the PORT environment variable. */
export function requestedPort(): number | undefined {
    const sources: [string, string | undefined][] = [
        ['--port', argValue('--port')],
        ['PORT', process.env.PORT],
    ];
    for (const [source, value] of sources) {
        if (value === undefined || value === '') continue;
        const port = Number(value);
        if (isPort(port)) return port;
        log.error(`${source} "${value}" is not a whole number from 1 to 65535, ignored.`);
    }
    return undefined;
}
