import crypto from 'crypto';

/**
 * Proves that the messages between synced computers come from one that has the sync key, without ever sending the key
 * nor anything that can be used in its place: each message has its own signature (HMAC-SHA256).
 *
 * - Announcement (UDP broadcast): signed, so nobody without the key can pass for a synced computer.
 * - Request: signed with its method, URL and body, the computer it is for, the time and a random number. It is accepted
 *   once, and only for a short time: a copy of it is refused.
 * - Response: signed with the signature of its request, so it cannot be changed nor be the answer to another one.
 *
 * The messages are signed, not encrypted: someone listening to the network can read the results exchanged.
 */

// The clock of the other computer is known from its announcements: only the travel time and its drift are left
const MAX_AGE_MS = 30_000;

export const TIME_HEADER = 'x-timing-time';
export const NONCE_HEADER = 'x-timing-nonce';
export const SIGNATURE_HEADER = 'x-timing-signature';

export interface SignedRequest {
    method: string;
    // Path and query, from /api
    url: string;
    // The id of the computer it is sent to
    to: string;
    // On the clock of that computer
    time: number;
    nonce: string;
    body: Buffer | string;
}

/** A secret made from a key, for one use (`salt`). Slow on purpose (scrypt), against guessing the key from a signature. */
export const deriveSecret = (key: string, salt: string): Buffer => crypto.scryptSync(key, salt, 32);

let derived: { key: string; secret: Buffer } | null = null;

/** The secret the messages of the sync are signed with. */
export function secretOf(key: string): Buffer {
    if (derived?.key !== key) derived = { key, secret: deriveSecret(key, 'timing-sync') };
    return derived.secret;
}

const digest = (data: Buffer | string) => crypto.createHash('sha256').update(data).digest('hex');
const sign = (secret: Buffer, ...parts: (string | number)[]) => crypto.createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');

export function sameSignature(received: unknown, expected: string): boolean {
    if (typeof received !== 'string') return false;
    const [a, b] = [Buffer.from(received), Buffer.from(expected)];
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const signAnnouncement = (secret: Buffer, payload: string) => sign(secret, 'announcement', payload);

export const signRequest = (secret: Buffer, { method, url, to, time, nonce, body }: SignedRequest) =>
    sign(secret, 'request', method, url, to, time, nonce, digest(body));

export const signResponse = (secret: Buffer, requestSignature: string, status: number, body: Buffer | string) =>
    sign(secret, 'response', requestSignature, status, digest(body));

/** The headers of a request to another computer. */
export function requestHeaders(secret: Buffer, request: Omit<SignedRequest, 'nonce'>): Record<string, string> {
    const nonce = crypto.randomUUID();
    return { [TIME_HEADER]: String(request.time), [NONCE_HEADER]: nonce, [SIGNATURE_HEADER]: signRequest(secret, { ...request, nonce }) };
}

// The signatures accepted while they could still be sent again, with the time they are forgotten
const accepted = new Map<string, number>();

/** Whether a request received is signed with the secret, recent, and not seen before. */
export function acceptRequest(secret: Buffer, request: SignedRequest, signature: unknown, now = Date.now()): boolean {
    if (!Number.isFinite(request.time) || Math.abs(now - request.time) > MAX_AGE_MS) return false;
    const expected = signRequest(secret, request);
    if (!sameSignature(signature, expected)) return false;
    for (const [seen, until] of accepted) if (until < now) accepted.delete(seen);
    if (accepted.has(expected)) return false;
    accepted.set(expected, request.time + MAX_AGE_MS);
    return true;
}
