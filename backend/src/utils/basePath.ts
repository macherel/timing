import type { IncomingMessage, RequestListener } from 'http';
import { createLogger } from './logger.js';
import { argValue } from './workDir.js';

/**
 * The path the app is served below, e.g. /timing for http://localhost:3001/timing/: the pages, the API and the WebSocket.
 * Written without a slash at the end, so that it can be put before a path: '' at the root.
 *
 * It is taken off the requests before anything else reads them, so the routes, the access rules and the signatures know
 * nothing about it. Nor do the URLs in the answers of the API (they start with /api, and a mirror may have another path
 * than the computer that publishes): the pages add it (see basePath.ts in the frontend).
 */

const log = createLogger('Server');

// Nothing to encode in a URL nor to escape in a page, no . nor .., and no option given in place of the path
const PART = /^[A-Za-z0-9_~][A-Za-z0-9_~.-]*$/;

/** A base path as typed (timing, /timing, /timing/…) in its written form; null when it cannot be one. */
export function normalizeBasePath(typed: string): string | null {
    const path = typed.trim().replace(/^\/|\/$/g, '');
    if (path === '') return '';
    return path.split('/').every((part) => PART.test(part)) ? `/${path}` : null;
}

/** The base path asked for when the app starts: the --base-path <path> argument, then the BASE_PATH environment variable. */
export function requestedBasePath(): string {
    const sources: [string, string | undefined][] = [
        ['--base-path', argValue('--base-path')],
        ['BASE_PATH', process.env.BASE_PATH],
    ];
    for (const [source, value] of sources) {
        if (value === undefined || value === '') continue;
        const basePath = normalizeBasePath(value);
        if (basePath !== null) return basePath;
        log.error(`${source} "${value}" is not a path such as /timing (letters, digits, - _ . ~), ignored.`);
    }
    return '';
}

/** The URL of a request (path and query) without the base path; null when it is not below it. */
export function withoutBasePath(basePath: string, url: string): string | null {
    if (!url.startsWith(basePath)) return null;
    const rest = url.slice(basePath.length);
    if (rest.startsWith('/')) return rest;
    return rest === '' || rest.startsWith('?') ? `/${rest}` : null;
}

/** Takes the base path off a request to open a WebSocket. False when it is not below it. */
export function stripBasePath(basePath: string, req: IncomingMessage): boolean {
    const url = withoutBasePath(basePath, req.url ?? '/');
    if (url !== null) req.url = url;
    return url !== null;
}

/** Serves an app below the base path. The root of the server and the base path without its last slash lead to it. */
export function belowBasePath(basePath: string, app: RequestListener): RequestListener {
    if (basePath === '') return app;
    return (req, res) => {
        const [path, query] = (req.url ?? '/').split(/\?(.*)/s);
        if (path === '/' || path === basePath) {
            res.writeHead(302, { Location: `${basePath}/${query === undefined ? '' : `?${query}`}` }).end();
        } else if (stripBasePath(basePath, req)) {
            app(req, res);
        } else {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end(`Not found: the app is at ${basePath}/`);
        }
    };
}
