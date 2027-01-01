import crypto from 'crypto';
import { deriveSecret, sameSignature } from '../services/syncAuth.js';
import type { Delta } from '../shared/jsonDelta.js';
import type { ServerMessage } from '../shared/messages.js';

/**
 * What the computer that publishes (the publisher) and the public mirror say to each other, over a WebSocket the
 * publisher opens on PUBLISH_PATH. Both have the mirror key, which is never sent.
 *
 * 1. The publisher reads the clock of the mirror (GET /api/status), then asks for the WebSocket, with the request signed
 *    as those of the sync (see syncAuth.ts): without the key there is no WebSocket at all (401). PUBLISH_QUERY says who
 *    publishes and the version of this protocol (426 for another one, 409 when another computer is publishing).
 * 2. The mirror sends a random number, as plain text. The key of the session is made from it and from the signature of
 *    the request, so nothing of a session can be used in another one.
 * 3. Every message is then sealed (see Channel): signed, with its direction and its number, so that none can be
 *    changed, added, left out, repeated nor reordered. They are not encrypted: HTTPS does it.
 */
export const MIRROR_PROTOCOL = 'timing-mirror/1';
export const PUBLISH_PATH = '/publish';
// The computer the requests are signed for (see syncAuth.ts)
export const MIRROR_ID = 'mirror';
// The mirror is on the internet: a key short enough to be guessed is refused
export const MIN_KEY_LENGTH = 16;
// The images are at most 5 MB, 6.7 MB in base64: an update holds at least one
export const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;

export const mirrorSecret = (key: string): Buffer => deriveSecret(key, 'timing-mirror');

/** The address the publisher opens, from the root of the mirror. */
export const publishUrl = (publisher: { id: string; name: string }) => `${PUBLISH_PATH}?${new URLSearchParams({ protocol: MIRROR_PROTOCOL, ...publisher })}`;

/**
 * Data or an image of the pages, as the mirror gives it: the same path below /api (each part encoded, without query:
 * /competitions/CFM26/100m/results), the same content.
 */
export type PublishedResource =
    // Whole: the content in base64, compressed first with gzip if so
    | { path: string; contentType: string; body: string; gzip?: true }
    // JSON data the mirror has: what changed since the version of hash `from`, and the hash of the new one (see textDelta)
    | { path: string; from: string; hash: string; delta: Delta };

export type PublisherMessage =
    // Applied as a whole, then the messages are sent to the pages, which may read the resources again: they find them
    // changed. Answered by "applied" or "refused"
    | { type: 'update'; id: number; put?: PublishedResource[]; remove?: string[]; messages?: ServerMessage[] }
    | { type: 'pong'; id: number; time: number };

export type MirrorMessage =
    // First: the hash (SHA-256 of the content, in hexadecimal) of each resource the mirror has, by path
    | { type: 'welcome'; hashes: Record<string, string> }
    // Measures the difference between the clocks, and finds out a connection that is dead
    | { type: 'ping'; id: number }
    | { type: 'applied'; id: number }
    | { type: 'refused'; id: number; problem: string };

type Side = 'mirror' | 'publisher';

/** Seals the messages of a session, and opens those of the other side. */
export class Channel<Sent, Received> {
    private readonly key: Buffer;
    private readonly side: Side;
    private sent = 0;
    private received = 0;

    constructor(
        secret: Buffer,
        requestSignature: string,
        nonce: string,
        side: Side,
    ) {
        this.side = side;
        this.key = crypto.createHmac('sha256', secret).update(JSON.stringify(['session', requestSignature, nonce])).digest();
    }

    private sign(from: Side, number: number, payload: string): string {
        return crypto.createHmac('sha256', this.key).update(`${from}\n${number}\n`).update(payload).digest('hex');
    }

    /** The text to send: the signature, then the message. */
    seal(message: Sent): string {
        const payload = JSON.stringify(message);
        return `${this.sign(this.side, this.sent++, payload)}${payload}`;
    }

    /** The message of a text received. Throws when it is not the next one of the other side. */
    open(text: string): Received {
        const payload = text.slice(64);
        const from = this.side === 'mirror' ? 'publisher' : 'mirror';
        if (!sameSignature(text.slice(0, 64), this.sign(from, this.received, payload))) throw new Error('a message is not signed with the mirror key');
        this.received++;
        return JSON.parse(payload) as Received;
    }
}
