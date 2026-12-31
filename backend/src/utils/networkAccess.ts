import type { IncomingMessage } from 'http';
import net from 'net';
import os from 'os';
import express, { type NextFunction, type Request, type Response } from 'express';
import { serverNames } from './certificates.js';

/**
 * Who may use the API:
 *
 * - This computer: everything, without a key.
 * - The other computers of the network: only what the live and results pages (and their choice of the competition and
 *   event) read. Nothing they send changes anything here.
 * - The synced computers: the /sync routes, with requests signed with the sync key (see syncAuth.ts).
 *
 * A page of another website open in a browser of this computer also connects from this computer: it is told apart by the
 * Origin header, and by the Host header when its name was made to lead here (DNS rebinding). It gets no more than another
 * computer.
 */

// What the other computers may read, below /api. All the rest is refused, so a new route is closed until added here
const EVENT = '/competitions/[^/]+/[^/]+';
const PUBLIC_READS = [
    '/status',
    // The certificate to install on them, for HTTPS without a warning
    '/https/ca\\.crt',
    // Tells the pages that they are opened from another computer
    '/admin/lock',
    '/live',
    '/competitions',
    '/theme',
    '/competitions/[^/]+/theme',
    `${EVENT}/(settings|participants|results|standings|finals|sponsors|portraits)`,
    `${EVENT}/portraits/[^/]+`,
    // The sponsor images, not the lists of their folders
    '/sponsors/all/[^/]+',
    '/sponsors/competition/[^/]+/[^/]+',
    '/sponsors/event/[^/]+/[^/]+/[^/]+',
].map((pattern) => new RegExp(`^${pattern}$`));

/** An address as Node gives it, without the IPv6 form of an IPv4 address nor the network interface. */
const plainAddress = (address: string) => address.trim().replace(/^::ffff:/i, '').replace(/%.*$/, '').toLowerCase();

function isOwnAddress(address: string | undefined): boolean {
    if (!address) return false;
    const plain = plainAddress(address);
    if (plain === '::1' || (net.isIPv4(plain) && plain.startsWith('127.'))) return true;
    return Object.values(os.networkInterfaces()).some((entries) => entries?.some((entry) => plainAddress(entry.address) === plain));
}

/** The host name of a URL, without the brackets of an IPv6 address; null when it is not a URL. */
function hostnameOf(url: string): string | null {
    try {
        return new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase() || null;
    } catch {
        return null;
    }
}

const requestedHost = (req: IncomingMessage) => hostnameOf(`http://${req.headers.host ?? ''}`);

/** Whether a request comes from a page of the app, or from no page at all, rather than from another website. */
export function isSameOrigin(req: IncomingMessage): boolean {
    const { origin } = req.headers;
    // Only the names are compared: in dev mode the page and the backend have different ports
    return origin === undefined || (hostnameOf(origin) !== null && hostnameOf(origin) === requestedHost(req));
}

/** Whether a request comes from this computer, by the app itself (see above). */
export function isLocalRequest(req: IncomingMessage): boolean {
    if (!isOwnAddress(req.socket.remoteAddress)) return false;
    // Through a proxy on this computer (Vite in dev mode): the address it was asked from. It can only take rights away
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded !== undefined && !String(forwarded).split(',').every(isOwnAddress)) return false;
    const host = requestedHost(req);
    if (host === null || (net.isIP(host) === 0 && !serverNames().dns.includes(host))) return false;
    return isSameOrigin(req);
}

/** Refuses what a request may not do. Before the routes of the API, and before their bodies are read. */
export function restrictNetworkAccess(req: Request, res: Response, next: NextFunction): void {
    // The sync routes check the signature of their requests themselves; the sync state is for this computer
    const signed = req.path.startsWith('/sync/');
    const publicRead = (req.method === 'GET' || req.method === 'HEAD') && PUBLIC_READS.some((pattern) => pattern.test(req.path));
    if (signed || publicRead || isLocalRequest(req)) next();
    else res.status(403).json({ problems: ['Only available on the computer the app runs on.'], code: 'localOnly' });
}

const rawBodies = new WeakMap<IncomingMessage, Buffer>();

/** Reads the JSON bodies, and keeps their bytes: the sync requests are signed over them. */
export const jsonBody = () => express.json({ verify: (req, _res, body) => void rawBodies.set(req, body) });

export const rawBody = (req: IncomingMessage): Buffer => rawBodies.get(req) ?? Buffer.alloc(0);
